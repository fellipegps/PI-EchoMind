#!/usr/bin/env python3
"""Avalia a recuperação do RAG usando o código de produção, sem chamar a Groq.

Diferente de ``eval_rag.py`` (baseline sintética com adaptadores de brinquedo),
este runner executa as funções reais do ``app.rag_engine``:

* ingestão real (``extract_txt`` + ``chunk_document`` + ``group_document_children``);
* texto do embedding real (``_document_chunk_content``) e o modelo de embeddings
  configurado (por padrão ``intfloat/multilingual-e5-small``, carregado do cache local);
* ``retrieval_query`` (histórico da conversa), ``_retrieve_docs`` completo
  (threshold, busca lexical, fusão RRF, reranker se ligado, validação e expansão
  de parents) e a montagem do contexto enviado ao LLM.

A única peça substituída é o PGVector: os vetores ficam em memória e a distância
é a mesma distância coseno do pgvector. A busca lexical roda no PostgreSQL apenas
quando ``--database-url`` aponta para um banco LOCAL e descartável; sem ele, o
runner usa SQLite em memória e a busca lexical fica desligada (como em testes).

Nenhuma chamada é feita à Groq. Os tokens do prompt são estimados.

Uso:
    python scripts/eval_retrieval.py                       # sem busca lexical
    python scripts/eval_retrieval.py --database-url postgresql://postgres@localhost:5432/echomind_eval
"""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import math
import os
import re
import sys
import time
import unicodedata
from collections import defaultdict
from datetime import date
from pathlib import Path
from statistics import fmean
from types import SimpleNamespace
from typing import Any
from urllib.parse import urlparse

BACKEND_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DATASET = BACKEND_ROOT / "evals" / "retrieval_eval_dataset.json"
DEFAULT_OUTPUT = BACKEND_ROOT / "evals" / "retrieval_eval_report.json"
RUNNER_VERSION = "1.0"
# Mesma estimativa do runtime (app/llm_budget.py): ~3,5 caracteres por token em português.
CHARS_PER_TOKEN = 3.5
LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1", ""}


# ─── Utilidades ──────────────────────────────────────────────────────────────

def normalize(value: str) -> str:
    folded = unicodedata.normalize("NFKD", value.casefold())
    folded = "".join(ch for ch in folded if not unicodedata.combining(ch))
    return " ".join(re.findall(r"[a-z0-9$%,]+", folded))


def estimate_tokens(text: str) -> int:
    return math.ceil(len(text) / CHARS_PER_TOKEN) if text else 0


def _mean(values: list[float]) -> float | None:
    return round(fmean(values), 3) if values else None


def _ensure_safe_database_url(url: str) -> str:
    parsed = urlparse(url)
    if not parsed.scheme.startswith("postgresql"):
        raise SystemExit("--database-url precisa ser PostgreSQL local.")
    host = (parsed.hostname or "").lower()
    if host not in LOCAL_HOSTS and not host.startswith("/"):
        raise SystemExit(
            "Recusado: o eval cria e apaga tabelas. Use somente um PostgreSQL local e "
            "descartável, nunca o Supabase/produção."
        )
    if "sslmode=" not in url:
        url += ("&" if "?" in url else "?") + "sslmode=disable"
    return url


def _configure_environment(database_url: str | None) -> None:
    # Definido antes de importar o app: o .env do backend nunca é usado aqui.
    os.environ["DATABASE_URL"] = database_url or "sqlite:///file:echomind_eval?mode=memory&cache=shared&uri=true"
    os.environ["GROQ_API_KEY"] = "eval-sem-chamadas-groq"
    os.environ["RAG_WARMUP_ENABLED"] = "false"
    os.environ.setdefault("HF_HUB_DISABLE_XET", "1")


# ─── Índice vetorial em memória ──────────────────────────────────────────────

class EmbeddingCache:
    """Evita recalcular embeddings idênticos entre execuções do eval."""

    def __init__(self, embeddings: Any, model_name: str, path: Path | None) -> None:
        self._embeddings = embeddings
        self._model = model_name
        self._path = path
        self._data: dict[str, list[float]] = {}
        if path and path.exists():
            try:
                self._data = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                self._data = {}

    def _key(self, kind: str, text: str) -> str:
        return hashlib.sha256(f"{self._model}\0{kind}\0{text}".encode()).hexdigest()

    def passages(self, texts: list[str]) -> list[list[float]]:
        missing = [text for text in texts if self._key("passage", text) not in self._data]
        for text in missing:
            self._data[self._key("passage", text)] = self._embeddings.embed_documents([text])[0]
        return [self._data[self._key("passage", text)] for text in texts]

    def query(self, text: str) -> list[float]:
        key = self._key("query", text)
        if key not in self._data:
            self._data[key] = self._embeddings.embed_query(text)
        return self._data[key]

    def save(self) -> None:
        if self._path:
            self._path.parent.mkdir(parents=True, exist_ok=True)
            self._path.write_text(json.dumps(self._data), encoding="utf-8")


class InMemoryVectorStore:
    """Substitui o PGVector com a mesma regra de elegibilidade e distância coseno."""

    def __init__(self, cache: EmbeddingCache, stored_documents: dict[str, Any]) -> None:
        self._cache = cache
        self._stored = stored_documents
        self._rows: list[tuple[str, dict[str, Any], list[float]]] = []
        self.embedding_function = SimpleNamespace(embed_query=cache.query, embed_documents=cache.passages)

    def add(self, texts: list[str], metadatas: list[dict[str, Any]]) -> None:
        for text, metadata, vector in zip(texts, metadatas, self._cache.passages(texts)):
            self._rows.append((text, metadata, vector))

    def similarity_search_ready_with_score(self, query: str, *, tenant_id: str, today: date, k: int):
        from langchain_core.documents import Document

        query_vector = self._cache.query(query)
        scored = []
        for text, metadata, vector in self._rows:
            if metadata.get("tenant_id") != tenant_id or metadata.get("source_type") == "event":
                continue
            if metadata.get("source_type") == "document_chunk":
                valid_until = self._stored[metadata["document_id"]]
                if valid_until is not None and valid_until < today:
                    continue
            distance = 1.0 - sum(a * b for a, b in zip(query_vector, vector))
            scored.append((distance, text, metadata))
        scored.sort(key=lambda item: item[0])
        return [
            (Document(page_content=text, metadata=dict(metadata)), float(distance))
            for distance, text, metadata in scored[:k]
        ]


# ─── Carga do corpus pelo caminho de produção ────────────────────────────────

def _install_text_search(engine: Any) -> list[str]:
    """Aplica a configuração de busca textual da versão atual do código, se existir."""
    try:
        from app import text_search  # type: ignore[attr-defined]
    except ImportError:
        return []
    with engine.begin() as connection:
        return text_search.install_text_search(connection)


def build_corpus(dataset: dict[str, Any], dataset_dir: Path, rag: Any, cache: EmbeddingCache):
    from app.database import (
        Base, Document as StoredDocument, DocumentChunk, DocumentChunkParent, Faq, SessionLocal, engine,
    )
    from app.document_ingestion import chunk_document, extract_txt, group_document_children

    tables = [Faq.__table__, StoredDocument.__table__, DocumentChunkParent.__table__, DocumentChunk.__table__]
    Base.metadata.drop_all(engine, tables=list(reversed(tables)))
    Base.metadata.create_all(engine, tables=tables)
    text_search_steps = _install_text_search(engine) if engine.dialect.name == "postgresql" else []

    stored_documents: dict[str, Any] = {}
    store = InMemoryVectorStore(cache, stored_documents)
    session = SessionLocal()
    chunk_count = 0
    embedding_chars: list[int] = []
    try:
        for faq in dataset["faqs"]:
            session.add(Faq(id=faq["id"], tenant_id=faq["tenant_id"], question=faq["question"], answer=faq["answer"]))
            store.add(
                [f"Pergunta: {faq['question']}\nResposta: {faq['answer']}"],
                [{"source_id": faq["id"], "source_type": "faq", "tenant_id": faq["tenant_id"]}],
            )
        for spec in dataset["documents"]:
            raw = (dataset_dir / "retrieval_corpus" / spec["file"]).read_bytes()
            stored = StoredDocument(
                id=spec["id"], tenant_id=spec["tenant_id"], filename=spec["filename"],
                mime_type="text/plain", size_bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest(),
                status="ready", document_type=spec.get("document_type"),
                document_number=spec.get("document_number"), department=spec.get("department"),
                published_at=date.fromisoformat(spec["published_at"]) if spec.get("published_at") else None,
                valid_until=date.fromisoformat(spec["valid_until"]) if spec.get("valid_until") else None,
            )
            session.add(stored)
            stored_documents[stored.id] = stored.valid_until
            grouped = group_document_children(chunk_document(extract_txt(raw)))
            parent_ids = {}
            for parent in grouped.parents:
                parent_id = f"{spec['id']}-p{parent.parent_index}"
                parent_ids[parent.parent_index] = parent_id
                session.add(DocumentChunkParent(
                    id=parent_id, tenant_id=spec["tenant_id"], document_id=spec["id"],
                    parent_index=parent.parent_index, content=parent.content,
                    page_start=parent.page_start, page_end=parent.page_end, section_title=parent.section_title,
                ))
            session.flush()
            texts, metadatas = [], []
            for child in grouped.children:
                chunk = DocumentChunk(
                    id=f"{spec['id']}-c{child.chunk_index}", tenant_id=spec["tenant_id"],
                    document_id=spec["id"], parent_id=parent_ids[child.parent_index],
                    chunk_index=child.chunk_index, content=child.content,
                    page_start=child.page_start, page_end=child.page_end, section_title=child.section_title,
                )
                session.add(chunk)
                content = rag._document_chunk_content(stored, chunk)
                metadata = rag._normalize_extra_metadata(rag._document_chunk_metadata(stored, chunk))
                metadata.update(source_id=chunk.id, source_type="document_chunk", tenant_id=spec["tenant_id"])
                texts.append(content)
                metadatas.append(metadata)
                embedding_chars.append(len(content))
                chunk_count += 1
            store.add(texts, metadatas)
        session.commit()
    finally:
        session.close()
    return store, {
        "documents": len(dataset["documents"]),
        "faqs": len(dataset["faqs"]),
        "document_chunks": chunk_count,
        "mean_embedding_text_chars": _mean([float(n) for n in embedding_chars]),
        "text_search_setup": text_search_steps,
    }


# ─── Execução dos casos ──────────────────────────────────────────────────────

def _source_of(document: Any) -> str:
    metadata = document.metadata
    if metadata.get("source_type") in {"document_chunk", "document_parent"}:
        return str(metadata.get("document_id"))
    return str(metadata.get("source_id"))


def _prompt_parts(rag: Any, tenant: dict[str, Any], docs: list[Any], history: list[Any], question: str) -> dict[str, Any]:
    """Mede o prompt como o RAGEngine o monta (sem chamar o LLM).

    Usa os atalhos e limites da versão do runtime quando existem (recusa sem
    LLM, histórico só em seguimentos, teto de contexto), para comparar versões.
    """
    config = {"company_name": tenant["company_name"], "website": tenant["website"]}
    institution = rag._build_institution_context(config)
    if hasattr(rag, "REFUSAL_ANSWER"):
        from app.lexical_overlap import lexical_coverage

        if rag.small_talk_answer(question, config["company_name"]) is not None or (
            not docs and lexical_coverage(question, institution) < rag.LEXICAL_MIN_COVERAGE
        ):
            return {"llm_call": False, "system_tokens": 0, "document_context_tokens": 0,
                    "history_tokens": 0, "question_tokens": 0, "prompt_tokens": 0}
        docs = rag._cap_context_documents(docs, rag.RAG_MAX_CONTEXT_CHARS)
        history = rag._prompt_history(history) if history and rag.is_follow_up_question(question) else []
    doc_context = "\n\n---\n\n".join(rag._format_retrieved_document(d) for d in docs)
    context = f"{institution}\n\n---\n\n{doc_context}" if doc_context else institution
    system = (
        rag.SYSTEM_PROMPT.replace("{company_name}", config["company_name"])
        .replace("{website}", config["website"]).replace("{tone}", "cordial e objetivo")
        .replace("{today}", "15 de maio de 2026").replace("{context}", context)
    )
    history_text = "".join(turn.content for turn in history)
    return {
        "llm_call": True,
        "system_tokens": estimate_tokens(system),
        "document_context_tokens": estimate_tokens(doc_context),
        "history_tokens": estimate_tokens(history_text),
        "question_tokens": estimate_tokens(question),
        "prompt_tokens": estimate_tokens(system) + estimate_tokens(history_text) + estimate_tokens(question),
    }


async def run_case(rag: Any, dataset: dict[str, Any], case: dict[str, Any], today: date) -> dict[str, Any]:
    history = [SimpleNamespace(role=t["role"], content=t["content"]) for t in case.get("history", [])]
    started = time.perf_counter()
    if hasattr(rag, "retrieve_for_turn"):
        docs, nearest, query = await rag.retrieve_for_turn(case["question"], history, case["tenant_id"], today=today)
    else:  # versões anteriores do runtime, para comparar antes/depois
        query = rag.retrieval_query(case["question"], history)
        docs, nearest = await rag._retrieve_docs(query, case["tenant_id"], today=today)
    latency_ms = (time.perf_counter() - started) * 1000

    expected = case["expected"]
    sources = [_source_of(doc) for doc in docs]
    expected_sources = set(expected["sources"])
    context_text = normalize("\n".join(doc.page_content for doc in docs))
    evidence = expected.get("evidence", [])
    evidence_found = [item for item in evidence if normalize(item) in context_text]
    relevant_positions = [i for i, source in enumerate(sources) if source in expected_sources]
    forbidden = set(expected.get("forbidden_sources", []))
    uncertain_threshold = getattr(rag, "UNCERTAIN_DISTANCE_THRESHOLD", None)
    uncertain = getattr(rag, "uncertain_prefix_applies", None)
    if callable(uncertain):
        prefix = bool(uncertain(nearest, docs))
    else:
        prefix = nearest is not None and uncertain_threshold is not None and nearest >= uncertain_threshold

    result: dict[str, Any] = {
        "id": case["id"],
        "category": case["category"],
        "tenant_id": case["tenant_id"],
        "question": case["question"],
        "retrieval_query": query,
        "in_scope": expected["in_scope"],
        "returned_sources": sources,
        "returned_types": [doc.metadata.get("source_type") for doc in docs],
        "nearest_distance": round(nearest, 4) if nearest is not None else None,
        "uncertain_prefix": prefix,
        "latency_ms": round(latency_ms, 1),
        **_prompt_parts(rag, dataset["tenants"][case["tenant_id"]], docs, history, case["question"]),
    }
    if expected["in_scope"]:
        result["hit"] = bool(relevant_positions)
        result["reciprocal_rank"] = 1 / (relevant_positions[0] + 1) if relevant_positions else 0.0
        result["precision"] = len(relevant_positions) / len(docs) if docs else 0.0
        result["evidence_recall"] = len(evidence_found) / len(evidence) if evidence else None
        result["ok"] = bool(relevant_positions) and (not evidence or len(evidence_found) == len(evidence))
    else:
        result["returned_nothing"] = not docs
        result["forbidden_returned"] = bool(forbidden & set(sources))
        # Documento vencido: o importante é não voltar; a versão vigente pode aparecer.
        result["ok"] = not (forbidden & set(sources)) if forbidden else not docs
    return result


def summarize(results: list[dict[str, Any]]) -> dict[str, Any]:
    in_scope = [r for r in results if r["in_scope"]]
    out_scope = [r for r in results if not r["in_scope"]]
    evidence = [r["evidence_recall"] for r in in_scope if r["evidence_recall"] is not None]
    summary = {
        "cases": len(results),
        "ok_rate": _mean([float(r["ok"]) for r in results]),
        "in_scope": {
            "cases": len(in_scope),
            "hit_at_k": _mean([float(r["hit"]) for r in in_scope]),
            "mrr": _mean([r["reciprocal_rank"] for r in in_scope]),
            "precision": _mean([r["precision"] for r in in_scope]),
            "evidence_recall": _mean(evidence),
            "uncertain_prefix_rate": _mean([float(r["uncertain_prefix"]) for r in in_scope]),
        },
        "out_of_scope": {
            "cases": len(out_scope),
            "correct_empty_rate": _mean([float(r["returned_nothing"]) for r in out_scope]),
            "mean_returned_docs": _mean([float(len(r["returned_sources"])) for r in out_scope]),
            "forbidden_source_rate": _mean([float(r["forbidden_returned"]) for r in out_scope]),
            "uncertain_prefix_rate": _mean([float(r["uncertain_prefix"]) for r in out_scope]),
        },
        "llm_call_rate": _mean([float(r["llm_call"]) for r in results]),
        "prompt_tokens_estimate": {
            "mean": _mean([float(r["prompt_tokens"]) for r in results]),
            "mean_when_llm_called": _mean([float(r["prompt_tokens"]) for r in results if r["llm_call"]]),
            "max": max((r["prompt_tokens"] for r in results), default=0),
            "mean_document_context": _mean([float(r["document_context_tokens"]) for r in results]),
            "mean_system_without_documents": _mean(
                [float(r["system_tokens"] - r["document_context_tokens"]) for r in results]
            ),
        },
        "latency_ms_mean": _mean([r["latency_ms"] for r in results]),
    }
    by_category: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for result in results:
        by_category[result["category"]].append(result)
    summary["by_category"] = {
        category: {"cases": len(items), "ok_rate": _mean([float(r["ok"]) for r in items])}
        for category, items in sorted(by_category.items())
    }
    return summary


async def evaluate(args: argparse.Namespace) -> dict[str, Any]:
    database_url = _ensure_safe_database_url(args.database_url) if args.database_url else None
    _configure_environment(database_url)
    sys.path.insert(0, str(BACKEND_ROOT))
    from app import rag_engine as rag

    dataset = json.loads(args.dataset.read_text(encoding="utf-8"))
    today = date.fromisoformat(dataset["evaluation_date"])
    cache = EmbeddingCache(rag._get_embeddings(), rag.EMBED_MODEL, None if args.no_cache else args.cache)
    store, corpus_stats = build_corpus(dataset, args.dataset.parent, rag, cache)
    rag._get_vector_store = lambda _tenant_id: store  # type: ignore[assignment]
    if args.case:
        dataset["cases"] = [case for case in dataset["cases"] if case["id"] in set(args.case)]

    results = [await run_case(rag, dataset, case, today) for case in dataset["cases"]]
    cache.save()
    return {
        "report_version": 1,
        "runner_version": RUNNER_VERSION,
        "dataset_version": dataset["dataset_version"],
        "evaluation_date": dataset["evaluation_date"],
        "mode": "production-retrieval-code-in-memory-vectors",
        "lexical_search": "postgresql" if database_url else "disabled (sqlite)",
        "configuration": {
            "embedding_model": rag.EMBED_MODEL,
            "similarity_threshold": rag.SIMILARITY_THRESHOLD,
            "uncertain_distance_threshold": getattr(rag, "UNCERTAIN_DISTANCE_THRESHOLD", None),
            "top_k": rag.TOP_K_DOCS,
            "reranker_enabled": rag.RERANKER_ENABLED,
            "tokens": "estimativa len/3.5; nenhuma chamada à Groq",
        },
        "corpus": corpus_stats,
        "summary": summarize(results),
        "cases": results,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--dataset", type=Path, default=DEFAULT_DATASET)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--database-url", help="PostgreSQL LOCAL e descartável para a busca lexical.")
    parser.add_argument("--cache", type=Path, default=Path.home() / ".cache" / "echomind_eval" / "embeddings.json")
    parser.add_argument("--no-cache", action="store_true")
    parser.add_argument("--case", action="append", help="Roda só os casos indicados (repetível).")
    args = parser.parse_args()
    report = asyncio.run(evaluate(args))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report["summary"], ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
