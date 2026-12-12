"""Resposta cortada pelo limite de tokens: aviso amigável e configuração do LLM."""

from __future__ import annotations

import pytest
from langchain_core.documents import Document
from langchain_core.messages import AIMessageChunk


@pytest.fixture()
def rag_engine_module(quick_test_context):
    from app import rag_engine

    return rag_engine


class _FakeStreamingLLM:
    """Imita o streaming da Groq: o último pedaço traz o finish_reason."""

    def __init__(self, pieces: list[str], finish_reason: str):
        self.pieces = pieces
        self.finish_reason = finish_reason

    async def astream(self, _messages):
        for piece in self.pieces:
            yield AIMessageChunk(content=piece)
        yield AIMessageChunk(
            content="", response_metadata={"finish_reason": self.finish_reason},
        )


def _engine(rag_engine_module, llm):
    engine = object.__new__(rag_engine_module.RAGEngine)
    engine.tenant_id = "tenant-a"
    engine._llm = llm
    engine._config = {
        "company_name": "Instituição Teste",
        "website": "https://teste.local",
        "tone": "profissional e cordial",
        "description": None,
        "phone": None,
        "address": None,
        "business_hours": None,
    }
    engine.last_had_docs = True
    return engine


@pytest.fixture()
def captured_events(monkeypatch, rag_engine_module):
    async def retrieve_docs(_question: str, _tenant_id: str, *, today):
        return [Document(page_content="Fonte de teste.", metadata={"source_type": "faq", "source_id": "f"})], 0.1

    events: list[dict] = []
    monkeypatch.setattr(rag_engine_module, "_retrieve_docs", retrieve_docs)
    monkeypatch.setattr(rag_engine_module, "emit_event", lambda **payload: events.append(payload))
    return events


async def _answer(engine) -> str:
    return "".join([token async for token in engine.astream_chat("Como faço a matrícula?")])


@pytest.mark.asyncio
async def test_truncated_answer_gets_friendly_closing(rag_engine_module, captured_events) -> None:
    llm = _FakeStreamingLLM(["A matrícula é feita na secretaria", " e exige"], "length")
    engine = _engine(rag_engine_module, llm)

    answer = await _answer(engine)

    assert answer.startswith("A matrícula é feita na secretaria e exige…")
    assert answer.endswith(
        "(A resposta ficou longa e foi interrompida. "
        "Para mais detalhes, consulte https://teste.local.)"
    )
    assert engine.last_had_docs is True
    truncated = [e for e in captured_events if e.get("stage") == "truncated"]
    assert len(truncated) == 1
    assert truncated[0]["event"] == "rag.answer-classification"
    assert truncated[0]["status"] == "success"


@pytest.mark.asyncio
async def test_truncation_after_full_sentence_skips_ellipsis(
    rag_engine_module, captured_events,
) -> None:
    engine = _engine(rag_engine_module, _FakeStreamingLLM(["Procure a secretaria."], "length"))

    answer = await _answer(engine)

    assert answer.startswith("Procure a secretaria.\n\n(A resposta ficou longa")
    assert "…" not in answer


@pytest.mark.asyncio
async def test_limit_reached_before_any_text_returns_fallback_and_counts_unanswered(
    rag_engine_module, captured_events,
) -> None:
    # No gpt-oss o raciocínio pode consumir todo o limite sem texto visível.
    engine = _engine(rag_engine_module, _FakeStreamingLLM([], "length"))

    answer = await _answer(engine)

    assert answer == (
        "Não consegui concluir a resposta desta vez. "
        "Tente reformular a pergunta ou consulte https://teste.local."
    )
    assert engine.last_had_docs is False


@pytest.mark.asyncio
async def test_complete_answer_is_unchanged(rag_engine_module, captured_events) -> None:
    engine = _engine(rag_engine_module, _FakeStreamingLLM(["Procure", " a secretaria."], "stop"))

    assert await _answer(engine) == "Procure a secretaria."
    assert engine.last_had_docs is True
    assert not [e for e in captured_events if e.get("stage") == "truncated"]


@pytest.mark.asyncio
async def test_missing_information_detection_ignores_truncation_notice(
    rag_engine_module, captured_events,
) -> None:
    engine = _engine(
        rag_engine_module,
        _FakeStreamingLLM(["Não tenho essa informação. Consulte"], "length"),
    )

    await _answer(engine)

    assert engine.last_had_docs is False


def test_chunk_finish_reason_reads_response_metadata(rag_engine_module) -> None:
    read = rag_engine_module._chunk_finish_reason
    assert read(AIMessageChunk(content="", response_metadata={"finish_reason": "length"})) == "length"
    assert read(AIMessageChunk(content="oi")) is None
    assert read(object()) is None


def test_llm_uses_configurable_limit_and_low_reasoning_for_gpt_oss(
    monkeypatch, rag_engine_module,
) -> None:
    monkeypatch.setattr(rag_engine_module, "GROQ_API_KEY", "gsk_test")
    monkeypatch.setattr(rag_engine_module, "GROQ_LLM_MODEL", "openai/gpt-oss-120b")
    rag_engine_module._get_llm.cache_clear()
    try:
        llm = rag_engine_module._get_llm()
        assert llm.max_tokens == rag_engine_module.GROQ_MAX_TOKENS == 1024
        assert llm.model_kwargs == {"reasoning_effort": "low"}
    finally:
        rag_engine_module._get_llm.cache_clear()


def test_reasoning_effort_is_not_sent_to_other_models(monkeypatch, rag_engine_module) -> None:
    monkeypatch.setattr(rag_engine_module, "GROQ_API_KEY", "gsk_test")
    monkeypatch.setattr(rag_engine_module, "GROQ_LLM_MODEL", "llama-3.3-70b-versatile")
    rag_engine_module._get_llm.cache_clear()
    try:
        assert rag_engine_module._get_llm().model_kwargs == {}
    finally:
        rag_engine_module._get_llm.cache_clear()
