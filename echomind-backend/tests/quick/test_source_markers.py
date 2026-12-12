"""O chat não deve exibir marcações de fonte como 【arquivo.txt】."""

from __future__ import annotations

import pytest
from langchain_core.documents import Document
from langchain_core.messages import AIMessageChunk


@pytest.fixture()
def rag_engine_module(quick_test_context):
    from app import rag_engine

    return rag_engine


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("Bolsa de 100% 【UniEVANGELICA-Bolsa-OVG-ProBem-EchoMind.txt】.", "Bolsa de 100%."),
        ("Inscrições abertas【3†L1-L5】 até sexta.", "Inscrições abertas até sexta."),
        ("Texto 【a.txt】 continua.", "Texto continua."),
        ("Linha 1 【a.txt】\n\nLinha 2", "Linha 1\n\nLinha 2"),
        ("Sem marcações, nada muda.", "Sem marcações, nada muda."),
        ("Fim cortado 【arquivo-sem-fech", "Fim cortado "),
    ],
)
def test_strip_source_markers(rag_engine_module, raw: str, expected: str) -> None:
    assert rag_engine_module.strip_source_markers(raw) == expected


def test_filter_handles_marker_split_across_stream_pieces(rag_engine_module) -> None:
    source_filter = rag_engine_module._SourceMarkerFilter()
    pieces = ["O edital sai em junho ", "【UniEVANG", "ELICA-Bolsa.t", "xt】", ". Boa sorte!"]
    out = "".join(source_filter.feed(piece) for piece in pieces) + source_filter.flush()
    assert out == "O edital sai em junho. Boa sorte!"


def test_very_long_bracket_text_is_kept(rag_engine_module) -> None:
    text = "【" + "x" * 300 + "】"
    assert rag_engine_module.strip_source_markers(text) == text


def test_prompt_no_longer_asks_to_cite_sources(rag_engine_module) -> None:
    prompt = rag_engine_module.SYSTEM_PROMPT
    assert "indique-a de forma natural" not in prompt
    assert "Não cite as fontes na resposta" in prompt


class _FakeLLM:
    def __init__(self, pieces: list[str]):
        self.pieces = pieces

    async def astream(self, _messages):
        for piece in self.pieces:
            yield AIMessageChunk(content=piece)
        yield AIMessageChunk(content="", response_metadata={"finish_reason": "stop"})


@pytest.mark.asyncio
async def test_chat_answer_has_no_source_markers(monkeypatch, rag_engine_module) -> None:
    async def retrieve_docs(_question: str, _tenant_id: str, *, today):
        return [Document(page_content="Fonte de teste.", metadata={"source_type": "faq", "source_id": "f"})], 0.1

    monkeypatch.setattr(rag_engine_module, "_retrieve_docs", retrieve_docs)
    engine = object.__new__(rag_engine_module.RAGEngine)
    engine.tenant_id = "tenant-a"
    engine._llm = _FakeLLM(["A bolsa cobre 100% ", "【UniEVANGELICA-Bolsa", "-OVG-ProBem-EchoMind.txt】", "."])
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

    answer = "".join([token async for token in engine.astream_chat("Como funciona a bolsa?")])

    assert answer == "A bolsa cobre 100%."
    assert engine.last_had_docs is True
