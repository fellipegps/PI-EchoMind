"""O cliente da Groq precisa de timeout e retry para não prender o chat."""

from app import rag_engine


def test_llm_client_has_timeout_and_retries(monkeypatch):
    monkeypatch.setattr(rag_engine, "GROQ_API_KEY", "gsk_test")
    rag_engine._get_llm.cache_clear()
    try:
        llm = rag_engine._get_llm()
        assert llm.request_timeout == rag_engine.GROQ_TIMEOUT_SECONDS == 30.0
        assert llm.max_retries == rag_engine.GROQ_MAX_RETRIES == 2
    finally:
        rag_engine._get_llm.cache_clear()


def test_groq_numbers_are_validated(monkeypatch):
    monkeypatch.setenv("GROQ_TIMEOUT_SECONDS", "0.5")
    try:
        rag_engine._groq_number("GROQ_TIMEOUT_SECONDS", 30.0, minimum=1.0)
    except RuntimeError:
        pass
    else:
        raise AssertionError("timeout abaixo de 1 s deveria ser recusado")
    monkeypatch.setenv("GROQ_TIMEOUT_SECONDS", "45")
    assert rag_engine._groq_number("GROQ_TIMEOUT_SECONDS", 30.0, minimum=1.0) == 45.0
