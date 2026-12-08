"""As perguntas da tela "Testar agente" não podem alimentar o dashboard."""
from unittest.mock import patch

import pytest

from app import structured_logging
from app.database import Faq, Interaction, UnansweredQuestion
from app.middleware import latency_store
from app.structured_logging import emit_event, suppress_metric_persistence


@pytest.fixture(autouse=True)
def clean_latency_store():
    latency_store.clear()
    yield
    latency_store.clear()


@pytest.fixture()
def metric_events(client, monkeypatch):
    captured: list[tuple[str, dict]] = []
    monkeypatch.setattr(
        structured_logging, "_metric_sink", lambda tenant, payload: captured.append((tenant, payload))
    )
    return captured


def _public_slug(client, privacy_config_data) -> str:
    return client.put("/config", json=privacy_config_data).json()["public_slug"]


def test_admin_test_chat_feeds_no_dashboard_source(client, db, fake_rag_engine, metric_events):
    fake_rag_engine.has_context = False

    response = client.post("/chat", json={"message": "Onde fica a reitoria?", "tenant_id": "test-admin"})

    assert response.status_code == 200
    assert "Não tenho informações" in response.text
    assert db.query(Interaction).count() == 0
    assert db.query(UnansweredQuestion).count() == 0
    assert metric_events == []
    assert latency_store.summary("test-admin")["samples"] == 0
    assert client.get("/dashboard").json()["total_questions"] == 0


def test_admin_test_chat_faq_hit_does_not_count_as_consult(client, db, metric_events):
    faq = Faq(tenant_id="test-admin", question="Qual o horário?", answer="Das 8h às 22h.")
    db.add(faq)
    db.commit()

    with patch("app.crud.find_cached_faq_answer", return_value=(faq.id, faq.answer)):
        response = client.post("/chat", json={"message": "Qual o horário?", "tenant_id": "test-admin"})

    assert response.text == "Das 8h às 22h."
    db.refresh(faq)
    assert (faq.total_consults or 0) == 0
    assert db.query(Interaction).count() == 0
    assert metric_events == []
    assert latency_store.summary("test-admin")["samples"] == 0


def test_public_chat_still_feeds_dashboard(client, db, fake_rag_engine, metric_events, privacy_config_data):
    slug = _public_slug(client, privacy_config_data)
    fake_rag_engine.has_context = False

    response = client.post(f"/public/{slug}/chat", json={"message": "Onde fica a reitoria?"})

    assert response.status_code == 200
    assert db.query(Interaction).count() == 1
    assert any(payload["event"] == "rag.unanswered" for _, payload in metric_events)
    assert latency_store.summary("test-admin")["samples"] == 1
    assert latency_store.summary("outro-tenant")["samples"] == 0


def test_public_chat_faq_hit_counts_as_consult(client, db, privacy_config_data):
    slug = _public_slug(client, privacy_config_data)
    faq = Faq(tenant_id="test-admin", question="Qual o horário?", answer="Das 8h às 22h.")
    db.add(faq)
    db.commit()

    with patch("app.crud.find_cached_faq_answer", return_value=(faq.id, faq.answer)):
        client.post(f"/public/{slug}/chat", json={"message": "Qual o horário?"})

    db.refresh(faq)
    assert faq.total_consults == 1
    assert db.query(Interaction).count() == 1


def test_dashboard_response_time_comes_only_from_public_chat(client, privacy_config_data):
    assert client.get("/dashboard").json()["avg_response_time"] == "—"

    client.post("/chat", json={"message": "Pergunta de teste", "tenant_id": "test-admin"})
    assert client.get("/dashboard").json()["avg_response_time"] == "—"

    slug = _public_slug(client, privacy_config_data)
    client.post(f"/public/{slug}/chat", json={"message": "Como faço minha matrícula?"})
    assert client.get("/dashboard").json()["avg_response_time"].startswith("~")


def test_suppressed_events_are_logged_but_not_persisted(monkeypatch, caplog):
    captured = []
    monkeypatch.setattr(structured_logging, "_metric_sink", lambda tenant, payload: captured.append(payload))

    with caplog.at_level("INFO", logger="echomind.observability"):
        with suppress_metric_persistence():
            emit_event(event="rag.chat", status="success", stage="generation", tenant_id="tenant-a")
        emit_event(event="rag.chat", status="success", stage="generation", tenant_id="tenant-a")

    assert len(captured) == 1
    assert sum("rag.chat" in record.getMessage() for record in caplog.records) == 2
