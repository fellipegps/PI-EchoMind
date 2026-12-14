"""Consumo de tokens da Groq: orçamento diário, modo econômico e atalhos sem LLM."""

from __future__ import annotations

from types import SimpleNamespace

import pytest
from langchain_core.documents import Document
from langchain_core.messages import AIMessageChunk, HumanMessage

from app.llm_budget import DailyTokenBudget, estimate_tokens, is_rate_limit_error, retry_after_seconds


class _Clock:
    def __init__(self, now: float = 1_796_947_200.0):  # 2026-12-10 00:00 UTC
        self.now = now

    def __call__(self) -> float:
        return self.now


def test_budget_goes_from_normal_to_economy_to_blocked():
    budget = DailyTokenBudget(1000, 0.8, clock=_Clock())
    assert budget.check(100).allowed and not budget.check(100).economy
    budget.record(800)
    decision = budget.check(100)
    assert decision.allowed and decision.economy
    budget.record(150)
    decision = budget.check(100)
    assert not decision.allowed and decision.reason == "daily-budget"


def test_budget_resets_at_utc_midnight():
    clock = _Clock()
    budget = DailyTokenBudget(1000, 0.8, clock=clock)
    budget.record(990)
    assert not budget.check(100).allowed
    clock.now += 24 * 60 * 60
    assert budget.check(100).allowed
    assert budget.snapshot()["used_tokens"] == 0


def test_rate_limit_blocks_calls_until_retry_after():
    clock = _Clock()
    budget = DailyTokenBudget(0, 0.8, clock=clock)  # 0 = sem orçamento, só o 429
    budget.block_for(30)
    assert budget.check(10).reason == "rate-limited"
    clock.now += 31
    assert budget.check(10).allowed


def test_rate_limit_helpers_read_status_and_retry_after():
    error = SimpleNamespace(status_code=429, response=SimpleNamespace(headers={"retry-after": "12"}))
    assert is_rate_limit_error(error)
    assert retry_after_seconds(error) == 12.0
    assert not is_rate_limit_error(ValueError("x"))
    assert estimate_tokens("a" * 35) == 10


# ─── RAGEngine ───────────────────────────────────────────────────────────────

@pytest.fixture()
def rag(quick_test_context, monkeypatch):
    from app import rag_engine

    monkeypatch.setattr(rag_engine, "daily_budget", DailyTokenBudget(100_000, 0.8, clock=_Clock()))
    return rag_engine


class _LLM:
    def __init__(self, answer="Resposta.", error: Exception | None = None, total_tokens=321):
        self.answer, self.error, self.total_tokens = answer, error, total_tokens
        self.calls: list[list] = []
        self.bound: dict = {}

    def bind(self, **kwargs):
        self.bound = kwargs
        return self

    async def astream(self, messages):
        self.calls.append(messages)
        if self.error:
            raise self.error
        yield AIMessageChunk(content=self.answer)
        yield AIMessageChunk(
            content="", response_metadata={"finish_reason": "stop"},
            usage_metadata={"input_tokens": 300, "output_tokens": 21, "total_tokens": self.total_tokens},
        )


def _engine(rag, llm):
    engine = object.__new__(rag.RAGEngine)
    engine.tenant_id = "tenant-a"
    engine._llm = llm
    engine._config = {
        "company_name": "Faculdade Teste", "website": "https://teste.local", "tone": "cordial",
        "description": None, "phone": "(62) 3333-0000", "address": None, "business_hours": None,
    }
    engine.last_had_docs = True
    return engine


def _docs(*contents):
    return [Document(page_content=c, metadata={"source_type": "faq", "source_id": f"f{i}"})
            for i, c in enumerate(contents)]


def _retrieving(monkeypatch, rag, docs):
    async def retrieve(_question, _tenant, *, today=None):
        return list(docs), (0.1 if docs else None)

    monkeypatch.setattr(rag, "_retrieve_docs", retrieve)


async def _ask(engine, question, history=()):
    return "".join([token async for token in engine.astream_chat(question, history=list(history))])


async def test_greeting_is_answered_without_retrieval_or_llm(rag, monkeypatch):
    async def fail(*_args, **_kwargs):
        raise AssertionError("não deveria buscar")

    monkeypatch.setattr(rag, "_retrieve_docs", fail)
    llm = _LLM()
    engine = _engine(rag, llm)
    assert (await _ask(engine, "Oi, tudo bem?")).startswith("Olá! Sou o assistente de Faculdade Teste")
    assert engine.last_had_docs and engine.last_was_small_talk and llm.calls == []


@pytest.mark.parametrize("greeting", ["Bom dia", "Boa tarde!", "Como vai?", "Olá, como vai você?"])
async def test_common_greetings_are_small_talk(rag, monkeypatch, greeting):
    async def fail(*_args, **_kwargs):
        raise AssertionError("não deveria buscar")

    monkeypatch.setattr(rag, "_retrieve_docs", fail)
    engine = _engine(rag, _LLM())
    assert (await _ask(engine, greeting)).startswith("Olá! Sou o assistente")
    assert engine.last_was_small_talk


async def test_real_question_is_not_small_talk(rag, monkeypatch):
    _retrieving(monkeypatch, rag, _docs("Fonte."))
    engine = _engine(rag, _LLM("Resposta."))
    await _ask(engine, "Como vai funcionar a matrícula?")
    assert not engine.last_was_small_talk


async def test_question_without_sources_gets_standard_refusal_without_llm(rag, monkeypatch):
    _retrieving(monkeypatch, rag, [])
    llm = _LLM()
    engine = _engine(rag, llm)
    answer = await _ask(engine, "Quem ganhou a Copa do Mundo de 2022?")
    assert answer == "Não tenho essa informação. Consulte Faculdade Teste ou acesse https://teste.local."
    assert not engine.last_had_docs and llm.calls == []


async def test_question_about_the_institution_profile_still_reaches_the_llm(rag, monkeypatch):
    _retrieving(monkeypatch, rag, [])
    llm = _LLM("O telefone é (62) 3333-0000.")
    engine = _engine(rag, llm)
    assert await _ask(engine, "Qual o telefone da faculdade?") == "O telefone é (62) 3333-0000."
    assert len(llm.calls) == 1


async def test_usage_reported_by_groq_is_recorded(rag, monkeypatch):
    _retrieving(monkeypatch, rag, _docs("Fonte."))
    engine = _engine(rag, _LLM(total_tokens=321))
    await _ask(engine, "Qual o prazo?")
    assert rag.daily_budget.snapshot()["used_tokens"] == 321


async def test_exhausted_budget_answers_without_calling_groq(rag, monkeypatch):
    _retrieving(monkeypatch, rag, _docs("Fonte."))
    rag.daily_budget.record(100_000)
    llm = _LLM()
    engine = _engine(rag, llm)
    answer = await _ask(engine, "Qual o prazo?")
    assert "limite de uso" in answer and llm.calls == []
    assert not engine.last_had_docs


async def test_economy_mode_drops_history_trims_sources_and_answer_size(rag, monkeypatch):
    _retrieving(monkeypatch, rag, _docs("Fonte A.", "Fonte B.", "Fonte C."))
    rag.daily_budget.record(85_000)
    llm = _LLM()
    engine = _engine(rag, llm)
    history = [SimpleNamespace(role="user", content="Qual o horário da biblioteca?"),
               SimpleNamespace(role="assistant", content="Das 7h às 22h.")]
    await _ask(engine, "E no sábado?", history)
    messages = llm.calls[0]
    assert len(messages) == 2 and isinstance(messages[1], HumanMessage)
    assert "Fonte B." in messages[0].content and "Fonte C." not in messages[0].content
    assert llm.bound == {"max_tokens": rag.GROQ_ECONOMY_MAX_TOKENS}


async def test_history_is_only_sent_for_follow_up_questions(rag, monkeypatch):
    _retrieving(monkeypatch, rag, _docs("Fonte."))
    llm = _LLM()
    engine = _engine(rag, llm)
    history = [SimpleNamespace(role="user", content="Qual o horário da biblioteca?"),
               SimpleNamespace(role="assistant", content="x" * 2000)]
    await _ask(engine, "E no sábado?", history)
    await _ask(engine, "Quais documentos preciso para a matrícula?", history)
    follow_up, new_topic = llm.calls
    assert len(follow_up) == 4 and len(follow_up[2].content) <= rag.CHAT_PROMPT_HISTORY_CHARS + 1
    assert len(new_topic) == 2


async def test_groq_rate_limit_answers_kindly_and_pauses_calls(rag, monkeypatch):
    _retrieving(monkeypatch, rag, _docs("Fonte."))
    error = SimpleNamespace(status_code=429, response=SimpleNamespace(headers={"retry-after": "120"}))
    rate_limited = type("FakeRateLimit", (Exception,), {"status_code": 429, "response": error.response})()
    llm = _LLM(error=rate_limited)
    engine = _engine(rag, llm)
    assert "limite de uso" in await _ask(engine, "Qual o prazo?")
    assert not engine.last_had_docs
    assert rag.daily_budget.check(10).reason == "rate-limited"


def test_context_cap_keeps_order_and_always_one_source(rag):
    docs = _docs("a" * 400, "b" * 400, "c" * 400)
    assert [d.page_content[0] for d in rag._cap_context_documents(docs, 900)] == ["a", "b"]
    capped = rag._cap_context_documents(_docs("z" * 1000), 500)
    assert len(capped) == 1 and len(capped[0].page_content) == 501
