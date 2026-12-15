"""Perguntas sobre blocos, prédios e lugares levam o visitante à página Locais."""

from __future__ import annotations

import pytest

from tests.quick.test_llm_budget import _LLM, _ask, _docs, _engine, _retrieving, rag  # noqa: F401


@pytest.mark.parametrize("question", [
    "Onde fica o bloco B?",
    "Quais prédios tem na faculdade?",
    "Como chego na biblioteca?",
    "Onde é a sala 204?",
    "Qual a localização do laboratório de química?",
    "Tem um mapa do campus?",
    "Onde fica a praça de alimentação?",
    "Onde está o Centro de Línguas?",
    "Como chego no bicicletário?",
])
def test_detects_questions_about_places(rag, question):  # noqa: F811
    assert rag.is_campus_place_question(question)


@pytest.mark.parametrize("question", [
    "Como funciona a matrícula?",
    "Qual o horário do bloco A?",
    "A biblioteca empresta livros?",
    "Onde vejo o edital?",
    "Onde consulto o mapa de notas?",
    "Onde fica o edital do vestibular?",
    "Onde é feita a matrícula?",
    "A biblioteca fica aberta até que horas?",
])
def test_ignores_other_questions(rag, question):  # noqa: F811
    assert not rag.is_campus_place_question(question)


async def test_place_question_points_to_places_page_without_llm(rag, monkeypatch):  # noqa: F811
    async def fail(*_args, **_kwargs):
        raise AssertionError("não deveria buscar")

    monkeypatch.setattr(rag, "_retrieve_docs", fail)
    llm = _LLM()
    engine = _engine(rag, llm)
    engine._config = {**engine._config, "has_campus_map": True}
    answer = await _ask(engine, "Onde fica o bloco C?")
    assert "**Locais**" in answer and "maquete 3D" in answer and "Faculdade Teste" in answer
    assert engine.last_suggested_places and engine.last_had_docs and llm.calls == []


async def test_without_campus_map_place_question_goes_to_rag(rag, monkeypatch):  # noqa: F811
    _retrieving(monkeypatch, rag, _docs("O bloco C fica ao lado da cantina."))
    llm = _LLM("Fica ao lado da cantina.")
    engine = _engine(rag, llm)
    assert await _ask(engine, "Onde fica o bloco C?") == "Fica ao lado da cantina."
    assert not engine.last_suggested_places and len(llm.calls) == 1

