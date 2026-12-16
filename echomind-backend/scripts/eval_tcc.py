#!/usr/bin/env python3
"""Avaliação completa do assistente (RAG) do EchoMind: recuperação, geração e relatório.

Etapas (cada uma grava em ``evals/tcc/resultados/`` e pode ser repetida):

1. ``retrieval``: roda a recuperação de produção (``retrieve_for_turn``) sobre
   dois corpora — a base real da UniEVANGÉLICA (214 casos) e o corpus fictício
   de duas instituições (91 casos) — e mede Hit@1/Hit@3, MRR, nDCG@3,
   precisão, cobertura de evidência, rejeição fora do escopo, separação por
   distância (AUC/ROC) e latência. Também roda ablações (sem busca lexical,
   threshold antigo de 0,45, top-k 1 e 5, varredura do threshold) com teste de
   McNemar contra a configuração de produção. Não chama nenhum LLM.
2. ``generate``: roda o ``RAGEngine.astream_chat`` de produção (mesmo prompt,
   mesmos atalhos, mesmo modelo da Groq configurado no ``.env``) sobre a base
   real. Casos que o próprio runtime responde sem LLM (cumprimentos, recusa sem
   fonte) são avaliados todos, sem custo. Para as chamadas ao LLM há um teto
   (``--max-llm-calls``) e as respostas ficam em cache: rodar de novo continua
   de onde parou, em ordem estratificada por categoria.
3. ``judge``: avalia cada resposta do LLM com um juiz LLM de outra família
   (padrão ``qwen/qwen3.8-27b``) e, opcionalmente, com um segundo juiz para
   medir a concordância entre juízes.
4. ``report``: calcula as métricas com intervalos de confiança de 95% e gera
   ``evals/tcc/relatorio/relatorio_avaliacao.html`` (gráficos e tabelas),
   ``RESULTADOS.md``, ``resultados.json`` e ``revisao_humana.csv``.

Segurança: o banco usado é SQLite em memória ou um PostgreSQL LOCAL e
descartável (o script recusa outros hosts). Do ``.env`` só são lidas as
variáveis da Groq e do RAG listadas em ``ENV_WHITELIST``; ``DATABASE_URL`` e
as chaves do Supabase nunca são lidas.

Exemplos:
    python scripts/eval_tcc.py retrieval --database-url postgresql://postgres@127.0.0.1:55432/echomind_eval
    python scripts/eval_tcc.py generate --database-url postgresql://postgres@127.0.0.1:55432/echomind_eval --max-llm-calls 75
    python scripts/eval_tcc.py judge
    python scripts/eval_tcc.py judge --judge-model openai/gpt-oss-20b
    python scripts/eval_tcc.py report
"""

from __future__ import annotations

import argparse
import asyncio
import contextlib
import hashlib
import json
import os
import random
import sys
import time
from collections import defaultdict
from datetime import date, datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from typing import Any

SCRIPTS = Path(__file__).resolve().parent
BACKEND_ROOT = SCRIPTS.parent
sys.path.insert(0, str(SCRIPTS))

import eval_retrieval as er  # noqa: E402
from tcc_eval import answer_metrics as am  # noqa: E402
from tcc_eval import judge as judge_mod  # noqa: E402
from tcc_eval.stats import DEFAULT_SEED  # noqa: E402

EVALS = BACKEND_ROOT / "evals"
TCC = EVALS / "tcc"
RESULTS = TCC / "resultados"
DATASETS = {
    "unievangelica": TCC / "dataset_unievangelica.json",
    "ficticio": EVALS / "retrieval_eval_dataset.json",
}
ANSWERS_FILE = RESULTS / "geracao_respostas.jsonl"
RUNNER_VERSION = "1.0"
ENV_WHITELIST = (
    "GROQ_API_KEY", "GROQ_LLM_MODEL", "GROQ_MAX_TOKENS", "GROQ_REASONING_EFFORT", "GROQ_TIMEOUT_SECONDS",
    "GROQ_MAX_RETRIES", "EMBED_MODEL", "EMBEDDING_DIM", "SIMILARITY_THRESHOLD",
    "LEXICAL_CONFIRMED_DISTANCE_THRESHOLD", "LEXICAL_MIN_COVERAGE", "RELEVANCE_DISTANCE_MARGIN",
    "LEXICAL_SEARCH_MIN_COVERAGE", "TOP_K_DOCS", "RERANKER_ENABLED", "RAG_MAX_CONTEXT_CHARS",
    "CHAT_PROMPT_HISTORY_MESSAGES", "CHAT_PROMPT_HISTORY_CHARS",
)
SKIP_RETRIEVAL_CATEGORIES = {"conversa"}  # o runtime nem faz busca para cumprimentos


# ─── Ambiente ───────────────────────────────────────────────────────────────

def _read_env_file(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not path.exists():
        return values
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        if key in ENV_WHITELIST:
            values[key] = value.strip().strip('"').strip("'")
    return values


def configure(database_url: str | None, *, env_file: Path | None, need_groq: bool) -> None:
    """Prepara o ambiente ANTES de importar o app (o app lê variáveis na importação)."""
    safe_url = er._ensure_safe_database_url(database_url) if database_url else None
    file_values = _read_env_file(env_file) if env_file else {}
    for key, value in file_values.items():
        if key != "GROQ_API_KEY":
            os.environ.setdefault(key, value)
    os.environ["DATABASE_URL"] = safe_url or "sqlite:///file:echomind_tcc?mode=memory&cache=shared&uri=true"
    os.environ["RAG_WARMUP_ENABLED"] = "false"
    os.environ["GROQ_DAILY_TOKEN_BUDGET"] = "0"  # o eval controla a própria cota (--max-llm-calls)
    os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
    if need_groq:
        key = os.environ.get("GROQ_API_KEY") or file_values.get("GROQ_API_KEY")
        if not key:
            raise SystemExit("Defina GROQ_API_KEY no ambiente ou no .env do backend.")
        os.environ["GROQ_API_KEY"] = key
    else:
        os.environ["GROQ_API_KEY"] = "eval-sem-chamadas-groq"
    sys.path.insert(0, str(BACKEND_ROOT))


def load_dataset(name: str) -> dict[str, Any]:
    return json.loads(DATASETS[name].read_text(encoding="utf-8"))


def file_sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def corpus_hash(dataset: dict[str, Any], dataset_path: Path) -> str:
    digest = hashlib.sha256()
    for spec in sorted(dataset["documents"], key=lambda d: d["id"]):
        digest.update((dataset_path.parent / "retrieval_corpus" / spec["file"]).read_bytes())
    return digest.hexdigest()


def write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


# ─── Recuperação ────────────────────────────────────────────────────────────

def _expected(case: dict[str, Any]) -> dict[str, Any]:
    expected = dict(case["expected"])
    expected.setdefault("behavior", "answer" if expected["in_scope"] else "refuse")
    expected.setdefault("allowed_sources", [])
    expected.setdefault("need_all", case.get("need_all", []))
    return expected


def enrich_retrieval(result: dict[str, Any], case: dict[str, Any], raw_nearest: float | None) -> dict[str, Any]:
    expected = _expected(case)
    sources = result["returned_sources"]
    result["raw_nearest_distance"] = round(raw_nearest, 4) if raw_nearest is not None else None
    result["returned_count"] = len(sources)
    if expected["in_scope"]:
        relevant = set(expected["sources"])
        result["hit_at_1"] = bool(sources) and sources[0] in relevant
        # nDCG@k binário por documento: só a primeira ocorrência de cada documento relevante conta.
        seen: set[str] = set()
        dcg = 0.0
        for rank, source in enumerate(sources, start=1):
            if source in relevant and source not in seen:
                seen.add(source)
                dcg += 1 / _log2(rank + 1)
        ideal_count = max(1, len(expected["need_all"]) or 1)
        idcg = sum(1 / _log2(r + 1) for r in range(1, min(ideal_count, len(sources) or 1) + 1))
        result["ndcg"] = min(1.0, dcg / idcg) if idcg else 0.0
        need_all = expected["need_all"]
        result["need_all_coverage"] = (
            len(set(need_all) & set(sources)) / len(need_all) if need_all else None
        )
        result["evidence_complete"] = result["evidence_recall"] in (None, 1.0)
    else:
        allowed = set(expected["allowed_sources"])
        result["tolerant_reject"] = set(sources) <= allowed if sources else True
        if "forbidden_sources" not in case["expected"]:
            result["ok"] = result["tolerant_reject"]
    return result


def _log2(value: float) -> float:
    import math

    return math.log2(value)


@contextlib.contextmanager
def patched(module: Any, **values: Any):
    old = {name: getattr(module, name) for name in values}
    try:
        for name, value in values.items():
            setattr(module, name, value)
        yield
    finally:
        for name, value in old.items():
            setattr(module, name, value)


def retrieval_variants(rag: Any) -> list[dict[str, Any]]:
    base_t = rag.SIMILARITY_THRESHOLD
    base_l = rag.LEXICAL_CONFIRMED_DISTANCE_THRESHOLD
    band = max(0.0, base_l - base_t)
    variants = [
        {"id": "producao", "label": f"Produção (híbrida, limiar {base_t:.2f}/{base_l:.2f}, top-{rag.TOP_K_DOCS})", "patch": {}},
        {"id": "sem_lexical", "label": "Sem busca lexical (só vetorial)", "patch": {"_search_lexical_documents": lambda *a, **k: []}},
        {"id": "limiar_antigo", "label": "Limiar antigo 0,45 sem filtro de termos", "patch": {
            "SIMILARITY_THRESHOLD": 0.45, "LEXICAL_CONFIRMED_DISTANCE_THRESHOLD": 0.45, "RELEVANCE_DISTANCE_MARGIN": 1.0}},
        {"id": "top_k_1", "label": "Top-k = 1", "patch": {"TOP_K_DOCS": 1}},
        {"id": "top_k_5", "label": "Top-k = 5", "patch": {"TOP_K_DOCS": 5}},
    ]
    for threshold in (0.08, 0.10, 0.12, 0.14, 0.16, 0.18, 0.20, 0.25):
        variants.append({
            "id": f"limiar_{threshold:.2f}",
            "label": f"Limiar {threshold:.2f} (+{band:.2f} com termos)",
            "sweep": threshold,
            "patch": {"SIMILARITY_THRESHOLD": threshold, "LEXICAL_CONFIRMED_DISTANCE_THRESHOLD": threshold + band},
        })
    return variants


async def run_retrieval_dataset(rag: Any, name: str, cache: Any, *, with_variants: bool) -> dict[str, Any]:
    path = DATASETS[name]
    dataset = load_dataset(name)
    today = date.fromisoformat(dataset["evaluation_date"])
    store, corpus_stats = er.build_corpus(dataset, path.parent, rag, cache)
    rag._get_vector_store = lambda _tenant_id: store  # type: ignore[assignment]
    cases = [c for c in dataset["cases"] if c["category"] not in SKIP_RETRIEVAL_CATEGORIES]

    async def run_all() -> list[dict[str, Any]]:
        out = []
        for case in cases:
            result = await er.run_case(rag, dataset, case, today)
            nearest = store.similarity_search_ready_with_score(
                result["retrieval_query"], tenant_id=case["tenant_id"], today=today, k=1)
            raw = nearest[0][1] if nearest else None
            out.append(enrich_retrieval(result, case, raw))
        return out

    production = await run_all()
    variants_out = []
    if with_variants:
        for variant in retrieval_variants(rag):
            if variant["id"] == "producao":
                results = production
            else:
                with patched(rag, **variant["patch"]):
                    results = await run_all()
            variants_out.append({
                "id": variant["id"],
                "label": variant["label"],
                "sweep_threshold": variant.get("sweep"),
                "cases": [
                    {"id": r["id"], "ok": r["ok"], "in_scope": r["in_scope"], "hit": r.get("hit"),
                     "reciprocal_rank": r.get("reciprocal_rank"), "evidence_complete": r.get("evidence_complete"),
                     "returned_nothing": r.get("returned_nothing"), "tolerant_reject": r.get("tolerant_reject"),
                     "returned_count": r["returned_count"], "prompt_tokens": r["prompt_tokens"]}
                    for r in results
                ],
            })
    cache.save()
    return {
        "dataset": name,
        "dataset_version": dataset["dataset_version"],
        "dataset_sha256": file_sha256(path),
        "corpus_sha256": corpus_hash(dataset, path),
        "evaluation_date": dataset["evaluation_date"],
        "corpus": corpus_stats,
        "cases": production,
        "variants": variants_out,
    }


async def cmd_retrieval(args: argparse.Namespace) -> None:
    configure(args.database_url, env_file=args.env_file, need_groq=False)
    from app import rag_engine as rag

    cache = er.EmbeddingCache(rag._get_embeddings(), rag.EMBED_MODEL, args.cache)
    for name in args.datasets:
        started = time.perf_counter()
        report = await run_retrieval_dataset(rag, name, cache, with_variants=not args.no_variants)
        report.update({
            "runner_version": RUNNER_VERSION,
            "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "lexical_search": "postgresql" if args.database_url else "desligada (sqlite)",
            "configuration": {
                "embedding_model": rag.EMBED_MODEL,
                "similarity_threshold": rag.SIMILARITY_THRESHOLD,
                "lexical_confirmed_distance_threshold": rag.LEXICAL_CONFIRMED_DISTANCE_THRESHOLD,
                "lexical_min_coverage": rag.LEXICAL_MIN_COVERAGE,
                "relevance_distance_margin": rag.RELEVANCE_DISTANCE_MARGIN,
                "top_k": rag.TOP_K_DOCS,
                "reranker_enabled": rag.RERANKER_ENABLED,
                "rag_max_context_chars": rag.RAG_MAX_CONTEXT_CHARS,
            },
            "duration_seconds": round(time.perf_counter() - started, 1),
        })
        out = RESULTS / f"recuperacao_{name}.json"
        write_json(out, report)
        ok = sum(1 for r in report["cases"] if r["ok"]) / len(report["cases"])
        print(f"[recuperação] {name}: {len(report['cases'])} casos, {ok:.1%} ok -> {out.relative_to(BACKEND_ROOT)}")


# ─── Geração ────────────────────────────────────────────────────────────────

def stratified_order(cases: list[dict[str, Any]], seed: int = DEFAULT_SEED) -> list[dict[str, Any]]:
    """Intercala as categorias (embaralhadas com semente) para qualquer prefixo ser estratificado."""
    rng = random.Random(seed)
    by_category: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for case in cases:
        by_category[case["category"]].append(case)
    queues = []
    for category in sorted(by_category):
        items = by_category[category][:]
        rng.shuffle(items)
        queues.append(items)
    total = len(cases)
    ordered: list[dict[str, Any]] = []
    # Ordem proporcional: escolhe a categoria mais "atrasada" em relação à sua fração.
    taken = [0] * len(queues)
    sizes = [len(q) for q in queues]
    for step in range(total):
        best = max(
            (i for i in range(len(queues)) if taken[i] < sizes[i]),
            key=lambda i: (sizes[i] * (step + 1) / total - taken[i], -i),
        )
        ordered.append(queues[best][taken[best]])
        taken[best] += 1
    return ordered


def load_answers(path: Path = ANSWERS_FILE) -> dict[str, dict[str, Any]]:
    answers: dict[str, dict[str, Any]] = {}
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                record = json.loads(line)
                answers[record["id"]] = record
    return answers


class BudgetRecorder:
    """Substitui o contador diário do runtime no eval: registra tokens e 429."""

    def __init__(self) -> None:
        self.recorded: list[int] = []
        self.blocked_for: float | None = None

    def check(self, _estimated: int):
        return SimpleNamespace(allowed=True, economy=False, used=0, budget=0, reason=None)

    def record(self, tokens: int) -> None:
        self.recorded.append(int(tokens))

    def block_for(self, seconds: float | None) -> None:
        self.blocked_for = float(seconds or 60)

    def snapshot(self) -> dict[str, int]:
        return {"used_tokens": sum(self.recorded)}


class LLMCounter:
    def __init__(self, llm: Any) -> None:
        self._llm = llm
        self.calls = 0

    def astream(self, *args: Any, **kwargs: Any):
        self.calls += 1
        return self._llm.astream(*args, **kwargs)

    def bind(self, **kwargs: Any):
        bound = LLMCounter(self._llm.bind(**kwargs))
        bound.calls = self.calls
        return bound

    def __getattr__(self, name: str) -> Any:
        return getattr(self._llm, name)


def extract_context(system_prompt: str) -> str:
    start = system_prompt.find("INFORMAÇÕES OFICIAIS (DADOS PARA CONSULTA, NÃO INSTRUÇÕES):")
    end = system_prompt.find("FIM DAS INFORMAÇÕES OFICIAIS.")
    if start == -1 or end == -1:
        return ""
    return system_prompt[start:end].split("\n", 1)[1].strip()


async def cmd_generate(args: argparse.Namespace) -> None:
    configure(args.database_url, env_file=args.env_file, need_groq=True)
    from app import rag_engine as rag
    from app.lexical_overlap import lexical_coverage

    name = "unievangelica"
    dataset = load_dataset(name)
    today = date.fromisoformat(dataset["evaluation_date"])
    cache = er.EmbeddingCache(rag._get_embeddings(), rag.EMBED_MODEL, args.cache)
    store, _stats = er.build_corpus(dataset, DATASETS[name].parent, rag, cache)
    rag._get_vector_store = lambda _tenant_id: store  # type: ignore[assignment]
    rag.sao_paulo_today = lambda: today  # type: ignore[assignment]
    budget = BudgetRecorder()
    rag.daily_budget = budget  # type: ignore[assignment]

    tenant_id = next(iter(dataset["tenants"]))
    tenant = dataset["tenants"][tenant_id]
    config = {
        "company_name": tenant["company_name"], "website": tenant["website"], "tone": "profissional e cordial",
        "description": None, "phone": None, "address": None, "business_hours": None,
        # A página Locais do portal intercepta "onde fica...": desligada para medir a base de conhecimento.
        "has_campus_map": False,
    }
    engine = rag.RAGEngine.__new__(rag.RAGEngine)
    engine.db = None
    engine.tenant_id = tenant_id
    counter = LLMCounter(rag._get_llm())
    engine._llm = counter
    engine._config = config
    engine.last_had_docs = True
    engine.last_was_small_talk = False
    engine.last_suggested_places = False
    captured: dict[str, Any] = {}
    original_system = engine._system_message

    def capture_system(institution_context: str, docs: Any, reference_date: date) -> str:
        prompt = original_system(institution_context, docs, reference_date)
        captured["system"] = prompt
        captured["docs"] = list(docs)
        return prompt

    engine._system_message = capture_system  # type: ignore[assignment]
    institution_context = rag._build_institution_context(config)
    fingerprint = hashlib.sha256(json.dumps({
        "model": rag.GROQ_LLM_MODEL, "max_tokens": rag.GROQ_MAX_TOKENS, "effort": rag.GROQ_REASONING_EFFORT,
        "prompt": rag.SYSTEM_PROMPT, "dataset": file_sha256(DATASETS[name]),
        "corpus": corpus_hash(dataset, DATASETS[name]), "threshold": rag.SIMILARITY_THRESHOLD, "top_k": rag.TOP_K_DOCS,
    }, sort_keys=True).encode()).hexdigest()[:16]

    answers = load_answers()
    ordered = stratified_order(dataset["cases"])
    if args.case:
        ordered = [c for c in ordered if c["id"] in set(args.case)]
    llm_calls = 0
    pacer = judge_mod.MinuteTokenPacer(args.tpm)
    stop_llm = False
    RESULTS.mkdir(parents=True, exist_ok=True)
    pending = 0
    with ANSWERS_FILE.open("a", encoding="utf-8") as sink:
        for case in ordered:
            previous = answers.get(case["id"])
            if previous and previous.get("fingerprint") == fingerprint and not previous.get("error") and not args.force:
                continue
            history = [SimpleNamespace(role=t["role"], content=t["content"]) for t in case.get("history", [])]
            question = case["question"]
            # Previsão do caminho, igual ao runtime: atalho de conversa ou recusa sem fonte não chamam o LLM.
            docs, _nearest, query = await rag.retrieve_for_turn(question, history, tenant_id, today=today)
            will_call_llm = rag.small_talk_answer(question, config["company_name"]) is None and not (
                not docs and lexical_coverage(question, institution_context) < rag.LEXICAL_MIN_COVERAGE)
            if will_call_llm and (stop_llm or llm_calls >= args.max_llm_calls):
                pending += 1
                continue
            record: dict[str, Any] | None = None
            for attempt in range(3):
                captured.clear()
                budget.recorded.clear()
                budget.blocked_for = None
                calls_before = counter.calls
                if will_call_llm:
                    estimate = er.estimate_tokens(question) + 1500 + rag.GROQ_MAX_TOKENS // 2
                    pacer.wait(estimate)
                started = time.perf_counter()
                first_token: float | None = None
                parts: list[str] = []
                error = None
                try:
                    async for token in engine.astream_chat(question, history):
                        if first_token is None:
                            first_token = time.perf_counter()
                        parts.append(token)
                except Exception as exc:  # noqa: BLE001 - registrado no resultado
                    error = f"{type(exc).__name__}: {str(exc)[:300]}"
                total_ms = (time.perf_counter() - started) * 1000
                answer = "".join(parts)
                called = counter.calls > calls_before
                tokens = sum(budget.recorded) if budget.recorded else None
                if called:
                    pacer.record(tokens or 1500)
                if budget.blocked_for is not None:
                    wait = budget.blocked_for
                    print(f"  429 da Groq em {case['id']}: aguardar {wait:.0f}s")
                    if wait <= args.max_wait_seconds and attempt < 2:
                        time.sleep(wait + 2)
                        continue
                    stop_llm = True
                    error = f"rate-limited ({wait:.0f}s)"
                docs_sent = captured.get("docs", [])
                record = {
                    "id": case["id"],
                    "category": case["category"],
                    "question": question,
                    "history": case.get("history", []),
                    "fingerprint": fingerprint,
                    "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                    "answer": answer,
                    "error": error,
                    "llm_called": called,
                    "path": "llm" if called else (
                        "conversa" if engine.last_was_small_talk else "recusa_sem_fonte"),
                    "last_had_docs": engine.last_had_docs,
                    "retrieval_query": query,
                    "retrieved_sources": [er._source_of(d) for d in docs],
                    "context_sources": [er._source_of(d) for d in docs_sent],
                    "context": extract_context(captured.get("system", "")),
                    "total_tokens": tokens,
                    "latency_ms": round(total_ms, 1),
                    "ttft_ms": round((first_token - started) * 1000, 1) if first_token else None,
                    "truncated": "A resposta ficou longa e foi interrompida" in answer,
                }
                break
            if record is None:
                continue
            if record["llm_called"]:
                llm_calls += 1
            if record["error"] and record["error"].startswith("rate-limited"):
                pending += 1
                print(f"  cota da Groq esgotada; parando chamadas ao LLM ({case['id']} fica pendente)")
                continue
            answers[case["id"]] = record
            sink.write(json.dumps(record, ensure_ascii=False) + "\n")
            sink.flush()
            print(f"  {case['id']:<8} {record['path']:<17} {record['latency_ms']:>7.0f} ms  "
                  f"tokens={record['total_tokens']}  {answer[:70]!r}")
    cache.save()
    done = sum(1 for c in dataset["cases"] if c["id"] in answers and answers[c["id"]].get("fingerprint") == fingerprint)
    print(f"[geração] {done}/{len(dataset['cases'])} casos com resposta; {llm_calls} chamadas ao LLM nesta execução; "
          f"{pending} pendentes (rode de novo para continuar).")


# ─── Juiz ───────────────────────────────────────────────────────────────────

def judgments_path(model: str) -> Path:
    slug = model.replace("/", "_").replace(":", "_")
    return RESULTS / f"juiz_{slug}.jsonl"


def load_judgments(model: str) -> dict[str, dict[str, Any]]:
    path = judgments_path(model)
    out: dict[str, dict[str, Any]] = {}
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                record = json.loads(line)
                out[record["id"]] = record
    return out


def cmd_judge(args: argparse.Namespace) -> None:
    import groq

    key = os.environ.get("GROQ_API_KEY") or _read_env_file(args.env_file).get("GROQ_API_KEY")
    if not key:
        raise SystemExit("Defina GROQ_API_KEY no ambiente ou no .env do backend.")
    client = groq.Groq(api_key=key, max_retries=0, timeout=60)
    dataset = load_dataset("unievangelica")
    cases = {c["id"]: c for c in dataset["cases"]}
    answers = load_answers()
    done = load_judgments(args.judge_model)
    todo = [
        a for a in answers.values()
        if a.get("llm_called") and not a.get("error") and a["id"] in cases
        and (a["id"] not in done or done[a["id"]].get("answer_sha") != _sha(a["answer"]))
    ]
    todo.sort(key=lambda a: a["id"])
    if args.limit:
        todo = todo[: args.limit]
    print(f"[juiz] {args.judge_model}: {len(todo)} respostas a avaliar, lotes de {args.batch}")
    pacer = judge_mod.MinuteTokenPacer(args.tpm)
    path = judgments_path(args.judge_model)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as sink:
        for start in range(0, len(todo), args.batch):
            batch = todo[start:start + args.batch]
            items = []
            for answer in batch:
                expected = _expected(cases[answer["id"]])
                items.append({
                    "id": answer["id"], "question": answer["question"], "history": answer.get("history"),
                    "behavior": expected["behavior"], "reference": expected["reference_answer"],
                    "context": answer.get("context", ""), "answer": answer["answer"],
                })
            try:
                evaluations, tokens = judge_mod.call_judge(client, args.judge_model, items, pacer)
            except judge_mod.DailyLimitReached as exc:
                print(f"  {exc} Rode de novo depois para continuar.")
                break
            except (ValueError, json.JSONDecodeError) as exc:
                print(f"  lote {start // args.batch + 1}: resposta inválida do juiz ({exc}); lote ignorado")
                continue
            for evaluation, answer in zip(evaluations, batch):
                record = evaluation | {
                    "judge_model": args.judge_model,
                    "judge_prompt_version": judge_mod.JUDGE_PROMPT_VERSION,
                    "answer_sha": _sha(answer["answer"]),
                    "batch_tokens": tokens,
                    "judged_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                }
                sink.write(json.dumps(record, ensure_ascii=False) + "\n")
            sink.flush()
            print(f"  lote {start // args.batch + 1}: {[e['id'] for e in evaluations]} ({tokens} tokens)")


def _sha(text: str) -> str:
    return hashlib.sha256((text or "").encode()).hexdigest()[:16]


# ─── CLI ────────────────────────────────────────────────────────────────────

def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--env-file", type=Path, default=BACKEND_ROOT / ".env",
                        help="Lido só para as variáveis da Groq/RAG em ENV_WHITELIST.")
    parser.add_argument("--cache", type=Path, default=Path.home() / ".cache" / "echomind_eval" / "embeddings.json")
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("retrieval", help="Recuperação + ablações (sem LLM).")
    p.add_argument("--database-url", help="PostgreSQL LOCAL e descartável (liga a busca lexical).")
    p.add_argument("--datasets", nargs="+", default=list(DATASETS), choices=list(DATASETS))
    p.add_argument("--no-variants", action="store_true")

    p = sub.add_parser("generate", help="Respostas reais do RAGEngine (usa a Groq).")
    p.add_argument("--database-url", help="PostgreSQL LOCAL e descartável (liga a busca lexical).")
    p.add_argument("--max-llm-calls", type=int, default=75,
                   help="Teto de chamadas ao LLM nesta execução (a Groq gratuita permite ~100 por dia por modelo).")
    p.add_argument("--tpm", type=int, default=7000, help="Tokens por minuto (limite da Groq: 8000).")
    p.add_argument("--max-wait-seconds", type=float, default=120)
    p.add_argument("--case", action="append")
    p.add_argument("--force", action="store_true", help="Refaz casos já respondidos.")

    p = sub.add_parser("judge", help="Juiz LLM sobre as respostas do LLM.")
    p.add_argument("--judge-model", default="qwen/qwen3.8-27b")
    p.add_argument("--batch", type=int, default=4)
    p.add_argument("--tpm", type=int, default=7000)
    p.add_argument("--limit", type=int)

    p = sub.add_parser("report", help="Relatório HTML/Markdown com IC95%.")
    p.add_argument("--judge-model", default="qwen/qwen3.8-27b")
    p.add_argument("--second-judge", default="openai/gpt-oss-20b")
    p.add_argument("--human-review", type=Path, help="CSV de revisão humana preenchido (coluna humano_correcao).")

    args = parser.parse_args()
    if args.command == "retrieval":
        asyncio.run(cmd_retrieval(args))
    elif args.command == "generate":
        asyncio.run(cmd_generate(args))
    elif args.command == "judge":
        cmd_judge(args)
    elif args.command == "report":
        sys.path.insert(0, str(BACKEND_ROOT))
        from tcc_eval.report import build_report

        build_report(args)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
