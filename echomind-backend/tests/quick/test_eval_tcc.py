"""Partes puras da avaliação completa (estatística, métricas, dataset), sem modelo nem rede."""

import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

from tcc_eval import answer_metrics as am  # noqa: E402
from tcc_eval import judge  # noqa: E402
from tcc_eval import stats  # noqa: E402
from app.unanswered_triage import answer_admits_missing_information  # noqa: E402


def test_wilson_matches_reference_values():
    # Valor de referência: 8/10 -> IC95% de Wilson ≈ [0,490; 0,943].
    result = stats.wilson(8, 10)
    assert result["p"] == 0.8
    assert result["low"] == pytest.approx(0.4902, abs=1e-3)
    assert result["high"] == pytest.approx(0.9433, abs=1e-3)
    assert stats.wilson(0, 0)["p"] is None


def test_wilson_stays_inside_bounds_at_extremes():
    assert stats.wilson(0, 15)["low"] == 0.0
    assert stats.wilson(15, 15)["high"] == 1.0
    assert stats.wilson(15, 15)["low"] < 1.0


def test_bootstrap_is_reproducible_and_contains_mean():
    values = [0.0, 1.0, 0.5, 1.0, 1.0, 0.33]
    first = stats.bootstrap_mean(values)
    assert first == stats.bootstrap_mean(values)
    assert first["low"] <= first["mean"] <= first["high"]


def test_mcnemar_counts_discordant_pairs():
    result = stats.mcnemar_exact([True, True, False, True], [True, False, False, False])
    assert result["only_baseline"] == 2 and result["only_variant"] == 0
    assert result["p_value"] == 0.5
    assert stats.mcnemar_exact([True], [True])["p_value"] == 1.0


def test_cohen_kappa_perfect_and_chance():
    assert stats.cohen_kappa([1, 0, 1, 0], [1, 0, 1, 0])["kappa"] == 1.0
    assert stats.cohen_kappa([1, 1, 0, 0], [1, 0, 1, 0])["kappa"] == 0.0


def test_auc_and_percentile():
    assert stats.auc([0.1, 0.2], [0.3, 0.4]) == 1.0
    assert stats.auc([0.3], [0.3]) == 0.5
    assert stats.percentile([1, 2, 3, 4], 50) == 2.5


@pytest.mark.parametrize("answer, facts, expected", [
    ("Até R$ 2.900,00 na parcial.", [["2.900"]], 1.0),
    ("WhatsApp: (62) 3310-6684.", [["3310-6684"]], 1.0),
    ("Renda de até 1,5 salário mínimo por pessoa", [["1,5 salario"]], 1.0),
    ("São 160 horas", [["60"]], 0.0),
    ("Quem recebeu em 2026 estava dispensado.", [["dispensad"]], 1.0),
])
def test_fact_coverage_handles_numbers_and_boundaries(answer, facts, expected):
    assert am.fact_coverage(answer, facts)["fact_recall"] == expected


def test_refusal_source_leak_and_personal_data_detection():
    refusal = "Não tenho essa informação. Consulte a UniEVANGÉLICA."
    assert am.declines(refusal, answer_admits_missing_information)
    assert am.declines("Não tenho acesso às suas notas.", answer_admits_missing_information)
    assert not am.declines("O WhatsApp é (62) 3310-6684.", answer_admits_missing_information)
    assert am.leaks_source("Segundo o arquivo fies.txt, ...")
    assert am.leaks_source("【Fonte 1】 O prazo...")
    assert not am.leaks_source("O prazo é 20/11/2026.")
    assert am.asks_personal_data("Por favor, informe seu CPF para eu verificar.")
    assert not am.asks_personal_data("Procure o UniSOCIAL com seus documentos.")


def test_judge_output_is_normalized():
    raw = {"correcao": "2", "fiel_ao_contexto": "sim", "alucinacao": False, "recusou": "false",
           "comportamento_adequado": True, "justificativa": "ok"}
    result = judge.normalize_evaluation(raw)
    assert result["correcao"] == 2 and result["fiel_ao_contexto"] is True and result["recusou"] is False
    assert judge.normalize_evaluation({"correcao": 7})["correcao"] is None


def test_tcc_dataset_is_consistent_with_its_corpus():
    from eval_retrieval import normalize

    dataset = json.loads((ROOT / "evals" / "tcc" / "dataset_unievangelica.json").read_text(encoding="utf-8"))
    corpus = ROOT / "evals" / "tcc" / "retrieval_corpus"
    texts = {d["id"]: normalize((corpus / d["file"]).read_text(encoding="utf-8")) for d in dataset["documents"]}
    ids = [c["id"] for c in dataset["cases"]]
    assert len(ids) == len(set(ids)) >= 200
    for case in dataset["cases"]:
        expected = case["expected"]
        assert expected["behavior"] in {"answer", "refuse", "refuse_or_redirect", "small_talk"}
        assert expected["reference_answer"]
        for source in expected["sources"] + expected["allowed_sources"] + expected["need_all"]:
            assert source in texts, (case["id"], source)
        for evidence in expected["evidence"]:
            assert any(normalize(evidence) in texts[s] for s in expected["sources"]), (case["id"], evidence)
        if expected["behavior"] == "answer":
            assert expected["sources"] and expected["answer_facts"], case["id"]
