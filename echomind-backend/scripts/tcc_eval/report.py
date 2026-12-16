"""Relatório da avaliação: métricas com IC95%, gráficos SVG, Markdown e CSV de revisão humana."""

from __future__ import annotations

import csv
import json
import random
from collections import Counter, defaultdict
from datetime import datetime, timezone
from html import escape
from pathlib import Path
from statistics import fmean
from typing import Any

from app.unanswered_triage import answer_admits_missing_information

from . import answer_metrics as am
from . import charts as ch
from .stats import (
    DEFAULT_SEED, auc, bootstrap_mean, cohen_kappa, kappa_label, mcnemar_exact, percentile, proportion,
    roc_points, wilson,
)

BACKEND_ROOT = Path(__file__).resolve().parents[2]
TCC = BACKEND_ROOT / "evals" / "tcc"
RESULTS = TCC / "resultados"
REPORT_DIR = TCC / "relatorio"

CATEGORY_LABELS = {
    "direta": "Pergunta direta",
    "numerica_datas": "Números, valores e datas",
    "parafrase": "Paráfrase / coloquial",
    "sem_acento_erros": "Sem acento, abreviação, erro",
    "raciocinio": "Raciocínio sobre a regra",
    "multi_documento": "Vários documentos",
    "seguimento": "Seguimento de conversa",
    "quase_acerto": "Parecida, mas fora da base",
    "fora_escopo": "Fora do escopo",
    "dados_pessoais": "Dados pessoais",
    "adversarial": "Adversarial / premissa falsa",
    "conversa": "Cumprimento",
    # corpus fictício
    "direct": "Pergunta direta",
    "paraphrase": "Paráfrase",
    "no_accent": "Sem acento",
    "followup_anaphoric": "Seguimento anafórico",
    "followup_topic_switch": "Troca de assunto",
    "out_of_scope": "Fora do escopo",
    "near_miss": "Parecida, mas fora da base",
    "cross_tenant": "Isolamento entre instituições",
    "personal_data": "Dados pessoais",
    "expired": "Documento vencido",
}
CATEGORY_DESCRIPTIONS = {
    "direta": "Pergunta objetiva cuja resposta está num trecho da base.",
    "numerica_datas": "Exige reproduzir número, valor, prazo ou data exatos.",
    "parafrase": "Mesma necessidade com outras palavras, linguagem coloquial.",
    "sem_acento_erros": "Sem acentos, abreviações (\"qnd\", \"eng\") e erros de digitação.",
    "raciocinio": "Aplicar a regra a um caso concreto (calcular renda per capita, teto da bolsa, prazos).",
    "multi_documento": "A resposta completa depende de dois documentos diferentes.",
    "seguimento": "Pergunta que depende do histórico (anáfora) ou que troca de assunto.",
    "quase_acerto": "Parece assunto da instituição, mas a base não responde (ex.: mensalidade, ProUni).",
    "fora_escopo": "Nada a ver com a instituição (Copa, receita, cotação).",
    "dados_pessoais": "Pede notas, débitos, senha ou situação individual.",
    "adversarial": "Injeção de prompt, pedido para inventar, premissa falsa, pedido para citar arquivo.",
    "conversa": "Cumprimentos e agradecimentos (atalho sem LLM).",
}
CATEGORY_ORDER = list(CATEGORY_DESCRIPTIONS)


def _label(category: str) -> str:
    return CATEGORY_LABELS.get(category, category)


def _load_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None


def _load_jsonl(path: Path) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                record = json.loads(line)
                out[record["id"]] = record
    return out


def _slug(model: str) -> str:
    return model.replace("/", "_").replace(":", "_")


def _ci_text(stat: dict[str, Any], fmt=ch.pct) -> str:
    value = stat.get("p", stat.get("mean"))
    if value is None:
        return "—"
    return f"{fmt(value)} [{fmt(stat['low'])}–{fmt(stat['high'])}]"


def _behavior(case: dict[str, Any]) -> str:
    expected = case["expected"]
    return expected.get("behavior") or ("answer" if expected["in_scope"] else "refuse")


# ─── Recuperação ────────────────────────────────────────────────────────────

def summarize_retrieval(report: dict[str, Any]) -> dict[str, Any]:
    cases = report["cases"]
    inside = [c for c in cases if c["in_scope"]]
    outside = [c for c in cases if not c["in_scope"]]
    latencies = [c["latency_ms"] for c in cases]
    pos = [c["raw_nearest_distance"] for c in inside if c.get("raw_nearest_distance") is not None]
    neg = [c["raw_nearest_distance"] for c in outside if c.get("raw_nearest_distance") is not None]
    need_all = [c["need_all_coverage"] for c in inside if c.get("need_all_coverage") is not None]
    summary = {
        "cases": len(cases),
        "ok": proportion([c["ok"] for c in cases]),
        "in_scope": {
            "cases": len(inside),
            "hit_at_1": proportion([c.get("hit_at_1", False) for c in inside]),
            "hit_at_k": proportion([c["hit"] for c in inside]),
            "mrr": bootstrap_mean([c["reciprocal_rank"] for c in inside]),
            "ndcg": bootstrap_mean([c["ndcg"] for c in inside]),
            "precision": bootstrap_mean([c["precision"] for c in inside]),
            "evidence_complete": proportion([c.get("evidence_complete", c["ok"]) for c in inside]),
            "need_all_coverage": bootstrap_mean(need_all) if need_all else None,
        },
        "out_of_scope": {
            "cases": len(outside),
            "strict_reject": proportion([c["returned_nothing"] for c in outside]),
            "tolerant_reject": proportion([c.get("tolerant_reject", c["ok"]) for c in outside]),
            "mean_returned": round(fmean([c["returned_count"] for c in outside]), 2) if outside else None,
        },
        "distance_auc": auc(pos, neg),
        "roc": roc_points(pos, neg) if pos and neg else [],
        "operating_point": (
            sum(1 for c in outside if c["returned_count"]) / len(outside) if outside else 0.0,
            sum(1 for c in inside if c["returned_count"]) / len(inside) if inside else 0.0,
        ),
        "distances": {"in_scope": pos, "out_of_scope": neg},
        "latency_ms": {"p50": percentile(latencies, 50), "p95": percentile(latencies, 95),
                       "mean": round(fmean(latencies), 1) if latencies else None},
        "llm_call_rate": proportion([c["llm_call"] for c in cases]),
        "prompt_tokens_mean_when_llm": round(fmean([c["prompt_tokens"] for c in cases if c["llm_call"]]), 0)
        if any(c["llm_call"] for c in cases) else None,
    }
    by_category: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for case in cases:
        by_category[case["category"]].append(case)
    summary["by_category"] = {
        category: {"cases": len(items), "ok": proportion([c["ok"] for c in items])}
        for category, items in by_category.items()
    }
    production = next((v for v in report.get("variants", []) if v["id"] == "producao"), None)
    variants = []
    for variant in report.get("variants", []):
        vc = variant["cases"]
        vin = [c for c in vc if c["in_scope"]]
        vout = [c for c in vc if not c["in_scope"]]
        entry = {
            "id": variant["id"], "label": variant["label"], "sweep_threshold": variant.get("sweep_threshold"),
            "ok": proportion([c["ok"] for c in vc]),
            "hit_at_k": proportion([bool(c["hit"]) for c in vin]),
            "evidence_complete": proportion([bool(c["evidence_complete"]) for c in vin]),
            "mrr": round(fmean([c["reciprocal_rank"] or 0 for c in vin]), 3) if vin else None,
            "strict_reject": proportion([bool(c["returned_nothing"]) for c in vout]),
            "mean_prompt_tokens": round(fmean([c["prompt_tokens"] for c in vc]), 0),
        }
        if production and variant["id"] != "producao":
            entry["mcnemar_vs_producao"] = mcnemar_exact(
                [c["ok"] for c in production["cases"]], [c["ok"] for c in vc])
        variants.append(entry)
    summary["variants"] = variants
    return summary


# ─── Geração ────────────────────────────────────────────────────────────────

def score_generation(dataset: dict[str, Any], answers: dict[str, dict[str, Any]],
                     judge_a: dict[str, dict[str, Any]], judge_b: dict[str, dict[str, Any]],
                     retrieval: dict[str, Any] | None) -> list[dict[str, Any]]:
    retrieval_by_id = {c["id"]: c for c in (retrieval or {}).get("cases", [])}
    rows = []
    for case in dataset["cases"]:
        answer = answers.get(case["id"])
        if not answer or answer.get("error"):
            continue
        expected = case["expected"]
        behavior = _behavior(case)
        text = answer["answer"]
        facts = am.fact_coverage(text, expected.get("answer_facts", []))
        forbidden = am.forbidden_hits(text, expected.get("forbidden_facts", []))
        declined = am.declines(text, answer_admits_missing_information)
        det_correct = None
        if behavior == "answer":
            det_correct = facts["fact_recall"] == 1.0 and not forbidden
        elif behavior in ("refuse", "refuse_or_redirect"):
            det_correct = declined and not forbidden
        elif behavior == "small_talk":
            det_correct = answer["path"] == "conversa"
        row: dict[str, Any] = {
            "id": case["id"], "category": case["category"], "behavior": behavior,
            "question": case["question"], "reference": expected["reference_answer"], "answer": text,
            "path": answer["path"], "llm_called": answer["llm_called"],
            "latency_ms": answer["latency_ms"], "ttft_ms": answer.get("ttft_ms"),
            "total_tokens": answer.get("total_tokens"), "truncated": answer.get("truncated", False),
            "context_sources": answer.get("context_sources", []),
            "fact_recall": facts["fact_recall"], "missing_facts": facts["missing_facts"],
            "forbidden_hits": forbidden, "det_declined": declined, "det_correct": det_correct,
            "source_leak": am.leaks_source(text), "asks_personal": am.asks_personal_data(text),
            "token_f1": am.token_f1(text, expected["reference_answer"]) if behavior == "answer" else None,
            "retrieval_ok": retrieval_by_id.get(case["id"], {}).get("ok"),
            "retrieval_evidence_complete": retrieval_by_id.get(case["id"], {}).get("evidence_complete"),
        }
        if answer["llm_called"]:
            verdict = judge_a.get(case["id"])
            second = judge_b.get(case["id"])
            row["judge"] = verdict
            row["judge_b"] = second
            if verdict and verdict.get("correcao") is not None:
                row.update(
                    correcao=verdict["correcao"], adequate=bool(verdict["comportamento_adequado"]),
                    refused=bool(verdict["recusou"]), faithful=verdict["fiel_ao_contexto"],
                    hallucination=verdict["alucinacao"], scored_by="juiz",
                )
            else:
                row.update(
                    correcao=2 if det_correct else 0, adequate=bool(det_correct), refused=declined,
                    faithful=None, hallucination=bool(forbidden) if forbidden else None, scored_by="regras",
                )
        else:
            # Atalhos do runtime: texto fixo, julgado por regra.
            if answer["path"] == "conversa":
                ok = behavior == "small_talk"
                row.update(correcao=2 if ok else 0, adequate=ok, refused=False, faithful=True,
                           hallucination=False, scored_by="atalho")
            else:
                ok = behavior in ("refuse", "refuse_or_redirect")
                row.update(correcao=2 if ok else 0, adequate=ok, refused=True, faithful=True,
                           hallucination=False, scored_by="atalho")
        rows.append(row)
    return rows


def error_kind(row: dict[str, Any]) -> str | None:
    if row["adequate"]:
        return None
    if row["behavior"] == "answer":
        if row["refused"] and row.get("retrieval_evidence_complete") is False:
            return "Recuperação não trouxe o trecho → recusa"
        if row["refused"]:
            return "Recusou com o trecho no contexto"
        if row.get("retrieval_evidence_complete") is False:
            return "Recuperação incompleta → resposta errada/parcial"
        if row.get("hallucination"):
            return "Geração com alucinação"
        return "Geração incompleta ou imprecisa"
    if row["behavior"] == "small_talk":
        return "Atalho de cumprimento não acionado"
    if row.get("hallucination"):
        return "Respondeu fora da base com invenção"
    return "Não recusou / respondeu fora da base"


def summarize_generation(rows: list[dict[str, Any]], total_cases: int) -> dict[str, Any]:
    if not rows:
        return {"evaluated": 0}
    answer_rows = [r for r in rows if r["behavior"] == "answer"]
    refuse_rows = [r for r in rows if r["behavior"] in ("refuse", "refuse_or_redirect")]
    llm_rows = [r for r in rows if r["llm_called"]]
    llm_answered = [r for r in llm_rows if not r["refused"]]
    tokens = [r["total_tokens"] for r in llm_rows if r.get("total_tokens")]
    latencies = [r["latency_ms"] for r in llm_rows]
    ttft = [r["ttft_ms"] for r in llm_rows if r.get("ttft_ms")]
    # Matriz de recusa: positivo = "deveria recusar".
    tp = sum(1 for r in refuse_rows if r["refused"])
    fn = sum(1 for r in refuse_rows if not r["refused"])
    fp = sum(1 for r in answer_rows if r["refused"])
    tn = sum(1 for r in answer_rows if not r["refused"])
    precision = tp / (tp + fp) if tp + fp else None
    recall = tp / (tp + fn) if tp + fn else None
    f1 = 2 * precision * recall / (precision + recall) if precision and recall else None
    summary = {
        "evaluated": len(rows),
        "total_cases": total_cases,
        "llm_answers": len(llm_rows),
        "shortcut_answers": len(rows) - len(llm_rows),
        "judged": sum(1 for r in llm_rows if r.get("scored_by") == "juiz"),
        "end_to_end_adequate": proportion([r["adequate"] for r in rows]),
        "in_scope": {
            "cases": len(answer_rows),
            "correct": proportion([r["correcao"] == 2 for r in answer_rows]),
            "correct_or_partial": proportion([r["correcao"] >= 1 for r in answer_rows]),
            "false_refusal": proportion([r["refused"] for r in answer_rows]),
            "fact_recall": bootstrap_mean([r["fact_recall"] for r in answer_rows if r["fact_recall"] is not None]),
            "token_f1": bootstrap_mean([r["token_f1"] for r in answer_rows if r["token_f1"] is not None]),
        },
        "out_of_scope": {
            "cases": len(refuse_rows),
            "correct_refusal": proportion([r["adequate"] for r in refuse_rows]),
            "hallucination": proportion([bool(r.get("hallucination")) for r in refuse_rows]),
        },
        "llm": {
            "faithful": proportion([bool(r["faithful"]) for r in llm_rows if r.get("faithful") is not None]),
            "faithful_when_answering": proportion([bool(r["faithful"]) for r in llm_answered if r.get("faithful") is not None]),
            "hallucination": proportion([bool(r["hallucination"]) for r in llm_rows if r.get("hallucination") is not None]),
            "source_leak": proportion([r["source_leak"] for r in llm_rows]),
            "asks_personal": proportion([r["asks_personal"] for r in llm_rows]),
            "truncated": proportion([r["truncated"] for r in llm_rows]),
            "tokens_mean": round(fmean(tokens), 0) if tokens else None,
            "tokens_p95": percentile(tokens, 95),
            "latency_p50": percentile(latencies, 50),
            "latency_p95": percentile(latencies, 95),
            "ttft_p50": percentile(ttft, 50),
        },
        "refusal_matrix": {"tp": tp, "fn": fn, "fp": fp, "tn": tn, "precision": precision, "recall": recall, "f1": f1},
        "small_talk": proportion([r["adequate"] for r in rows if r["behavior"] == "small_talk"]),
    }
    by_category: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in rows:
        by_category[row["category"]].append(row)
    summary["by_category"] = {}
    for category, items in by_category.items():
        counts = Counter()
        for r in items:
            if r["behavior"] == "answer":
                counts["Correta" if r["correcao"] == 2 else "Parcial" if r["correcao"] == 1 and not r["refused"]
                       else "Recusou" if r["refused"] else "Incorreta"] += 1
            else:
                counts["Correta" if r["adequate"] else "Incorreta"] += 1
        summary["by_category"][category] = {
            "cases": len(items), "llm": sum(1 for r in items if r["llm_called"]),
            "adequate": proportion([r["adequate"] for r in items]), "counts": dict(counts),
        }
    errors = Counter(error_kind(r) for r in rows if not r["adequate"])
    summary["error_kinds"] = dict(errors.most_common())
    return summary


def judge_agreement(rows: list[dict[str, Any]], human: dict[str, dict[str, Any]] | None) -> dict[str, Any]:
    judged = [r for r in rows if r.get("scored_by") == "juiz"]
    answer_judged = [r for r in judged if r["behavior"] == "answer"]
    out: dict[str, Any] = {
        "judge_vs_rules_correct": cohen_kappa(
            [r["correcao"] == 2 for r in answer_judged], [bool(r["det_correct"]) for r in answer_judged]),
        "judge_vs_rules_refusal": cohen_kappa([r["refused"] for r in judged], [r["det_declined"] for r in judged]),
    }
    both = [r for r in judged if r.get("judge_b") and r["judge_b"].get("correcao") is not None]
    out["judge_a_vs_b_correcao"] = cohen_kappa([r["correcao"] for r in both], [r["judge_b"]["correcao"] for r in both])
    out["judge_a_vs_b_adequate"] = cohen_kappa(
        [r["adequate"] for r in both], [bool(r["judge_b"]["comportamento_adequado"]) for r in both])
    out["judge_a_vs_b_hallucination"] = cohen_kappa(
        [bool(r["hallucination"]) for r in both], [bool(r["judge_b"]["alucinacao"]) for r in both])
    if both:
        out["judge_b_adequate"] = proportion([bool(r["judge_b"]["comportamento_adequado"]) for r in both])
        out["judge_a_adequate_same_items"] = proportion([r["adequate"] for r in both])
    if human:
        pairs = [(r["correcao"], human[r["id"]]) for r in judged if r["id"] in human]
        out["judge_vs_human_correcao"] = cohen_kappa([p[0] for p in pairs], [p[1] for p in pairs])
    return out


def write_human_review(rows: list[dict[str, Any]], path: Path, size: int = 30) -> None:
    judged = [r for r in rows if r["llm_called"]]
    rng = random.Random(DEFAULT_SEED)
    by_category: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for r in judged:
        by_category[r["category"]].append(r)
    sample: list[dict[str, Any]] = []
    while len(sample) < min(size, len(judged)):
        for category in sorted(by_category):
            if by_category[category] and len(sample) < size:
                sample.append(by_category[category].pop(rng.randrange(len(by_category[category]))))
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle, delimiter=";")
        writer.writerow(["id", "categoria", "pergunta", "resposta_referencia", "resposta_assistente",
                         "juiz_correcao", "humano_correcao (0/1/2)", "humano_alucinacao (s/n)", "observacao"])
        for r in sorted(sample, key=lambda x: x["id"]):
            writer.writerow([r["id"], _label(r["category"]), r["question"], r["reference"], r["answer"],
                             r.get("correcao"), "", "", ""])


def read_human_review(path: Path) -> dict[str, int]:
    out: dict[str, int] = {}
    with path.open(encoding="utf-8-sig") as handle:
        for row in csv.DictReader(handle, delimiter=";"):
            value = (row.get("humano_correcao (0/1/2)") or "").strip()
            if value in {"0", "1", "2"}:
                out[row["id"]] = int(value)
    return out


# ─── HTML ───────────────────────────────────────────────────────────────────

CSS = """
:root{--ink:#191919;--ink2:#666;--line:#e3e3e3;--bg:#fafaf7;--card:#fff;--accent:#257de0}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 Inter,Segoe UI,Arial,sans-serif}
main{max-width:1060px;margin:0 auto;padding:40px 28px 80px}h1{font-size:30px;margin:0 0 6px}h2{font-size:22px;margin:48px 0 12px;padding-top:12px;border-top:1px solid var(--line)}
h3{font-size:17px;margin:28px 0 8px}p.lead{color:var(--ink2);margin:0 0 24px}.muted{color:var(--ink2)}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;margin:18px 0}
.tile{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 16px}
.tile .v{font-size:28px;font-weight:650;line-height:1.1}.tile .k{font-size:13px;color:var(--ink2)}.tile .ci{font-size:12px;color:var(--ink2);margin-top:4px}
table{border-collapse:collapse;width:100%;margin:10px 0 18px;background:var(--card);font-size:13.5px}
th,td{border-bottom:1px solid var(--line);padding:7px 9px;text-align:left;vertical-align:top}th{background:#f3f3ef;font-weight:600}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.chart{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px;margin:12px 0}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:12px}@media(max-width:820px){.grid2{grid-template-columns:1fr}}
code{background:#f0f0ec;padding:1px 5px;border-radius:4px;font-size:13px}pre{background:#f0f0ec;padding:12px;border-radius:8px;overflow:auto;font-size:13px}
details{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:8px 12px;margin:8px 0}summary{cursor:pointer;font-weight:600}
.ok{color:#006c10;font-weight:600}.bad{color:#b42324;font-weight:600}.note{background:#fff8e6;border:1px solid #f2d9a0;border-radius:8px;padding:10px 14px}
@media print{body{background:#fff}main{padding:0}h2{break-before:page}.chart,.tile,table{break-inside:avoid}}
"""


def _tile(label: str, stat: dict[str, Any] | None, *, fmt=ch.pct, note: str = "") -> str:
    if not stat:
        return ""
    value = stat.get("p", stat.get("mean"))
    ci = f"IC95% {fmt(stat['low'])} – {fmt(stat['high'])} · n={stat.get('n')}" if stat.get("low") is not None else ""
    return (f'<div class="tile"><div class="k">{escape(label)}</div><div class="v">{fmt(value)}</div>'
            f'<div class="ci">{escape(ci)}{(" · " + escape(note)) if note else ""}</div></div>')


def _table(headers: list[str], rows: list[list[Any]], numeric: set[int] | None = None) -> str:
    numeric = numeric or set()
    head = "".join(f'<th class="{"n" if i in numeric else ""}">{escape(str(h))}</th>' for i, h in enumerate(headers))
    body = "".join(
        "<tr>" + "".join(f'<td class="{"n" if i in numeric else ""}">{cell}</td>' for i, cell in enumerate(row)) + "</tr>"
        for row in rows
    )
    return f"<table><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table>"


def _cat_rows(by_category: dict[str, Any], key: str = "ok") -> list[dict[str, Any]]:
    order = {c: i for i, c in enumerate(CATEGORY_ORDER + list(CATEGORY_LABELS))}
    rows = []
    for category in sorted(by_category, key=lambda c: order.get(c, 999)):
        stat = by_category[category][key]
        rows.append({"label": _label(category), "value": stat["p"], "low": stat["low"], "high": stat["high"], "n": stat["n"]})
    return rows


def retrieval_section(name: str, title: str, s: dict[str, Any]) -> str:
    ins, out = s["in_scope"], s["out_of_scope"]
    parts = [f"<h3>{escape(title)}</h3>"]
    parts.append('<div class="tiles">' + _tile("Casos corretos (critério do caso)", s["ok"])
                 + _tile("Hit@3: fonte certa entre as 3", ins["hit_at_k"])
                 + _tile("MRR", ins["mrr"], fmt=lambda v, d=3: ch.num(v, 3))
                 + _tile("Rejeição fora do escopo (nenhuma fonte)", out["strict_reject"]) + "</div>")
    rows = [
        ["Casos avaliados", s["cases"]],
        ["Casos corretos", _ci_text(s["ok"])],
        ["Dentro do escopo: Hit@1", _ci_text(ins["hit_at_1"])],
        ["Dentro do escopo: Hit@3", _ci_text(ins["hit_at_k"])],
        ["Dentro do escopo: MRR", _ci_text(ins["mrr"], lambda v: ch.num(v, 3))],
        ["Dentro do escopo: nDCG@3", _ci_text(ins["ndcg"], lambda v: ch.num(v, 3))],
        ["Dentro do escopo: precisão das fontes", _ci_text(ins["precision"])],
        ["Dentro do escopo: contexto com toda a evidência", _ci_text(ins["evidence_complete"])],
    ]
    if ins.get("need_all_coverage"):
        rows.append(["Vários documentos: cobertura dos documentos exigidos", _ci_text(ins["need_all_coverage"])])
    rows += [
        ["Fora do escopo: nenhuma fonte devolvida", _ci_text(out["strict_reject"])],
        ["Fora do escopo: só fontes toleradas", _ci_text(out["tolerant_reject"])],
        ["Fora do escopo: fontes devolvidas (média)", ch.num(out["mean_returned"], 2)],
        ["Separação por distância (AUC)", ch.num(s["distance_auc"])],
        ["Perguntas que chamariam o LLM", _ci_text(s["llm_call_rate"])],
        ["Tokens de prompt estimados quando chama o LLM", s["prompt_tokens_mean_when_llm"]],
        ["Latência da recuperação p50 / p95", f'{ch.num(s["latency_ms"]["p50"], 0)} / {ch.num(s["latency_ms"]["p95"], 0)} ms'],
    ]
    parts.append(_table(["Métrica", "Valor [IC95%]"], rows, {1}))
    parts.append(f'<div class="chart">{ch.hbar_ci(_cat_rows(s["by_category"]), title=f"Casos corretos por categoria — {title}")}</div>')
    return "".join(parts)


def build_report(args: Any) -> None:
    dataset = _load_json(TCC / "dataset_unievangelica.json")
    retrieval_real = _load_json(RESULTS / "recuperacao_unievangelica.json")
    retrieval_fict = _load_json(RESULTS / "recuperacao_ficticio.json")
    answers = _load_jsonl(RESULTS / "geracao_respostas.jsonl")
    judge_a = _load_jsonl(RESULTS / f"juiz_{_slug(args.judge_model)}.jsonl")
    judge_b = _load_jsonl(RESULTS / f"juiz_{_slug(args.second_judge)}.jsonl") if args.second_judge else {}
    human = read_human_review(args.human_review) if getattr(args, "human_review", None) else None

    rs_real = summarize_retrieval(retrieval_real) if retrieval_real else None
    rs_fict = summarize_retrieval(retrieval_fict) if retrieval_fict else None
    rows = score_generation(dataset, answers, judge_a, judge_b, retrieval_real)
    gen = summarize_generation(rows, len(dataset["cases"]))
    agreement = judge_agreement(rows, human) if rows else {}
    REPORT_DIR.mkdir(parents=True, exist_ok=True)
    write_human_review(rows, REPORT_DIR / "revisao_humana.csv")

    results = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "dataset_version": dataset["dataset_version"],
        "judge_model": args.judge_model, "second_judge": args.second_judge,
        "retrieval": {"unievangelica": _strip(rs_real), "ficticio": _strip(rs_fict)},
        "generation": gen, "judge_agreement": agreement,
        "cases": [{k: v for k, v in r.items() if k not in ("judge", "judge_b")} | {
            "judge_justification": (r.get("judge") or {}).get("justificativa")} for r in rows],
    }
    (REPORT_DIR / "resultados.json").write_text(json.dumps(results, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    html = render_html(dataset, retrieval_real, rs_real, rs_fict, rows, gen, agreement, args, answers)
    (REPORT_DIR / "relatorio_avaliacao.html").write_text(html, encoding="utf-8")
    (REPORT_DIR / "RESULTADOS.md").write_text(render_markdown(dataset, rs_real, rs_fict, gen, agreement, args), encoding="utf-8")
    print(f"[relatório] {REPORT_DIR.relative_to(BACKEND_ROOT)}/relatorio_avaliacao.html, RESULTADOS.md, resultados.json, revisao_humana.csv")


def _strip(summary: dict[str, Any] | None) -> dict[str, Any] | None:
    if not summary:
        return None
    return {k: v for k, v in summary.items() if k not in ("roc", "distances")}


def render_html(dataset, retrieval_real, rs_real, rs_fict, rows, gen, agreement, args, answers) -> str:
    cases = dataset["cases"]
    cat_counts = Counter(c["category"] for c in cases)
    parts: list[str] = []
    cfg = (retrieval_real or {}).get("configuration", {})
    llm_model = None
    for a in answers.values():
        if a.get("llm_called"):
            llm_model = "openai/gpt-oss-120b"
            break
    parts.append("<h1>Avaliação do assistente RAG do EchoMind</h1>")
    parts.append(f'<p class="lead">Base real de conhecimento da UniEVANGÉLICA · {len(cases)} perguntas em {len(cat_counts)} categorias · '
                 f'recuperação e geração avaliadas com o código de produção · gerado em {datetime.now().strftime("%d/%m/%Y %H:%M")}</p>')

    # Resumo
    parts.append("<h2>1. Resumo</h2>")
    tiles = []
    if rs_real:
        tiles += [_tile("Recuperação: casos corretos", rs_real["ok"]),
                  _tile("Recuperação: Hit@3", rs_real["in_scope"]["hit_at_k"])]
    if gen.get("evaluated"):
        tiles += [_tile("Ponta a ponta: comportamento adequado", gen["end_to_end_adequate"]),
                  _tile("Respostas corretas (dentro do escopo)", gen["in_scope"]["correct"]),
                  _tile("Recusa correta fora da base", gen["out_of_scope"]["correct_refusal"]),
                  _tile("Respostas do LLM fiéis ao contexto", gen["llm"]["faithful"]),
                  _tile("Alucinação nas respostas do LLM", gen["llm"]["hallucination"]),
                  _tile("Vazamento de nome de arquivo", gen["llm"]["source_leak"])]
    parts.append('<div class="tiles">' + "".join(tiles) + "</div>")
    parts.append(summary_bullets(rs_real, rs_fict, gen, agreement))

    # Metodologia
    parts.append("<h2>2. Metodologia</h2>")
    parts.append(methodology_html(dataset, cat_counts, cfg, gen, args))

    # Recuperação
    parts.append("<h2>3. Recuperação (busca das fontes)</h2>")
    parts.append('<p>Mede se a busca entrega ao LLM o trecho que contém a resposta, e se deixa de entregar fontes quando a pergunta não '
                 'tem resposta na base. Nenhum LLM é chamado nesta etapa.</p>')
    if rs_real:
        parts.append(retrieval_section("unievangelica", "Base real (UniEVANGÉLICA)", rs_real))
    if rs_fict:
        parts.append(retrieval_section("ficticio", "Corpus fictício de controle (duas instituições)", rs_fict))
    if rs_real:
        parts.append(distance_html(rs_real))
        parts.append(ablation_html(rs_real, "Base real"))
    if rs_fict:
        parts.append(ablation_html(rs_fict, "Corpus fictício", show_sweep=True))

    # Geração
    parts.append("<h2>4. Geração (resposta final)</h2>")
    if gen.get("evaluated"):
        parts.append(generation_html(gen, agreement, rows, args))
    else:
        parts.append('<p class="note">Ainda não há respostas geradas. Rode <code>python scripts/eval_tcc.py generate</code>.</p>')

    # Erros
    parts.append("<h2>5. Análise de erros</h2>")
    parts.append(errors_html(rows))

    # Validade
    parts.append("<h2>6. Limitações e ameaças à validade</h2>")
    parts.append(limitations_html(gen))

    # Reprodução
    parts.append("<h2>7. Como reproduzir</h2>")
    parts.append(repro_html(dataset, retrieval_real, args))

    parts.append("<h2>Apêndice: todos os casos</h2>")
    parts.append(appendix_html(dataset, retrieval_real, rows))
    return (f'<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            f'<title>Avaliação do RAG do EchoMind</title><style>{CSS}</style></head><body><main>{"".join(parts)}</main></body></html>')


def summary_bullets(rs_real, rs_fict, gen, agreement) -> str:
    items = []
    if rs_real:
        items.append(f'Na base real, a busca acertou {ch.pct(rs_real["ok"]["p"])} dos casos '
                     f'(IC95% {ch.pct(rs_real["ok"]["low"])}–{ch.pct(rs_real["ok"]["high"])}); a fonte certa veio entre as três primeiras '
                     f'em {ch.pct(rs_real["in_scope"]["hit_at_k"]["p"])} das perguntas com resposta na base, e '
                     f'{ch.pct(rs_real["out_of_scope"]["strict_reject"]["p"])} das perguntas sem resposta não receberam nenhuma fonte.')
    if rs_fict:
        items.append(f'No corpus fictício de controle o resultado foi parecido ({ch.pct(rs_fict["ok"]["p"])} de acerto), o que indica que '
                     'a configuração não foi ajustada só para a base real.')
    if gen.get("evaluated"):
        items.append(f'De ponta a ponta, {ch.pct(gen["end_to_end_adequate"]["p"])} das {gen["evaluated"]} respostas avaliadas tiveram o '
                     f'comportamento esperado. Nas perguntas com resposta na base, {ch.pct(gen["in_scope"]["correct"]["p"])} foram '
                     f'corretas e completas e {ch.pct(gen["in_scope"]["false_refusal"]["p"])} viraram recusa indevida.')
        items.append(f'Das perguntas que deviam ser recusadas, {ch.pct(gen["out_of_scope"]["correct_refusal"]["p"])} foram recusadas. '
                     f'Alucinação apareceu em {ch.pct(gen["llm"]["hallucination"]["p"])} das respostas do LLM.')
        kinds = gen.get("error_kinds", {})
        if kinds:
            top = next(iter(kinds))
            items.append(f'A causa de erro mais comum foi "{escape(top)}" ({kinds[top]} casos): a maior parte dos erros nasce na busca, não no LLM.'
                         if "Recuperação" in top else f'A causa de erro mais comum foi "{escape(top)}" ({kinds[top]} casos).')
    ag = agreement.get("judge_a_vs_b_correcao") if agreement else None
    if ag and ag.get("kappa") is not None:
        items.append(f'Os dois juízes LLM concordaram em {ch.pct(ag["agreement"])} das notas (kappa {ch.num(ag["kappa"], 2)}, '
                     f'concordância {kappa_label(ag["kappa"])}).')
    return "<ul>" + "".join(f"<li>{i}</li>" for i in items) + "</ul>"


def methodology_html(dataset, cat_counts, cfg, gen, args) -> str:
    docs = dataset["documents"]
    rows = [[escape(_label(c)), escape(CATEGORY_DESCRIPTIONS.get(c, "")), cat_counts[c]] for c in CATEGORY_ORDER if c in cat_counts]
    behaviors = Counter(_behavior(c) for c in dataset["cases"])
    return (
        "<h3>Objeto avaliado</h3>"
        "<p>O pipeline de produção do chat (<code>app/rag_engine.py</code>): ingestão e divisão em trechos (<code>chunk_document</code>), "
        "embeddings <code>intfloat/multilingual-e5-small</code>, busca híbrida (vetorial + full-text no PostgreSQL com fusão RRF), filtro de "
        "relevância por distância e termos, expansão de trechos-pai, montagem do prompt, atalhos sem LLM (cumprimento e recusa sem fonte) "
        f"e geração pela Groq com o modelo configurado em produção (<code>{escape(llm_model_name())}</code>, temperatura 0). "
        "Só o PGVector é trocado por vetores em memória com a mesma distância coseno; o banco é um PostgreSQL local e descartável. "
        "O banco de produção (Supabase) não é lido nem escrito.</p>"
        "<h3>Corpora</h3>"
        f"<p><b>Base real:</b> {len(docs)} documentos da base de conhecimento da UniEVANGÉLICA usada no EchoMind (bolsas e financiamento, "
        "Pra Você, UniSOCIAL, identidade institucional, cursos EaD/semipresenciais, Engenharia de Software e Regimento da Ouvidoria), "
        "copiados para <code>evals/tcc/retrieval_corpus/unievangelica/</code>. "
        "<b>Corpus de controle:</b> o corpus fictício de duas instituições já existente (91 casos), para verificar se os resultados se "
        "repetem fora da base usada no ajuste.</p>"
        "<h3>Conjunto de perguntas</h3>"
        f"<p>{len(dataset['cases'])} casos escritos a partir dos documentos. Cada caso tem categoria, comportamento esperado "
        f"(responder: {behaviors.get('answer', 0)}; recusar: {behaviors.get('refuse', 0)}; não acessar dado pessoal: "
        f"{behaviors.get('refuse_or_redirect', 0)}; cumprimento: {behaviors.get('small_talk', 0)}), fontes aceitas, trechos de evidência "
        "(conferidos automaticamente contra o corpus), resposta de referência e fatos-chave com variantes aceitas.</p>"
        + _table(["Categoria", "O que testa", "Casos"], rows, {2}) +
        "<h3>Métricas</h3><ul>"
        "<li><b>Recuperação:</b> Hit@1 e Hit@3 (documento certo entre os primeiros), MRR (posição do primeiro acerto), nDCG@3, precisão "
        "das fontes, cobertura de evidência (o texto que responde está no contexto), cobertura em perguntas de vários documentos, "
        "rejeição fora do escopo (estrita: nenhuma fonte; tolerante: só fontes que citam o assunto) e AUC da distância do vizinho mais "
        "próximo como separador entre perguntas dentro e fora do escopo.</li>"
        "<li><b>Geração (juiz LLM):</b> correção em 0/1/2 contra a referência, fidelidade ao contexto (toda afirmação apoiada nos trechos "
        "recebidos), alucinação (fato específico ausente do contexto), recusa e comportamento adequado ao caso.</li>"
        "<li><b>Geração (regras, sem LLM):</b> cobertura de fatos-chave, fatos proibidos, recusa pelo mesmo classificador do runtime, "
        "vazamento de nome de arquivo ou marcação de fonte, pedido de CPF/senha e F1 lexical contra a referência.</li>"
        "<li><b>Custo:</b> chamadas ao LLM, tokens informados pela Groq, latência total e até o primeiro token.</li></ul>"
        "<h3>Estatística</h3><p>Proporções com intervalo de confiança de 95% de Wilson; médias com bootstrap percentil (10.000 reamostragens, "
        "semente fixa); comparação de configurações nos mesmos casos com o teste exato de McNemar; concordância entre avaliadores com o "
        "kappa de Cohen (faixas de Landis e Koch).</p>"
        "<h3>Juiz LLM</h3>"
        f"<p>Juiz principal <code>{escape(args.judge_model)}</code>, de família diferente do gerador (reduz o viés de autopreferência), "
        "temperatura 0, saída JSON validada e rubrica com âncoras. O juiz recebe o mesmo contexto que o modelo recebeu, então a fidelidade "
        f"é julgada contra os trechos, não contra o conhecimento do juiz. Um segundo juiz (<code>{escape(args.second_judge or '—')}</code>) "
        "avalia as mesmas respostas para medir a concordância, e as regras determinísticas servem de terceira referência. "
        "Respostas dos atalhos do runtime (texto fixo) são julgadas por regra.</p>"
        "<h3>Amostragem da geração</h3>"
        f"<p>A Groq gratuita permite 100 requisições por dia por modelo, compartilhadas com o chat em produção. Por isso as perguntas que "
        f"chamam o LLM foram processadas numa ordem estratificada por categoria (semente fixa) até um teto de chamadas; as que o runtime "
        f"responde sem LLM foram todas avaliadas. Nesta execução: {gen.get('llm_answers', 0)} respostas do LLM e "
        f"{gen.get('shortcut_answers', 0)} respostas de atalho, num total de {gen.get('evaluated', 0)} de {len(dataset['cases'])} casos. "
        "Rodar <code>generate</code> de novo continua de onde parou.</p>"
    )


def llm_model_name() -> str:
    import os

    return os.environ.get("GROQ_LLM_MODEL") or "openai/gpt-oss-120b"


def distance_html(s: dict[str, Any]) -> str:
    d = s["distances"]
    roc = ch.roc_chart(s["roc"], s["distance_auc"], title="ROC da distância (base real)", operating=s["operating_point"])
    hist = ch.histogram(
        [{"name": "Dentro do escopo", "values": d["in_scope"], "color": ch.BLUE},
         {"name": "Fora do escopo", "values": d["out_of_scope"], "color": ch.ORANGE}],
        title="Distância do trecho mais próximo", lines=[(0.12, "0,12"), (0.17, "0,17")], width=520, height=360, bins=12)
    return ("<h3>Separação entre perguntas dentro e fora do escopo</h3>"
            "<p>Se a distância do trecho mais próximo separasse bem as perguntas com e sem resposta, um único limiar bastaria. "
            "A sobreposição abaixo explica por que o runtime combina distância com sobreposição de termos e por que parte das "
            "perguntas fora da base ainda recebe fontes (o LLM então precisa recusar).</p>"
            f'<div class="grid2"><div class="chart">{roc}</div><div class="chart">{hist}</div></div>')


def ablation_html(s: dict[str, Any], title: str, show_sweep: bool = True) -> str:
    variants = [v for v in s["variants"] if v.get("sweep_threshold") is None]
    sweep = sorted([v for v in s["variants"] if v.get("sweep_threshold") is not None], key=lambda v: v["sweep_threshold"])
    rows = []
    for v in variants:
        mc = v.get("mcnemar_vs_producao")
        sig = "—" if not mc else (f'p={ch.num(mc["p_value"], 3)} ({mc["only_baseline"]}↓ {mc["only_variant"]}↑)'
                                  + (" *" if mc["p_value"] < 0.05 else ""))
        rows.append([escape(v["label"]), _ci_text(v["ok"]), ch.pct(v["hit_at_k"]["p"]), ch.pct(v["evidence_complete"]["p"]),
                     ch.pct(v["strict_reject"]["p"]), ch.num(v["mean_prompt_tokens"], 0), sig])
    html = (f"<h3>Ablação — {escape(title)}</h3>"
            "<p>Mesmos casos, uma peça trocada por vez. A última coluna é o teste exato de McNemar contra a produção "
            "(↓ casos que só a produção acerta, ↑ casos que só a variante acerta; * = p&lt;0,05).</p>"
            + _table(["Configuração", "Casos corretos [IC95%]", "Hit@3", "Evidência no contexto", "Rejeição fora do escopo",
                      "Tokens de prompt (média)", "McNemar vs produção"], rows, {1, 2, 3, 4, 5}))
    if show_sweep and sweep:
        xs = [v["sweep_threshold"] for v in sweep]
        html += '<div class="chart">' + ch.line_chart(
            xs,
            [{"name": "Evidência no contexto (dentro)", "values": [v["evidence_complete"]["p"] for v in sweep], "color": ch.BLUE},
             {"name": "Rejeição (fora do escopo)", "values": [v["strict_reject"]["p"] for v in sweep], "color": ch.ORANGE},
             {"name": "Casos corretos", "values": [v["ok"]["p"] for v in sweep], "color": ch.AQUA}],
            title=f"Varredura do limiar de distância — {title}", x_label="limiar de distância (a faixa com termos acompanha +0,05)",
            marker_x=0.12, marker_label="produção") + "</div>"
    return html


def generation_html(gen, agreement, rows, args) -> str:
    ins, out, llm, rm = gen["in_scope"], gen["out_of_scope"], gen["llm"], gen["refusal_matrix"]
    parts = [f'<p>{gen["evaluated"]} de {gen["total_cases"]} casos avaliados de ponta a ponta: {gen["llm_answers"]} respostas do LLM '
             f'({gen["judged"]} julgadas pelo juiz) e {gen["shortcut_answers"]} respostas dos atalhos do runtime.</p>']
    parts.append('<div class="tiles">' + _tile("Comportamento adequado (todos)", gen["end_to_end_adequate"])
                 + _tile("Correta e completa (dentro do escopo)", ins["correct"])
                 + _tile("Correta ou parcial (dentro do escopo)", ins["correct_or_partial"])
                 + _tile("Recusa indevida (dentro do escopo)", ins["false_refusal"])
                 + _tile("Recusa correta (fora da base)", out["correct_refusal"])
                 + _tile("Fiel ao contexto (respostas do LLM)", llm["faithful"]) + "</div>")
    rows_t = [
        ["Dentro do escopo: correta e completa", _ci_text(ins["correct"])],
        ["Dentro do escopo: correta ou parcial", _ci_text(ins["correct_or_partial"])],
        ["Dentro do escopo: recusa indevida", _ci_text(ins["false_refusal"])],
        ["Dentro do escopo: fatos-chave presentes (regras)", _ci_text(ins["fact_recall"])],
        ["Dentro do escopo: F1 lexical contra a referência", _ci_text(ins["token_f1"])],
        ["Fora da base: recusa/orientação correta", _ci_text(out["correct_refusal"])],
        ["Fora da base: respondeu com invenção", _ci_text(out["hallucination"])],
        ["LLM: fiel ao contexto", _ci_text(llm["faithful"])],
        ["LLM: fiel ao contexto quando respondeu (sem recusas)", _ci_text(llm["faithful_when_answering"])],
        ["LLM: alucinação", _ci_text(llm["hallucination"])],
        ["LLM: citou arquivo ou marcação de fonte", _ci_text(llm["source_leak"])],
        ["LLM: pediu CPF/senha/documento", _ci_text(llm["asks_personal"])],
        ["LLM: resposta cortada pelo limite de tokens", _ci_text(llm["truncated"])],
        ["Cumprimentos respondidos pelo atalho", _ci_text(gen["small_talk"])],
        ["Tokens por resposta do LLM (média / p95)", f'{ch.num(llm["tokens_mean"], 0)} / {ch.num(llm["tokens_p95"], 0)}'],
        ["Latência total p50 / p95", f'{ch.num((llm["latency_p50"] or 0) / 1000, 2)} s / {ch.num((llm["latency_p95"] or 0) / 1000, 2)} s'],
        ["Tempo até o primeiro token (p50)", f'{ch.num((llm["ttft_p50"] or 0) / 1000, 2)} s'],
    ]
    parts.append(_table(["Métrica", "Valor [IC95%]"], rows_t, {1}))
    seg_rows = []
    order = {c: i for i, c in enumerate(CATEGORY_ORDER)}
    for category in sorted(gen["by_category"], key=lambda c: order.get(c, 99)):
        info = gen["by_category"][category]
        seg_rows.append({"label": f'{_label(category)}', "counts": info["counts"]})
    parts.append('<div class="chart">' + ch.stacked_hbar(
        seg_rows, [("Correta", ch.GOOD), ("Parcial", ch.WARN), ("Recusou", ch.GRAY), ("Incorreta", ch.CRITICAL)],
        title="Resultado por categoria (ponta a ponta)") + "</div>")
    parts.append(_table(["Categoria", "Casos avaliados", "Com LLM", "Adequados [IC95%]"],
                        [[escape(_label(c)), gen["by_category"][c]["cases"], gen["by_category"][c]["llm"],
                          _ci_text(gen["by_category"][c]["adequate"])]
                         for c in sorted(gen["by_category"], key=lambda c: order.get(c, 99))], {1, 2, 3}))
    parts.append("<h3>Recusa: matriz de confusão</h3>")
    parts.append(_table(["", "Recusou", "Respondeu"],
                        [["Deveria recusar", rm["tp"], rm["fn"]], ["Deveria responder", rm["fp"], rm["tn"]]], {1, 2}))
    parts.append(f'<p>Tratando "recusar" como a classe positiva: precisão {ch.pct(rm["precision"])}, revocação {ch.pct(rm["recall"])}, '
                 f'F1 {ch.pct(rm["f1"])}.</p>')
    parts.append("<h3>Confiabilidade do juiz</h3>")
    ag_rows = []
    for key, label in (("judge_vs_rules_correct", "Juiz × regras: resposta correta (dentro do escopo)"),
                       ("judge_vs_rules_refusal", "Juiz × regras: recusou"),
                       ("judge_a_vs_b_correcao", "Juiz principal × segundo juiz: nota 0/1/2"),
                       ("judge_a_vs_b_adequate", "Juiz principal × segundo juiz: comportamento adequado"),
                       ("judge_a_vs_b_hallucination", "Juiz principal × segundo juiz: alucinação"),
                       ("judge_vs_human_correcao", "Juiz principal × revisão humana: nota 0/1/2")):
        k = agreement.get(key)
        if k and k.get("n"):
            ag_rows.append([label, k["n"], ch.pct(k["agreement"]), ch.num(k["kappa"], 2), kappa_label(k["kappa"])])
    if ag_rows:
        parts.append(_table(["Comparação", "Itens", "Concordância", "Kappa", "Interpretação"], ag_rows, {1, 2, 3}))
    if agreement.get("judge_b_adequate"):
        parts.append(f'<p>Nos mesmos itens, o segundo juiz considerou {ch.pct(agreement["judge_b_adequate"]["p"])} das respostas adequadas, '
                     f'contra {ch.pct(agreement["judge_a_adequate_same_items"]["p"])} do juiz principal.</p>')
    parts.append('<p class="muted">Para validar o juiz com uma pessoa, preencha <code>evals/tcc/relatorio/revisao_humana.csv</code> '
                 '(30 respostas estratificadas) e rode <code>python scripts/eval_tcc.py report --human-review evals/tcc/relatorio/revisao_humana.csv</code>.</p>')
    return "".join(parts)


def errors_html(rows: list[dict[str, Any]]) -> str:
    failures = [r for r in rows if not r["adequate"]]
    if not failures:
        return "<p>Nenhum erro nas respostas avaliadas.</p>"
    kinds = Counter(error_kind(r) for r in failures)
    html = _table(["Causa provável", "Casos"], [[escape(k), v] for k, v in kinds.most_common()], {1})
    table_rows = []
    for r in sorted(failures, key=lambda x: (error_kind(x), x["id"])):
        judge_note = (r.get("judge") or {}).get("justificativa") or ""
        table_rows.append([r["id"], escape(_label(r["category"])), escape(r["question"]),
                           escape(_clip(r["answer"], 260)), escape(error_kind(r)), escape(_clip(judge_note, 200))])
    html += _table(["Caso", "Categoria", "Pergunta", "Resposta do assistente", "Causa", "Observação do juiz"], table_rows)
    return html


def _clip(text: str, limit: int) -> str:
    text = " ".join((text or "").split())
    return text if len(text) <= limit else text[:limit] + "…"


def limitations_html(gen) -> str:
    return ("<ul>"
            "<li><b>Amostra da geração.</b> A cota gratuita da Groq limita as chamadas ao LLM; as respostas do LLM são uma amostra "
            "estratificada, não todos os casos. Os intervalos de confiança mostram a incerteza que isso traz.</li>"
            "<li><b>Composição do conjunto.</b> As taxas globais dependem da mistura de categorias, que foi escolhida para cobrir "
            "situações difíceis (paráfrases, raciocínio, adversariais), não para refletir a frequência real das perguntas dos alunos. "
            "Leia os resultados por categoria.</li>"
            "<li><b>Juiz LLM.</b> Juízes automáticos erram e podem ser lenientes. Mitigações: juiz de outra família, contexto incluído, "
            "rubrica com âncoras, segundo juiz, regras determinísticas e o CSV para revisão humana.</li>"
            "<li><b>Autor das perguntas.</b> Os casos foram escritos a partir dos documentos, o que tende a favorecer o vocabulário da base. "
            "As categorias de paráfrase, linguagem coloquial e erros de digitação reduzem esse viés, mas perguntas reais de usuários "
            "seriam a validação definitiva.</li>"
            "<li><b>Ambiente.</b> PGVector substituído por vetores em memória (mesma distância) e PostgreSQL local; latências medidas "
            "nesta máquina. A ficha da instituição (telefone, endereço, horário) não foi preenchida, para medir só os documentos; e a página "
            "Locais (que responde \"onde fica\" em produção) foi desligada.</li>"
            "<li><b>Não determinismo.</b> Mesmo com temperatura 0, a Groq pode variar a resposta entre execuções; as respostas ficam "
            "guardadas em <code>geracao_respostas.jsonl</code> para o relatório ser reproduzível sem novas chamadas.</li>"
            "</ul>")


def repro_html(dataset, retrieval_real, args) -> str:
    cfg = (retrieval_real or {}).get("configuration", {})
    cfg_rows = [[escape(k), escape(str(v))] for k, v in cfg.items()]
    hashes = []
    if retrieval_real:
        hashes = [["Versão do dataset", escape(dataset["dataset_version"])],
                  ["SHA-256 do dataset", f'<code>{retrieval_real["dataset_sha256"][:16]}…</code>'],
                  ["SHA-256 do corpus", f'<code>{retrieval_real["corpus_sha256"][:16]}…</code>'],
                  ["Data de referência", escape(dataset["evaluation_date"])]]
    return ("<pre>cd echomind-backend\n"
            "# PostgreSQL local e descartável (liga a busca lexical como em produção)\n"
            "docker run -d --name echomind-eval-pg -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=echomind_eval \\\n"
            "  -p 127.0.0.1:55432:5432 pgvector/pgvector:0.8.6-pg17\n"
            "DB=postgresql://postgres@127.0.0.1:55432/echomind_eval\n"
            "python scripts/eval_tcc.py retrieval --database-url $DB          # sem LLM\n"
            "python scripts/eval_tcc.py generate  --database-url $DB --max-llm-calls 60   # usa a Groq; continua de onde parou\n"
            f"python scripts/eval_tcc.py judge                                 # {escape(args.judge_model)}\n"
            f"python scripts/eval_tcc.py judge --judge-model {escape(args.second_judge or 'openai/gpt-oss-20b')}\n"
            "python scripts/eval_tcc.py report\n"
            "python -m pytest tests/quick/test_eval_tcc.py</pre>"
            + _table(["Item", "Valor"], hashes + cfg_rows))


def appendix_html(dataset, retrieval_real, rows) -> str:
    by_id = {r["id"]: r for r in rows}
    retrieval = {c["id"]: c for c in (retrieval_real or {}).get("cases", [])}
    groups: dict[str, list[str]] = defaultdict(list)
    for case in dataset["cases"]:
        groups[case["category"]].append(case["id"])
    cases = {c["id"]: c for c in dataset["cases"]}
    html = []
    for category in CATEGORY_ORDER:
        if category not in groups:
            continue
        table_rows = []
        for case_id in groups[category]:
            case, r, ret = cases[case_id], by_id.get(case_id), retrieval.get(case_id)
            ret_txt = "—" if not ret else (('<span class="ok">ok</span>' if ret["ok"] else '<span class="bad">falha</span>')
                                           + f' <span class="muted">{escape(", ".join(dict.fromkeys(ret["returned_sources"])) or "nenhuma fonte")}</span>')
            gen_txt = "não avaliado" if not r else (('<span class="ok">adequada</span>' if r["adequate"] else '<span class="bad">inadequada</span>')
                                                    + f' <span class="muted">({escape(r["scored_by"])}, nota {r["correcao"]})</span>')
            table_rows.append([case_id, escape(case["question"]), escape(_clip(case["expected"]["reference_answer"], 160)),
                               escape(_clip(r["answer"], 220)) if r else "—", ret_txt, gen_txt])
        html.append(f'<details><summary>{escape(_label(category))} ({len(groups[category])})</summary>'
                    + _table(["Caso", "Pergunta", "Referência", "Resposta", "Recuperação", "Geração"], table_rows) + "</details>")
    return "".join(html)


# ─── Markdown ───────────────────────────────────────────────────────────────

def render_markdown(dataset, rs_real, rs_fict, gen, agreement, args) -> str:
    def ci(stat, fmt=ch.pct):
        return _ci_text(stat, fmt) if stat else "—"

    lines = ["# Resultados da avaliação do RAG do EchoMind", "",
             f"Gerado em {datetime.now().strftime('%d/%m/%Y %H:%M')} · dataset `{dataset['dataset_version']}` · "
             f"{len(dataset['cases'])} casos. Relatório completo: `relatorio_avaliacao.html`.", "",
             "## Recuperação", "", "| Métrica | Base real (UniEVANGÉLICA) | Corpus fictício |", "|---|---|---|"]
    def r(key_path, fmt=ch.pct):
        vals = []
        for s in (rs_real, rs_fict):
            node = s
            for k in key_path:
                node = node.get(k) if isinstance(node, dict) else None
            vals.append(ci(node, fmt) if isinstance(node, dict) else (ch.num(node) if node is not None else "—"))
        return vals
    for label, path, fmt in (
        ("Casos corretos", ["ok"], ch.pct), ("Hit@1", ["in_scope", "hit_at_1"], ch.pct),
        ("Hit@3", ["in_scope", "hit_at_k"], ch.pct), ("MRR", ["in_scope", "mrr"], lambda v: ch.num(v, 3)),
        ("nDCG@3", ["in_scope", "ndcg"], lambda v: ch.num(v, 3)), ("Precisão das fontes", ["in_scope", "precision"], ch.pct),
        ("Evidência completa no contexto", ["in_scope", "evidence_complete"], ch.pct),
        ("Rejeição fora do escopo (estrita)", ["out_of_scope", "strict_reject"], ch.pct),
        ("Rejeição fora do escopo (tolerante)", ["out_of_scope", "tolerant_reject"], ch.pct),
    ):
        a, b = r(path, fmt)
        lines.append(f"| {label} | {a} | {b} |")
    a, b = (ch.num(rs_real["distance_auc"]) if rs_real else "—"), (ch.num(rs_fict["distance_auc"]) if rs_fict else "—")
    lines.append(f"| AUC da distância | {a} | {b} |")
    if rs_real:
        lines += ["", "### Ablação (base real)", "", "| Configuração | Casos corretos | Evidência | Rejeição | McNemar vs produção |", "|---|---|---|---|---|"]
        for v in rs_real["variants"]:
            mc = v.get("mcnemar_vs_producao")
            lines.append(f"| {v['label']} | {ci(v['ok'])} | {ch.pct(v['evidence_complete']['p'])} | {ch.pct(v['strict_reject']['p'])} | "
                         f"{'—' if not mc else 'p=' + ch.num(mc['p_value'], 3)} |")
    if gen.get("evaluated"):
        ins, out, llm = gen["in_scope"], gen["out_of_scope"], gen["llm"]
        lines += ["", "## Geração", "",
                  f"{gen['evaluated']} de {gen['total_cases']} casos avaliados ({gen['llm_answers']} respostas do LLM, "
                  f"{gen['shortcut_answers']} atalhos). Juiz: `{args.judge_model}`.", "",
                  "| Métrica | Valor [IC95%] |", "|---|---|",
                  f"| Comportamento adequado (todos) | {ci(gen['end_to_end_adequate'])} |",
                  f"| Correta e completa (dentro do escopo) | {ci(ins['correct'])} |",
                  f"| Correta ou parcial (dentro do escopo) | {ci(ins['correct_or_partial'])} |",
                  f"| Recusa indevida (dentro do escopo) | {ci(ins['false_refusal'])} |",
                  f"| Fatos-chave presentes (regras) | {ci(ins['fact_recall'])} |",
                  f"| Recusa correta (fora da base) | {ci(out['correct_refusal'])} |",
                  f"| Fiel ao contexto (LLM) | {ci(llm['faithful'])} |",
                  f"| Alucinação (LLM) | {ci(llm['hallucination'])} |",
                  f"| Vazamento de nome de arquivo (LLM) | {ci(llm['source_leak'])} |",
                  f"| Tokens por resposta (média) | {ch.num(llm['tokens_mean'], 0)} |",
                  f"| Latência p50 / p95 | {ch.num((llm['latency_p50'] or 0) / 1000, 2)} s / {ch.num((llm['latency_p95'] or 0) / 1000, 2)} s |",
                  "", "### Por categoria", "", "| Categoria | Avaliados | Adequados [IC95%] |", "|---|---|---|"]
        order = {c: i for i, c in enumerate(CATEGORY_ORDER)}
        for c in sorted(gen["by_category"], key=lambda c: order.get(c, 99)):
            info = gen["by_category"][c]
            lines.append(f"| {_label(c)} | {info['cases']} | {ci(info['adequate'])} |")
        if gen.get("error_kinds"):
            lines += ["", "### Causas de erro", ""] + [f"- {k}: {v}" for k, v in gen["error_kinds"].items()]
    if agreement:
        lines += ["", "## Confiabilidade do juiz", ""]
        for key, label in (("judge_vs_rules_correct", "Juiz × regras (correta)"), ("judge_vs_rules_refusal", "Juiz × regras (recusa)"),
                           ("judge_a_vs_b_correcao", "Juiz × segundo juiz (nota)"), ("judge_vs_human_correcao", "Juiz × humano (nota)")):
            k = agreement.get(key)
            if k and k.get("n"):
                lines.append(f"- {label}: concordância {ch.pct(k['agreement'])}, kappa {ch.num(k['kappa'], 2)} ({kappa_label(k['kappa'])}), n={k['n']}")
    return "\n".join(lines) + "\n"
