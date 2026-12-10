"""Regressões da revisão de bugs de dezembro de 2026."""

import io
import zipfile
from datetime import date, timedelta
from unittest.mock import patch

import pytest

from app import crud
from app.database import ChatMetricDaily, CompanyEvent, Config, Faq, UnansweredQuestion
from app.document_ingestion import (
    ExtractedContentTooLargeError,
    InvalidDocumentContentError,
    _check_docx_expansion,
)
from app.schemas import sao_paulo_today
from app.unanswered_triage import answer_admits_missing_information


@pytest.fixture
def db(quick_test_context):
    # Rollbacks feitos pelo código precisam desfazer só a própria transação,
    # não os dados preparados pelo teste (mesmo padrão de test_unanswered_handoff).
    connection = quick_test_context.engine.connect()
    transaction = connection.begin()
    connection.exec_driver_sql("BEGIN")
    session = quick_test_context.session_factory(bind=connection, join_transaction_mode="create_savepoint")
    try:
        yield session
    finally:
        session.close()
        transaction.rollback()
        connection.close()


def test_faq_is_not_kept_when_indexing_fails(client, db, fake_rag_engine, sample_faq_data):
    with patch.object(fake_rag_engine, "index_faq", side_effect=RuntimeError("embedding offline")):
        response = client.post("/faqs", json=sample_faq_data)
    assert response.status_code == 503
    assert db.query(Faq).count() == 0
    assert client.post("/faqs", json=sample_faq_data).status_code == 201
    assert db.query(Faq).count() == 1


def test_conversion_is_undone_when_indexing_fails(client, db, fake_rag_engine):
    client.get("/config")
    question = UnansweredQuestion(tenant_id="test-admin", canonical_question="Onde fica a biblioteca?")
    db.add(question)
    db.commit()
    with patch.object(fake_rag_engine, "index_faq", side_effect=RuntimeError("embedding offline")):
        response = client.post(f"/unanswered/{question.id}/convert", json={"answer": "No bloco B, térreo."})
    assert response.status_code == 503
    db.expire_all()
    assert db.query(Faq).count() == 0
    assert db.get(UnansweredQuestion, question.id).converted is False


def test_faq_stays_when_vector_removal_fails(client, db, fake_rag_engine, sample_faq_data):
    faq_id = client.post("/faqs", json=sample_faq_data).json()["id"]
    with patch.object(fake_rag_engine, "delete_document", side_effect=RuntimeError("pgvector offline")):
        assert client.delete(f"/faqs/{faq_id}").status_code == 503
    assert db.query(Faq).filter(Faq.id == faq_id).count() == 1
    assert client.delete(f"/faqs/{faq_id}").status_code == 204
    assert (faq_id, "faq") in fake_rag_engine.deleted


def test_faq_stays_when_real_pgvector_delete_fails(client, db, sample_faq_data, monkeypatch):
    """Usa o RAGEngine real: o fake acima lança exceção e escondia o bug."""
    from app import rag_engine

    class BrokenStore:
        def delete(self, *, ids):
            raise RuntimeError("pgvector offline")

    real_engine = object.__new__(rag_engine.RAGEngine)
    real_engine.tenant_id = "test-admin"
    monkeypatch.setattr(rag_engine, "_get_vector_store", lambda _tenant_id: BrokenStore())

    faq_id = client.post("/faqs", json=sample_faq_data).json()["id"]
    with patch("app.main.get_rag_engine", return_value=real_engine):
        assert client.delete(f"/faqs/{faq_id}").status_code == 503
    db.expire_all()
    assert db.query(Faq).filter(Faq.id == faq_id).count() == 1


def _faq_vector(faq_id: str, text: str):
    from langchain_core.documents import Document

    return Document(
        page_content=text,
        metadata={"source_type": "faq", "source_id": faq_id, "tenant_id": "tenant-a"},
    )


def test_deleted_faq_vector_is_dropped_from_search(db):
    from app import rag_engine

    db.add(Faq(id="faq-viva", tenant_id="tenant-a", question="Horário?", answer="Das 8h às 22h."))
    db.flush()
    candidates = [
        _faq_vector("faq-viva", "Pergunta: Horário?\nResposta: texto antigo"),
        _faq_vector("faq-excluida", "Pergunta: Bolsa?\nResposta: texto de uma FAQ apagada"),
    ]

    kept = rag_engine._validated_document_sources(
        candidates, tenant_id="tenant-a", today=date(2026, 12, 10), session_factory=lambda: db,
    )

    assert [doc.metadata["source_id"] for doc in kept] == ["faq-viva"]
    assert kept[0].page_content == "Pergunta: Horário?\nResposta: Das 8h às 22h."


def test_faq_vector_is_kept_when_faq_lookup_fails():
    from app import rag_engine

    class BrokenSession:
        def query(self, *_args):
            raise RuntimeError("banco offline")

        def rollback(self):
            pass

        def close(self):
            pass

    candidate = _faq_vector("faq-1", "Pergunta: Bolsa?\nResposta: texto do vetor")
    kept = rag_engine._validated_document_sources(
        [candidate], tenant_id="tenant-a", today=date(2026, 12, 10), session_factory=BrokenSession,
    )

    assert kept == [candidate]


@pytest.mark.parametrize("field", ["tone_of_voice", "company_name", "chat_voice_gender"])
def test_config_rejects_null_required_fields(client, field):
    before = client.get("/config").json()
    response = client.put("/config", json={field: None})
    assert response.status_code == 422
    after = client.get("/config")
    assert after.status_code == 200
    assert after.json()[field] == before[field]


def test_config_change_reaches_chat_without_waiting_for_cache(client):
    from app import rag_engine

    client.get("/config")
    rag_engine._config_cache["test-admin"] = (float("inf"), {"company_name": "Antigo"})
    assert client.put("/config", json={"company_name": "Nome Novo"}).status_code == 200
    assert "test-admin" not in rag_engine._config_cache


def test_dashboard_has_no_satisfaction_without_feedback(client, db):
    client.get("/config")
    body = client.get("/dashboard").json()
    assert body["satisfaction_rate"] is None and body["feedback_count"] == 0
    db.add(ChatMetricDaily(
        tenant_id="test-admin", metric_date=sao_paulo_today(),
        question_count=4, positive_feedback_count=3, negative_feedback_count=1,
    ))
    db.commit()
    body = client.get("/dashboard").json()
    assert body["satisfaction_rate"] == 75.0 and body["feedback_count"] == 4
    assert body["daily_interactions"][-1]["count"] == 4


def test_admin_test_feedback_is_not_recorded(client, db):
    response = client.post("/feedback", json={
        "question": "Pergunta de teste", "answer": "Resposta", "helpful": True, "tenant_id": "test-admin",
    })
    assert response.status_code == 201 and response.json()["saved"] is False
    assert db.query(ChatMetricDaily).count() == 0


def test_concurrent_onboarding_returns_existing_config(db):
    crud.ensure_tenant_onboarded(db, "race-tenant", email="a@example.com")
    original_get_config = crud.get_config
    calls = {"count": 0}

    def missing_first(session, tenant_id):
        calls["count"] += 1
        return None if calls["count"] == 1 else original_get_config(session, tenant_id)

    with patch.object(crud, "get_config", side_effect=missing_first):
        config = crud.ensure_tenant_onboarded(db, "race-tenant", email="a@example.com")
    assert config.tenant_id == "race-tenant"
    assert db.query(Config).filter(Config.tenant_id == "race-tenant").count() == 1


def test_reading_events_does_not_delete_past_events(client, db):
    client.get("/config")
    db.add(CompanyEvent(
        tenant_id="test-admin", title="Evento encerrado", event_date="2000-01-01",
        event_end_date="2000-01-02", event_type="outro", location="Arquivo",
    ))
    db.commit()
    assert client.get("/events").json() == []
    assert db.query(CompanyEvent).count() == 1
    assert crud.purge_all_expired_events(db, today=date(2026, 12, 7)) == 1
    assert db.query(CompanyEvent).count() == 0


def _zip(entries: dict[str, bytes]) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, data in entries.items():
            archive.writestr(name, data)
    return buffer.getvalue()


def test_docx_expansion_limit_rejects_zip_bombs(monkeypatch):
    monkeypatch.setattr("app.document_ingestion.MAX_DOCX_UNCOMPRESSED_BYTES", 1024 * 1024)
    bomb = _zip({"word/document.xml": b"0" * (2 * 1024 * 1024)})
    assert len(bomb) < 64 * 1024
    with pytest.raises(ExtractedContentTooLargeError):
        _check_docx_expansion(bomb)
    _check_docx_expansion(_zip({"word/document.xml": b"<w:document/>"}))
    with pytest.raises(InvalidDocumentContentError):
        _check_docx_expansion(b"not a zip")


@pytest.mark.parametrize(("answer", "missing"), [
    ("Não tenho essa informação. Consulte a secretaria.", True),
    ("Infelizmente não encontrei informações sobre isso.", True),
    ("Nao tenho informacoes suficientes.", True),
    ("Não há informações sobre o vestibular de inverno.", True),
    ("A matrícula vai até 10 de fevereiro.", False),
    ("Não tenho certeza, mas com base nas informações encontradas: abre às 8h.", False),
])
def test_missing_information_detection(answer, missing):
    assert answer_admits_missing_information(answer) is missing


def test_dashboard_days_follow_sao_paulo(client, db):
    client.get("/config")
    yesterday = sao_paulo_today() - timedelta(days=1)
    db.add(ChatMetricDaily(tenant_id="test-admin", metric_date=yesterday, question_count=2))
    db.commit()
    daily = client.get("/dashboard").json()["daily_interactions"]
    assert daily[-2] == {"date": yesterday.strftime("%d/%m"), "count": 2}
