"""
crud.py - Operacoes de banco com isolamento por tenant.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
import unicodedata
from datetime import date, timedelta
from threading import Lock
from typing import Optional

from sqlalchemy import desc, func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .database import (
    ChatMetricDaily,
    CompanyEvent,
    Config,
    EventCourse,
    Faq,
    Interaction,
    UnansweredQuestion,
    UnansweredSuppression,
    utc_now,
)
from .unanswered_triage import answer_admits_missing_information, question_fingerprint
from .structured_logging import emit_event, safe_error_code
from .middleware import latency_store
from .schemas import (
    EVENT_TYPES,
    ConfigUpdate,
    EventCourseCreate,
    EventCreate,
    EventUpdate,
    FaqCreate,
    FaqUpdate,
    sao_paulo_today,
    validate_event_period,
)


DEFAULT_TONE = "profissional e cordial"
DEFAULT_VOICE = "feminina"
FAQ_CACHE_MATCH_THRESHOLD = 1.0
PUBLIC_SLUG_PATTERN = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
logger = logging.getLogger("echomind.events")


def build_public_slug(company_name: str, tenant_id: str) -> str:
    """Cria um slug legivel, estavel e sem expor o identificador interno."""
    normalized = unicodedata.normalize("NFKD", company_name or "")
    ascii_name = normalized.encode("ascii", "ignore").decode("ascii").lower()
    base = re.sub(r"[^a-z0-9]+", "-", ascii_name).strip("-")
    base = (base or "instituicao")[:83].rstrip("-")
    tenant_hash = hashlib.sha256(tenant_id.encode("utf-8")).hexdigest()[:16]
    return f"{base}-{tenant_hash}"


def is_valid_public_slug(public_slug: str) -> bool:
    return (
        3 <= len(public_slug) <= 100
        and PUBLIC_SLUG_PATTERN.fullmatch(public_slug) is not None
    )


def ensure_tenant_onboarded(
    db: Session,
    tenant_id: str,
    email: str = "",
    company_name: str | None = None,
    full_name: str | None = None,
) -> Config:
    """
    Garante que um usuario autenticado tenha o conjunto inicial de dados.

    Hoje o template cria a configuracao base do tenant. FAQs e eventos ficam
    vazios para nao exibir conteudo ficticio nos canais publicos de uma empresa nova.
    """
    existing = get_config(db, tenant_id)
    if existing:
        if not existing.public_slug:
            existing.public_slug = build_public_slug(existing.company_name, tenant_id)
            existing.updated_at = utc_now()
            db.commit()
            db.refresh(existing)
        return existing

    display_name = (company_name or "").strip()
    if not display_name:
        display_name = email.split("@", 1)[0] if email else "Minha instituicao"

    cfg = Config(
        tenant_id=tenant_id,
        public_slug=build_public_slug(display_name, tenant_id),
        company_name=display_name,
        description=(
            f"Configure aqui as informacoes oficiais de {display_name} "
            "para orientar as respostas do agente."
        ),
        tone_of_voice=DEFAULT_TONE,
        chat_voice_gender=DEFAULT_VOICE,
    )
    db.add(cfg)
    try:
        db.commit()
    except IntegrityError:
        # Outra requisição do mesmo primeiro acesso criou a configuração antes.
        db.rollback()
        existing = get_config(db, tenant_id)
        if existing is None:
            raise
        return existing
    db.refresh(cfg)
    return cfg


# FAQs

def get_faqs(db: Session, tenant_id: str) -> list[Faq]:
    return (
        db.query(Faq)
        .filter(Faq.tenant_id == tenant_id)
        .order_by(desc(Faq.created_at))
        .all()
    )


def get_chatbot_faqs(db: Session, tenant_id: str) -> list[Faq]:
    return (
        db.query(Faq)
        .filter(Faq.tenant_id == tenant_id, Faq.show_in_chatbot == True)
        .order_by(desc(Faq.created_at))
        .limit(4)
        .all()
    )


def get_faq(db: Session, faq_id: str, tenant_id: str) -> Optional[Faq]:
    return db.query(Faq).filter(Faq.id == faq_id, Faq.tenant_id == tenant_id).first()


def create_faq(db: Session, payload: FaqCreate, tenant_id: str) -> Faq:
    faq = Faq(
        tenant_id=tenant_id,
        question=payload.question,
        answer=payload.answer,
        show_in_chatbot=payload.show_in_chatbot,
    )
    db.add(faq)
    db.commit()
    db.refresh(faq)
    invalidate_faq_cache(tenant_id)
    return faq


def update_faq(db: Session, faq_id: str, payload: FaqUpdate, tenant_id: str) -> Optional[Faq]:
    faq = db.query(Faq).filter(Faq.id == faq_id, Faq.tenant_id == tenant_id).first()
    if not faq:
        return None
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(faq, field, value)
    faq.updated_at = utc_now()
    db.commit()
    db.refresh(faq)
    invalidate_faq_cache(tenant_id)
    return faq


def toggle_faq_chatbot(db: Session, faq_id: str, tenant_id: str) -> Faq | str | None:
    faq = db.query(Faq).filter(Faq.id == faq_id, Faq.tenant_id == tenant_id).first()
    if not faq:
        return None

    if not faq.show_in_chatbot:
        # Trava as FAQs ativas do tenant: dois cliques simultâneos não passam de 4.
        active_count = len(
            db.query(Faq.id)
            .filter(Faq.tenant_id == tenant_id, Faq.show_in_chatbot == True)
            .with_for_update()
            .all()
        )
        if active_count >= 4:
            return "limit_exceeded"

    faq.show_in_chatbot = not faq.show_in_chatbot
    faq.updated_at = utc_now()
    db.commit()
    db.refresh(faq)
    invalidate_faq_cache(tenant_id)
    return faq


def delete_faq(db: Session, faq_id: str, tenant_id: str) -> bool:
    faq = db.query(Faq).filter(Faq.id == faq_id, Faq.tenant_id == tenant_id).first()
    if not faq:
        return False
    db.delete(faq)
    db.commit()
    invalidate_faq_cache(tenant_id)
    return True


_FAQ_CACHE_MAX_TENANTS = 128
_faq_cache: dict[str, tuple[tuple[str, str, str], ...]] = {}
_faq_cache_versions: dict[str, int] = {}
_faq_cache_lock = Lock()


def get_cached_faq_answers(tenant_id: str) -> tuple[tuple[str, str, str], ...]:
    """FAQs mais consultadas do tenant, em cache por instituição."""
    with _faq_cache_lock:
        cached = _faq_cache.get(tenant_id)
        version = _faq_cache_versions.get(tenant_id, 0)
    if cached is not None:
        return cached

    from .database import SessionLocal

    db = SessionLocal()
    try:
        rows = (
            db.query(Faq)
            .filter(Faq.tenant_id == tenant_id)
            .order_by(desc(Faq.total_consults), desc(Faq.created_at))
            .limit(10)
            .all()
        )
        result = tuple((row.id, row.question, row.answer) for row in rows)
    finally:
        db.close()
    with _faq_cache_lock:
        # Uma edição concorrente invalida o resultado que acabou de ser lido.
        if _faq_cache_versions.get(tenant_id, 0) == version:
            if tenant_id not in _faq_cache and len(_faq_cache) >= _FAQ_CACHE_MAX_TENANTS:
                _faq_cache.pop(next(iter(_faq_cache)))
            _faq_cache[tenant_id] = result
    return result


def invalidate_faq_cache(tenant_id: str | None = None) -> None:
    with _faq_cache_lock:
        if tenant_id is None:
            _faq_cache.clear()
            for key in _faq_cache_versions:
                _faq_cache_versions[key] += 1
            return
        _faq_cache.pop(tenant_id, None)
        _faq_cache_versions[tenant_id] = _faq_cache_versions.get(tenant_id, 0) + 1


# Compatibilidade com scripts que limpavam o antigo lru_cache.
get_cached_faq_answers.cache_clear = invalidate_faq_cache  # type: ignore[attr-defined]


def normalize_faq_cache_question(question: str) -> str:
    """Normaliza apenas variacoes ortograficas seguras para o cache de FAQ."""
    decomposed = unicodedata.normalize("NFKD", question.casefold())
    without_accents = "".join(
        char for char in decomposed if not unicodedata.combining(char)
    )
    alphanumeric_words = "".join(
        char if char.isalnum() else " " for char in without_accents
    )
    return " ".join(alphanumeric_words.split())


def faq_cache_match_score(question: str, faq_question: str) -> float:
    """Retorna confianca binaria; cache exige igualdade normalizada completa."""
    normalized_question = normalize_faq_cache_question(question)
    normalized_faq = normalize_faq_cache_question(faq_question)
    if not normalized_question or normalized_question != normalized_faq:
        return 0.0
    return 1.0


def find_cached_faq_answer(question: str, tenant_id: str) -> Optional[tuple[str, str]]:
    matched: Optional[tuple[str, str]] = None
    for faq_id, faq_question, faq_answer in get_cached_faq_answers(tenant_id):
        if faq_cache_match_score(question, faq_question) >= FAQ_CACHE_MATCH_THRESHOLD:
            if matched is not None:
                return None
            matched = (faq_id, faq_answer)
    return matched


def increment_faq_consult(db: Session, faq_id: str, tenant_id: str) -> None:
    faq = db.query(Faq).filter(Faq.id == faq_id, Faq.tenant_id == tenant_id).first()
    if not faq:
        return
    faq.total_consults = (faq.total_consults or 0) + 1
    # Contar uma consulta não muda a resposta: o cache segue válido. A ordem
    # das 10 FAQs em cache é atualizada na próxima edição de FAQ do tenant.
    db.commit()


# Events

def _get_or_create_event_course(
    db: Session,
    tenant_id: str,
    name: str,
) -> EventCourse:
    normalized = name.strip()
    existing = (
        db.query(EventCourse)
        .filter(
            EventCourse.tenant_id == tenant_id,
            func.lower(EventCourse.name) == normalized.lower(),
        )
        .first()
    )
    if existing:
        return existing
    course = EventCourse(tenant_id=tenant_id, name=normalized)
    db.add(course)
    db.flush()
    return course


def get_event_courses(db: Session, tenant_id: str) -> list[EventCourse]:
    _get_or_create_event_course(db, tenant_id, "Geral")
    db.commit()
    return (
        db.query(EventCourse)
        .filter(EventCourse.tenant_id == tenant_id)
        .order_by(func.lower(EventCourse.name).asc(), EventCourse.id.asc())
        .all()
    )


def create_event_course(
    db: Session,
    payload: EventCourseCreate,
    tenant_id: str,
) -> EventCourse:
    course = _get_or_create_event_course(db, tenant_id, payload.name)
    db.commit()
    db.refresh(course)
    return course

def purge_expired_events(
    db: Session,
    tenant_id: str,
    *,
    today: date | None = None,
) -> int:
    """Exclui eventos encerrados antes de hoje, sempre isolados por tenant."""
    current_date = (today or sao_paulo_today()).isoformat()
    deleted = (
        db.query(CompanyEvent)
        .filter(
            CompanyEvent.tenant_id == tenant_id,
            CompanyEvent.event_end_date < current_date,
        )
        .delete(synchronize_session=False)
    )
    db.commit()
    return deleted


def purge_all_expired_events(db: Session, *, today: date | None = None) -> int:
    """Limpeza periódica (worker de retenção) dos eventos encerrados de todos os tenants.

    As rotas de leitura só filtram: um GET anônimo não deve escrever no banco.
    """
    current_date = (today or sao_paulo_today()).isoformat()
    deleted = (
        db.query(CompanyEvent)
        .filter(CompanyEvent.event_end_date < current_date)
        .delete(synchronize_session=False)
    )
    db.commit()
    return deleted


def get_events(
    db: Session,
    tenant_id: str,
    *,
    today: date | None = None,
) -> list[CompanyEvent]:
    current_day = today or sao_paulo_today()
    return (
        db.query(CompanyEvent)
        .filter(
            CompanyEvent.tenant_id == tenant_id,
            CompanyEvent.event_end_date >= current_day.isoformat(),
        )
        .order_by(CompanyEvent.event_date.asc(), CompanyEvent.id.asc())
        .all()
    )


def get_public_events(
    db: Session,
    tenant_id: str,
    *,
    today: date | None = None,
) -> list[CompanyEvent]:
    """Lista eventos ainda programados do tenant."""
    return get_events(db, tenant_id, today=today)


def _canonical_event_type(db: Session, tenant_id: str, value: str) -> str:
    """Reaproveita a grafia de um tipo livre que o tenant já usa (sem diferenciar maiúsculas)."""
    if value in EVENT_TYPES:
        return value
    existing = (
        db.query(CompanyEvent.event_type)
        .filter(
            CompanyEvent.tenant_id == tenant_id,
            func.lower(CompanyEvent.event_type) == value.lower(),
        )
        .first()
    )
    return existing[0] if existing else value


def create_event(db: Session, payload: EventCreate, tenant_id: str) -> CompanyEvent:
    course = _get_or_create_event_course(db, tenant_id, payload.course)
    event = CompanyEvent(
        tenant_id=tenant_id,
        title=payload.title,
        event_date=payload.event_date,
        event_end_date=payload.event_end_date,
        event_type=_canonical_event_type(db, tenant_id, payload.event_type),
        course=course.name,
        description=payload.description,
        location=payload.location,
        image_url=payload.image_url,
        link_url=payload.link_url,
    )
    db.add(event)
    db.commit()
    db.refresh(event)
    return event


def update_event(
    db: Session,
    event_id: str,
    payload: EventUpdate,
    tenant_id: str,
) -> Optional[CompanyEvent]:
    event = (
        db.query(CompanyEvent)
        .filter(CompanyEvent.id == event_id, CompanyEvent.tenant_id == tenant_id)
        .first()
    )
    if not event:
        return None
    changes = payload.model_dump(exclude_unset=True)
    event_date = changes.get("event_date", event.event_date)
    event_end_date = changes.get("event_end_date", event.event_end_date)
    if event_date is None or event_end_date is None:
        raise ValueError("event_date e event_end_date não podem ser nulos.")
    validate_event_period(event_date, event_end_date)
    if changes.get("event_type") is not None:
        changes["event_type"] = _canonical_event_type(db, tenant_id, changes["event_type"])
    if changes.get("course") is not None:
        changes["course"] = _get_or_create_event_course(
            db,
            tenant_id,
            changes["course"],
        ).name
    for field, value in changes.items():
        setattr(event, field, value)
    event.updated_at = utc_now()
    db.commit()
    db.refresh(event)
    return event


def delete_event(db: Session, event_id: str, tenant_id: str) -> bool:
    event = (
        db.query(CompanyEvent)
        .filter(CompanyEvent.id == event_id, CompanyEvent.tenant_id == tenant_id)
        .first()
    )
    if not event:
        return False
    db.delete(event)
    db.commit()
    return True


# Config

def get_config(db: Session, tenant_id: str) -> Optional[Config]:
    return db.query(Config).filter(Config.tenant_id == tenant_id).first()


def get_config_by_public_slug(db: Session, public_slug: str) -> Optional[Config]:
    if not is_valid_public_slug(public_slug):
        return None
    return db.query(Config).filter(Config.public_slug == public_slug).first()


REQUIRED_CONFIG_FIELDS = ("company_name", "tone_of_voice", "chat_voice_gender")


def upsert_config(db: Session, payload: ConfigUpdate, tenant_id: str) -> Config:
    cfg = get_config(db, tenant_id)
    if not cfg:
        company_name = payload.company_name or "EchoMind Institution"
        cfg = Config(
            tenant_id=tenant_id,
            public_slug=build_public_slug(company_name, tenant_id),
        )
        db.add(cfg)
    elif not cfg.public_slug:
        cfg.public_slug = build_public_slug(cfg.company_name, tenant_id)

    changes = payload.model_dump(exclude_unset=True)
    required = [field for field in REQUIRED_CONFIG_FIELDS if field in changes and changes[field] is None]
    if required:
        db.rollback()
        raise ValueError(f"{', '.join(required)} não pode ser vazio.")
    for field, value in changes.items():
        setattr(cfg, field, value)
    cfg.updated_at = utc_now()
    db.commit()
    db.refresh(cfg)
    return cfg


# Interactions

def save_interaction(
    db: Session, question: str, answer: str, tenant_id: str, *,
    unanswered_token_hash: str | None = None, answered: bool | None = None,
) -> Interaction | None:
    was_answered = bool(answer) and not answer_admits_missing_information(answer)
    interaction = Interaction(
        tenant_id=tenant_id,
        question=question,
        answer=answer,
        was_answered=was_answered if answered is None else answered,
        unanswered_token_hash=unanswered_token_hash,
    )
    db.add(interaction)
    try:
        db.commit()
    except Exception:
        db.rollback()
        return None
    return interaction


# Unanswered questions

def get_unanswered_questions(db: Session, tenant_id: str, status: str = "pending") -> list[dict]:
    rows = (
        db.query(UnansweredQuestion)
        .filter(
            UnansweredQuestion.tenant_id == tenant_id,
            UnansweredQuestion.converted == False,
            UnansweredQuestion.triage_status == status,
        )
        .order_by(desc(UnansweredQuestion.count))
        .all()
    )
    return [
        {
            "id": row.id,
            "canonical_question": row.canonical_question,
            "count": row.count,
            "first_asked": row.first_asked,
            "last_asked": row.last_asked,
            "similar_questions": json.loads(row.similar_questions or "[]"),
            "triage_status": row.triage_status,
            "triage_reason": row.triage_reason,
        }
        for row in rows
    ]


def ignore_unanswered_question(db: Session, question_id: str, tenant_id: str) -> bool:
    question = (
        db.query(UnansweredQuestion)
        .filter(
            UnansweredQuestion.id == question_id,
            UnansweredQuestion.tenant_id == tenant_id,
            UnansweredQuestion.converted == False,
            UnansweredQuestion.triage_status.in_(("pending", "review")),
        )
        .first()
    )
    if question is None:
        return False

    variants = [question.canonical_question, *json.loads(question.similar_questions or "[]")]
    fingerprints = {question_fingerprint(variant) for variant in variants}
    for fingerprint in fingerprints:
        db.add(UnansweredSuppression(
            tenant_id=tenant_id,
            fingerprint=fingerprint,
            question_id=question.id,
        ))
    question.triage_status = "ignored"
    question.triage_reason = "ignored_by_admin"
    db.commit()
    return True


def restore_unanswered_question(db: Session, question_id: str, tenant_id: str) -> bool:
    question = (
        db.query(UnansweredQuestion)
        .filter(
            UnansweredQuestion.id == question_id,
            UnansweredQuestion.tenant_id == tenant_id,
            UnansweredQuestion.converted == False,
            UnansweredQuestion.triage_status == "ignored",
        )
        .first()
    )
    if question is None:
        return False
    db.query(UnansweredSuppression).filter(
        UnansweredSuppression.tenant_id == tenant_id,
        UnansweredSuppression.question_id == question_id,
    ).delete(synchronize_session=False)
    question.triage_status = "pending"
    question.triage_reason = "approved_by_admin"
    db.commit()
    return True


def approve_unanswered_question(db: Session, question_id: str, tenant_id: str) -> bool:
    question = (
        db.query(UnansweredQuestion)
        .filter(
            UnansweredQuestion.id == question_id,
            UnansweredQuestion.tenant_id == tenant_id,
            UnansweredQuestion.converted == False,
            UnansweredQuestion.triage_status == "review",
        )
        .first()
    )
    if question is None:
        return False
    question.triage_status = "pending"
    question.triage_reason = "approved_by_admin"
    db.commit()
    return True


def delete_unanswered_question(db: Session, question_id: str, tenant_id: str) -> bool:
    uq = (
        db.query(UnansweredQuestion)
        .filter(UnansweredQuestion.id == question_id, UnansweredQuestion.tenant_id == tenant_id)
        .first()
    )
    if not uq:
        return False
    db.query(UnansweredSuppression).filter(
        UnansweredSuppression.tenant_id == tenant_id,
        UnansweredSuppression.question_id == question_id,
    ).delete(synchronize_session=False)
    db.delete(uq)
    db.commit()
    return True


def convert_unanswered_to_faq(
    db: Session,
    question_id: str,
    answer: str,
    question: Optional[str],
    tenant_id: str,
) -> Optional[Faq]:
    uq = (
        db.query(UnansweredQuestion)
        .filter(
            UnansweredQuestion.id == question_id,
            UnansweredQuestion.tenant_id == tenant_id,
            UnansweredQuestion.converted == False,
            UnansweredQuestion.triage_status == "pending",
        )
        .first()
    )
    if not uq:
        return None

    faq = Faq(
        tenant_id=tenant_id,
        question=(question or uq.canonical_question).strip(),
        answer=answer,
        show_in_chatbot=False,
    )
    db.add(faq)
    uq.converted = True
    db.commit()
    db.refresh(faq)
    invalidate_faq_cache(tenant_id)
    return faq


def undo_faq_creation(
    db: Session,
    faq_id: str,
    tenant_id: str,
    *,
    unanswered_id: str | None = None,
) -> None:
    """Desfaz uma FAQ recém-criada (e a conversão que a gerou) se a indexação falhar."""
    db.rollback()
    faq = db.query(Faq).filter(Faq.id == faq_id, Faq.tenant_id == tenant_id).first()
    if faq is not None:
        db.delete(faq)
    if unanswered_id is not None:
        uq = (
            db.query(UnansweredQuestion)
            .filter(
                UnansweredQuestion.id == unanswered_id,
                UnansweredQuestion.tenant_id == tenant_id,
            )
            .first()
        )
        if uq is not None:
            uq.converted = False
    db.commit()
    invalidate_faq_cache(tenant_id)


def save_feedback(
    db: Session,
    question: str,
    answer: str,
    helpful: bool,
    tenant_id: str,
) -> Interaction:
    interaction = Interaction(
        tenant_id=tenant_id,
        question=question,
        answer=answer,
        was_answered=True,
        feedback_helpful=helpful,
    )
    db.add(interaction)
    db.commit()
    return interaction


# Dashboard

DASHBOARD_METRIC_WINDOW_DAYS = 30


def get_dashboard_stats(db: Session, tenant_id: str) -> dict:
    today = sao_paulo_today()
    first_day = today - timedelta(days=DASHBOARD_METRIC_WINDOW_DAYS - 1)
    metrics = db.query(ChatMetricDaily).filter(
        ChatMetricDaily.tenant_id == tenant_id,
        ChatMetricDaily.metric_date.between(first_day, today),
    ).all()
    questions_by_day = {row.metric_date: row.question_count for row in metrics}
    feedback_positive = sum(row.positive_feedback_count for row in metrics)
    feedback_total = feedback_positive + sum(row.negative_feedback_count for row in metrics)
    unanswered_count = (
        db.query(UnansweredQuestion)
        .filter(
            UnansweredQuestion.tenant_id == tenant_id,
            UnansweredQuestion.converted == False,
            UnansweredQuestion.triage_status == "pending",
        )
        .count()
    )

    daily = []
    for i in range(6, -1, -1):
        day = today - timedelta(days=i)
        daily.append({"date": day.strftime("%d/%m"), "count": questions_by_day.get(day, 0)})

    faqs = (
        db.query(Faq)
        .filter(Faq.tenant_id == tenant_id)
        .order_by(desc(Faq.total_consults), desc(Faq.created_at))
        .limit(5)
        .all()
    )
    # Sem avaliações não há taxa: 0% seria lido como insatisfação total.
    satisfaction_rate = round((feedback_positive / feedback_total) * 100, 1) if feedback_total else None

    return {
        "metrics_window_days": DASHBOARD_METRIC_WINDOW_DAYS,
        "total_questions": sum(questions_by_day.values()),
        "unanswered_questions": unanswered_count,
        "avg_response_time": latency_store.summary(tenant_id)["avg_response_time"],
        "satisfaction_rate": satisfaction_rate,
        "feedback_count": feedback_total,
        "daily_interactions": daily,
        "top_faqs": [{"question": faq.question[:50], "count": faq.total_consults or 0} for faq in faqs],
    }
