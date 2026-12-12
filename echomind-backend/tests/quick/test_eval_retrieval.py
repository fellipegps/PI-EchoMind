"""Partes puras do eval de recuperação (sem modelo, banco ou rede)."""

import importlib.util
import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("eval_retrieval", ROOT / "scripts" / "eval_retrieval.py")
eval_retrieval = importlib.util.module_from_spec(SPEC)
sys.modules["eval_retrieval"] = eval_retrieval
SPEC.loader.exec_module(eval_retrieval)


@pytest.mark.parametrize("url", [
    "postgresql://postgres@db.abcdefgh.supabase.co:5432/postgres",
    "postgresql://user:pw@10.0.0.5/echomind",
    "sqlite:///x.db",
])
def test_eval_refuses_non_local_databases(url):
    with pytest.raises(SystemExit):
        eval_retrieval._ensure_safe_database_url(url)


def test_eval_accepts_local_database_and_disables_ssl():
    url = eval_retrieval._ensure_safe_database_url("postgresql://postgres@localhost:5432/echomind_eval")
    assert url.endswith("sslmode=disable")


def test_normalize_ignores_accents_and_case():
    assert eval_retrieval.normalize("Matrícula até 3 (três) dias") == eval_retrieval.normalize("matricula ate 3 tres DIAS")


def test_dataset_is_consistent():
    dataset = json.loads((ROOT / "evals" / "retrieval_eval_dataset.json").read_text(encoding="utf-8"))
    tenants = set(dataset["tenants"])
    sources = {item["id"]: item["tenant_id"] for item in dataset["documents"] + dataset["faqs"]}
    texts = {}
    for document in dataset["documents"]:
        assert document["tenant_id"] in tenants
        texts[document["id"]] = (ROOT / "evals" / "retrieval_corpus" / document["file"]).read_text(encoding="utf-8")
    for faq in dataset["faqs"]:
        texts[faq["id"]] = faq["question"] + " " + faq["answer"]
    ids = [case["id"] for case in dataset["cases"]]
    assert len(ids) == len(set(ids)) and len(ids) >= 80
    categories = {case["category"] for case in dataset["cases"]}
    assert {"out_of_scope", "near_miss", "followup_anaphoric", "followup_topic_switch", "no_accent"} <= categories
    for case in dataset["cases"]:
        expected = case["expected"]
        assert expected["in_scope"] == bool(expected["sources"]), case["id"]
        for source in expected["sources"]:
            assert sources[source] == case["tenant_id"], case["id"]
        for evidence in expected["evidence"]:
            normalized = eval_retrieval.normalize(evidence)
            assert any(normalized in eval_retrieval.normalize(texts[s]) for s in expected["sources"]), case["id"]


def test_summary_separates_in_scope_and_out_of_scope():
    base = {"category": "direct", "uncertain_prefix": False, "llm_call": True, "latency_ms": 1.0, "prompt_tokens": 100,
            "document_context_tokens": 40, "system_tokens": 90}
    results = [
        {**base, "in_scope": True, "ok": True, "hit": True, "reciprocal_rank": 1.0, "precision": 0.5,
         "evidence_recall": 1.0, "returned_sources": ["a"]},
        {**base, "category": "out_of_scope", "in_scope": False, "ok": False, "returned_nothing": False,
         "forbidden_returned": False, "returned_sources": ["a", "b"]},
    ]
    summary = eval_retrieval.summarize(results)
    assert summary["in_scope"]["hit_at_k"] == 1.0
    assert summary["out_of_scope"]["correct_empty_rate"] == 0.0
    assert summary["out_of_scope"]["mean_returned_docs"] == 2.0
    assert summary["by_category"]["out_of_scope"]["ok_rate"] == 0.0
