"""
EchoMind Web - Backend Principal
FastAPI + LangChain + Groq + pgvector
"""

from contextlib import asynccontextmanager, nullcontext
from datetime import date
from typing import Literal

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    FastAPI,
    File,
    Form,
    HTTPException,
    Header,
    Query,
    Request,
    Response,
    UploadFile,
)
from .chat_streaming import ChatStreamingResponse as StreamingResponse
from starlette.concurrency import run_in_threadpool
from sqlalchemy import text
from sqlalchemy.orm import Session
from starlette.datastructures import UploadFile as StarletteUploadFile
import asyncio
import logging
import json
import os
import time
from urllib.parse import quote
from pathlib import Path

from .database import get_db
from .campus_map_routes import router_campuses, router_public_geo
from .cors_config import configure_cors
from .middleware import TimingMiddleware, RequestLogMiddleware, latency_store
from .schemas import (
    ChatRequest, ChatTurn, PublicChatRequest, PublicFeedbackRequest, PublicUnansweredRequest,
    FaqCreate, FaqUpdate, FaqResponse, PublicFaqResponse,
    EventCreate, EventUpdate, EventResponse, PublicEventResponse,
    EventCourseCreate, EventCourseResponse,
    ConfigUpdate, ConfigResponse, PublicInstitutionResponse,
    UnansweredQuestionResponse, ConvertToFaqRequest,
    DashboardResponse, RagMetricsResponse, FeedbackRequest, FeedbackResponse,
    CurrentUserResponse,
    DocumentListResponse, DocumentResponse, DocumentStatus, DocumentUploadLimitsResponse,
)
from . import crud
from .auth import CurrentUser, get_current_user
from .privacy_retention import retention_worker
from .chat_sanitization import sanitize_public_question
from .unanswered_handoff import InvalidHandoff, new_handoff, submit_feedback, submit_unanswered
from .document_ingestion import (
    DocumentTooLargeError,
    DocumentValidationError,
    EmptyDocumentError,
    InvalidDocumentConfigurationError,
    InvalidDocumentFilenameError,
    InvalidDocumentMimeTypeError,
    UnsupportedDocumentTypeError,
    get_max_document_size_bytes,
    read_limited_bytes,
    validate_document_for_tenant,
)
from .document_processing import process_document
from .document_runtime import DocumentRuntime
from .document_storage import DocumentStorage, DocumentStorageError, DocumentMaintenanceError
from .document_upload import DocumentUploadLimitMiddleware, DocumentUploadRoute
from .document_repository import (
    DocumentCreateData,
    DocumentDeletionBlockedError,
    DuplicateDocumentError,
    create_document,
    delete_document as delete_document_record,
    get_document,
    list_document_chunks,
    list_documents,
)
from .rate_limit import (
    enforce_admin_chat_rate_limit_for_user,
    enforce_chat_rate_limit,
    enforce_public_feedback_rate_limit,
    enforce_upload_rate_limit_for_user,
)
from .rag_engine import (
    get_rag_engine,
    get_rag_indexer,
    invalidate_tenant_config,
    warm_up_rag_runtime,
)
from .structured_logging import (
    bind_log_context,
    configure_metric_sink,
    emit_event,
    new_correlation_id,
    safe_error_code,
    suppress_metric_persistence,
)
from .rag_metrics import (
    enqueue_metric_event,
    get_rag_metrics,
    start_metric_writer,
    stop_metric_writer,
)

# ─── Logging ─────────────────────────────────────────────────────────────────

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("echomind")


def warm_up_then_start_documents(document_runtime: DocumentRuntime) -> None:
    # wait_for can time out without stopping its thread. Keep recovery behind
    # that same warmup, so both paths cannot load a heavy embedding model at once.
    try:
        warm_up_rag_runtime()
    finally:
        document_runtime.start()


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Iniciando EchoMind Backend...")
    logger.info("Schema gerenciado por Alembic. Execute `alembic upgrade head` antes de subir a API.")
    configure_metric_sink(enqueue_metric_event)
    start_metric_writer()
    document_runtime = DocumentRuntime(processor=process_document)
    retention_stop = asyncio.Event()
    retention_task = asyncio.create_task(retention_worker(retention_stop))
    try:
        warmup_timeout = float(os.getenv("RAG_WARMUP_TIMEOUT_SECONDS", "30"))
        try:
            await asyncio.wait_for(
                asyncio.to_thread(warm_up_then_start_documents, document_runtime),
                timeout=warmup_timeout,
            )
        except asyncio.TimeoutError:
            emit_event(
                event="rag.warmup",
                status="error",
                stage="timeout",
                duration_ms=warmup_timeout * 1000,
                error_code="timeout-error",
                level=logging.WARNING,
            )
        except Exception as exc:
            emit_event(
                event="rag.warmup",
                status="error",
                stage="startup",
                error_code=safe_error_code(exc),
                level=logging.WARNING,
            )
        yield
    finally:
        retention_stop.set()
        await retention_task
        await asyncio.to_thread(document_runtime.stop)
        configure_metric_sink(None)
        await asyncio.to_thread(stop_metric_writer)

# ─── App & CORS ──────────────────────────────────────────────────────────────

app = FastAPI(
    title="EchoMind Web API",
    description="Backend da aplicação web responsiva de atendimento, com foco em dispositivos móveis e RAG sobre pgvector",
    version="1.0.0",
    lifespan=lifespan,
)

configure_cors(app)

# Middlewares próprios (ordem importa: último registrado = primeiro executado)
app.add_middleware(TimingMiddleware)
app.add_middleware(RequestLogMiddleware)
app.add_middleware(DocumentUploadLimitMiddleware)

router_auth = APIRouter(prefix="/auth", tags=["Autenticação"])
router_chat = APIRouter(prefix="/chat", tags=["Chat"])
router_faqs = APIRouter(prefix="/faqs", tags=["Base de Conhecimento"])
router_events = APIRouter(prefix="/events", tags=["Eventos"])
router_config = APIRouter(prefix="/config", tags=["Configurações"])
router_unanswered = APIRouter(prefix="/unanswered", tags=["Não Respondidas"])
router_dashboard = APIRouter(prefix="/dashboard", tags=["Dashboard"])
router_documents = APIRouter(prefix="/documents", tags=["Documentos"])
router_document_upload = APIRouter(
    prefix="/documents", tags=["Documentos"], route_class=DocumentUploadRoute,
)
router_feedback = APIRouter(prefix="/feedback", tags=["Feedback"])
router_public = APIRouter(prefix="/public", tags=["Portal público"])
router_system = APIRouter(tags=["Sistema"])


def ensure_onboarding(db: Session, current_user: CurrentUser):
    return crud.ensure_tenant_onboarded(
        db,
        tenant_id=current_user.id,
        email=current_user.email,
        company_name=current_user.company_name,
        full_name=current_user.full_name,
    )


def get_rag(
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
) -> object:
    ensure_onboarding(db, current_user)
    return get_rag_engine(db, tenant_id=current_user.id)


def get_document_rag(
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
) -> object:
    """Retorna somente as primitivas vetoriais exigidas pela API documental."""
    return get_rag_indexer(db, tenant_id=current_user.id)


def enforce_upload_rate_limit(
    current_user: CurrentUser = Depends(get_current_user),
) -> None:
    enforce_upload_rate_limit_for_user(current_user.id)


def enforce_admin_chat_rate_limit(
    current_user: CurrentUser = Depends(get_current_user),
) -> None:
    enforce_admin_chat_rate_limit_for_user(current_user.id)


def _optional_form_text(value: str | None) -> str | None:
    if value is None:
        return None
    normalized = value.strip()
    return normalized or None


def _optional_form_date(value: str | None, *, field_name: str) -> date | None:
    normalized = _optional_form_text(value)
    if normalized is None:
        return None
    try:
        return date.fromisoformat(normalized)
    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail=f"{field_name} deve usar o formato YYYY-MM-DD.",
        ) from exc


# ══════════════════════════════════════════════════════════════════════════════
#  AUTH  /auth
# ══════════════════════════════════════════════════════════════════════════════

@router_auth.get("/me", response_model=CurrentUserResponse)
def get_me(
    current_user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Retorna os dados do usuário autenticado. Útil para validar token no frontend."""
    ensure_onboarding(db, current_user)
    return current_user


# ══════════════════════════════════════════════════════════════════════════════
#  CHAT  /chat  (núcleo do sistema)
# ══════════════════════════════════════════════════════════════════════════════

async def _stream_chat_for_tenant(
    *,
    message: str,
    tenant_id: str,
    db: Session,
    public_handoff: bool = False,
    event_stream: bool = False,
    record_usage: bool = True,
    history: list[ChatTurn] | None = None,
):
    """Responde uma pergunta em streaming.

    ``record_usage=False`` é o modo de teste do administrador: a resposta usa o
    mesmo RAG, mas nada alimenta o dashboard (histórico de interações,
    contagem de FAQs, triagem de não respondidas, métricas RAG e latência).
    """
    question = message.strip()
    correlation_id = new_correlation_id()
    started = time.perf_counter()
    if not question:
        raise HTTPException(status_code=400, detail="Mensagem vazia.")

    def usage_scope():
        return nullcontext() if record_usage else suppress_metric_persistence()

    def record_latency(*, is_error: bool) -> None:
        if record_usage:
            latency_store.record(
                tenant_id, (time.perf_counter() - started) * 1000, is_error=is_error,
            )

    cached = await run_in_threadpool(crud.find_cached_faq_answer, question, tenant_id=tenant_id)
    if cached:
        faq_id, cached_answer = cached
        if record_usage:
            await run_in_threadpool(crud.increment_faq_consult, db, faq_id, tenant_id=tenant_id)

        async def cached_stream_generator():
            feedback_token = None
            with usage_scope(), bind_log_context(tenant_id, correlation_id=correlation_id) as log_context:
                for piece in _answer_pieces(cached_answer):
                    yield _chat_event("token", {"text": piece}) if event_stream else piece
                if record_usage:
                    token_hash = None
                    if public_handoff and event_stream:
                        feedback_token, token_hash = new_handoff()
                    saved = await run_in_threadpool(
                        crud.save_interaction, db, question=question, answer=cached_answer,
                        tenant_id=tenant_id, unanswered_token_hash=token_hash,
                    )
                    if saved is None:
                        feedback_token = None
                record_latency(is_error=False)
                emit_event(
                    event="rag.chat",
                    status="success",
                    stage="faq-cache",
                    context=log_context,
                    counts={"retrieved_results": 1},
                    source_types={"faq": 1},
                )
                if event_stream:
                    yield _chat_event("done", _done_payload(None, feedback_token))

        return StreamingResponse(cached_stream_generator(), media_type="text/event-stream" if event_stream else "text/plain")

    # Inicializa o RAGEngine ANTES de abrir o stream.
    # Erros de configuração (GROQ_API_KEY ausente, etc.) geram HTTP 503
    # limpo que o frontend trata corretamente via onError.
    try:
        rag = await run_in_threadpool(get_rag_engine, db, tenant_id=tenant_id)
    except Exception as exc:
        record_latency(is_error=True)
        with usage_scope(), bind_log_context(tenant_id, correlation_id=correlation_id) as log_context:
            emit_event(
                event="rag.chat",
                status="error",
                stage="initialization",
                context=log_context,
                error_code=safe_error_code(exc),
            )
        raise HTTPException(
            status_code=503,
            detail="O assistente está indisponível no momento. Tente novamente mais tarde.",
        )

    async def stream_generator():
        full_response = ""
        completed = False
        handoff_token = None
        feedback_token = None
        with usage_scope(), bind_log_context(tenant_id, correlation_id=correlation_id) as log_context:
            try:
                stream = rag.astream_chat(question, history=history) if history else rag.astream_chat(question)
                async for token in stream:
                    if not token:
                        continue
                    full_response += token
                    yield _chat_event("token", {"text": token}) if event_stream else token
                completed = bool(full_response.strip())
            except Exception:
                # O RAG registra somente o código técnico seguro com a mesma correlação.
                pass
            finally:
                record_latency(is_error=not completed)
                if record_usage:
                    token_hash = None
                    # Cumprimentos ("bom dia", "como vai") recebem resposta pronta:
                    # não há conteúdo para o visitante avaliar.
                    small_talk = getattr(rag, "last_was_small_talk", False) is True
                    if public_handoff and event_stream and completed and not small_talk:
                        # Um único token opaco comprova esta resposta: serve para a
                        # avaliação do visitante e, se não respondida, para o
                        # encaminhamento. Só o hash fica no banco.
                        feedback_token, token_hash = new_handoff()
                        if not rag.last_had_docs:
                            handoff_token = feedback_token
                    # Chamada direta: este bloco roda também no cancelamento por
                    # desconexão, quando um await seria interrompido sem salvar.
                    saved = crud.save_interaction(
                        db, question=question, answer=full_response, tenant_id=tenant_id,
                        unanswered_token_hash=token_hash,
                        answered=(rag.last_had_docs if completed else False) if public_handoff else None,
                    )
                    if saved is None:
                        handoff_token = None
                        feedback_token = None

                # Detection remains independent of the public visitor's choice.
                # A pergunta só entra na triagem quando o visitante confirma o
                # encaminhamento; o teste do administrador nunca é registrado.
                if completed and not rag.last_had_docs:
                    emit_event(
                        event="rag.unanswered",
                        status="success",
                        stage="detected",
                        context=log_context,
                    )
            if event_stream:
                if not completed:
                    yield _chat_event("error", {"message": "Não foi possível concluir a resposta. Tente novamente."})
                else:
                    payload = _done_payload(handoff_token, feedback_token)
                    # A resposta indicou a página Locais: o portal oferece o atalho.
                    if getattr(rag, "last_suggested_places", False) is True:
                        payload["places"] = True
                    yield _chat_event("done", payload)

    return StreamingResponse(stream_generator(), media_type="text/event-stream" if event_stream else "text/plain")


def _chat_event(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def _done_payload(unanswered_token: str | None, feedback_token: str | None) -> dict:
    payload: dict = {"unanswered_token": unanswered_token}
    if feedback_token is not None:
        payload["feedback_token"] = feedback_token
    return payload


CACHED_ANSWER_PIECE_SIZE = 32


def _answer_pieces(answer: str):
    """Envia respostas prontas em blocos, e não um evento SSE por caractere."""
    for start in range(0, len(answer), CACHED_ANSWER_PIECE_SIZE):
        yield answer[start:start + CACHED_ANSWER_PIECE_SIZE]


@router_chat.post(
    "",
    summary="Chat legado com streaming da IA via RAG",
    dependencies=[Depends(enforce_admin_chat_rate_limit)],
    deprecated=True,
)
async def chat(
    request: ChatRequest,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    tenant_id = request.tenant_id.strip()
    if not tenant_id:
        raise HTTPException(status_code=400, detail="tenant_id obrigatorio.")
    _require_own_tenant(tenant_id, current_user)
    # Rota usada somente pela tela "Testar agente" do painel administrativo.
    return await _stream_chat_for_tenant(
        message=request.message,
        tenant_id=tenant_id,
        db=db,
        record_usage=False,
        history=request.history,
    )


def _public_config_or_404(db: Session, public_slug: str):
    config = crud.get_config_by_public_slug(db, public_slug.strip())
    if config is None:
        raise HTTPException(status_code=404, detail="Instituição não encontrada.")
    return config


def _require_own_tenant(tenant_id: str, current_user: CurrentUser) -> None:
    """Rotas legadas com tenant explícito são exclusivas do administrador dono."""
    if tenant_id != current_user.id:
        raise HTTPException(status_code=403, detail="Acesso não permitido.")


@router_public.get("/{public_slug}", response_model=PublicInstitutionResponse)
def get_public_institution(
    public_slug: str,
    db: Session = Depends(get_db),
):
    """Expõe somente os dados institucionais destinados ao portal público."""
    return _public_config_or_404(db, public_slug)


@router_public.get(
    "/{public_slug}/faqs",
    response_model=list[PublicFaqResponse],
)
def get_public_faqs(
    public_slug: str,
    db: Session = Depends(get_db),
):
    config = _public_config_or_404(db, public_slug)
    return crud.get_chatbot_faqs(db, tenant_id=config.tenant_id)


@router_public.get(
    "/{public_slug}/events",
    response_model=list[PublicEventResponse],
)
def get_public_events(
    public_slug: str,
    db: Session = Depends(get_db),
):
    config = _public_config_or_404(db, public_slug)
    return crud.get_public_events(db, tenant_id=config.tenant_id)


@router_public.post(
    "/{public_slug}/chat",
    summary="Chat público institucional com streaming",
    dependencies=[Depends(enforce_chat_rate_limit)],
)
async def public_chat(
    public_slug: str,
    request: PublicChatRequest,
    db: Session = Depends(get_db),
    accept: str = Header(default=""),
):
    config = _public_config_or_404(db, public_slug)
    try:
        question = sanitize_public_question(request.message)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None
    return await _stream_chat_for_tenant(
        message=question,
        tenant_id=config.tenant_id,
        db=db,
        public_handoff=True,
        event_stream="text/event-stream" in accept.lower(),
        history=_sanitized_history(request.history),
    )


def _sanitized_history(history: list[ChatTurn]) -> list[ChatTurn]:
    """Aplica às perguntas anteriores a mesma minimização da pergunta atual."""
    cleaned: list[ChatTurn] = []
    for turn in history:
        if turn.role == "assistant":
            cleaned.append(turn)
            continue
        try:
            cleaned.append(ChatTurn(role="user", content=sanitize_public_question(turn.content)))
        except ValueError:
            continue
    return cleaned


@router_public.post(
    "/{public_slug}/unanswered", status_code=204,
    summary="Encaminha uma pergunta pública após confirmação do visitante",
    dependencies=[Depends(enforce_public_feedback_rate_limit)],
)
def confirm_public_unanswered(
    public_slug: str, request: PublicUnansweredRequest, db: Session = Depends(get_db),
):
    config = _public_config_or_404(db, public_slug)
    tenant_id = config.tenant_id
    try:
        submit_unanswered(db, tenant_id=tenant_id, token=request.token)
        db.commit()
    except InvalidHandoff as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from None
    except Exception as exc:
        db.rollback()
        emit_event(event="rag.unanswered", status="error", stage="confirmation", tenant_id=tenant_id, error_code=safe_error_code(exc))
        raise HTTPException(status_code=503, detail="Não foi possível encaminhar a pergunta. Tente novamente.") from None
    return Response(status_code=204)


@router_public.post(
    "/{public_slug}/feedback", status_code=204,
    summary="Registra a avaliação do visitante sobre uma resposta do chat público",
    dependencies=[Depends(enforce_public_feedback_rate_limit)],
)
def submit_public_feedback(
    public_slug: str, request: PublicFeedbackRequest, db: Session = Depends(get_db),
):
    config = _public_config_or_404(db, public_slug)
    tenant_id = config.tenant_id
    try:
        submit_feedback(db, tenant_id=tenant_id, token=request.token, helpful=request.helpful)
        db.commit()
    except InvalidHandoff:
        db.rollback()
        raise HTTPException(
            status_code=400,
            detail="Esta avaliação não está disponível. Faça a pergunta novamente.",
        ) from None
    except Exception as exc:
        db.rollback()
        emit_event(event="chat.feedback", status="error", stage="submit", tenant_id=tenant_id, error_code=safe_error_code(exc))
        raise HTTPException(status_code=503, detail="Não foi possível registrar a avaliação. Tente novamente.") from None
    return Response(status_code=204)


# ══════════════════════════════════════════════════════════════════════════════
#  FAQs  /faqs
# ══════════════════════════════════════════════════════════════════════════════

@router_faqs.get("", response_model=list[FaqResponse])
def list_faqs(
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    ensure_onboarding(db, current_user)
    return crud.get_faqs(db, tenant_id=current_user.id)


@router_faqs.get("/chatbot", response_model=list[FaqResponse])
def list_chatbot_faqs(
    tenant_id: str = Query(..., min_length=1),
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    """Retorna apenas as FAQs marcadas para exibição no chatbot (máx. 4)."""
    _require_own_tenant(tenant_id, current_user)
    return crud.get_chatbot_faqs(db, tenant_id=current_user.id)


@router_faqs.post("", response_model=FaqResponse, status_code=201)
def create_faq(
    payload: FaqCreate,
    db: Session = Depends(get_db),
    rag = Depends(get_rag),
    current_user: CurrentUser = Depends(get_current_user),
):
    faq = crud.create_faq(db, payload, tenant_id=current_user.id)
    _index_new_faq_or_undo(db, rag, faq, tenant_id=current_user.id)
    return faq


def _faq_index_unavailable() -> HTTPException:
    return HTTPException(
        status_code=503,
        detail="Não foi possível indexar a FAQ no assistente. Tente novamente.",
    )


def _index_new_faq_or_undo(
    db: Session, rag, faq, *, tenant_id: str, unanswered_id: str | None = None,
) -> None:
    """Uma FAQ nova só permanece salva se também entrou no índice vetorial.

    Sem isso, o administrador recebia erro, tentava de novo e duplicava a FAQ.
    """
    try:
        rag.index_faq(faq)
    except Exception as exc:
        emit_event(
            event="rag.index", status="error", stage="faq-create",
            tenant_id=tenant_id, error_code=safe_error_code(exc),
        )
        try:
            crud.undo_faq_creation(
                db, faq.id, tenant_id=tenant_id, unanswered_id=unanswered_id,
            )
        except Exception as undo_exc:
            db.rollback()
            emit_event(
                event="rag.index", status="error", stage="faq-create-undo",
                tenant_id=tenant_id, error_code=safe_error_code(undo_exc),
            )
        raise _faq_index_unavailable() from exc


@router_faqs.put("/{faq_id}", response_model=FaqResponse)
def update_faq(
    faq_id: str,
    payload: FaqUpdate,
    db: Session = Depends(get_db),
    rag = Depends(get_rag),
    current_user: CurrentUser = Depends(get_current_user),
):
    faq = crud.update_faq(db, faq_id, payload, tenant_id=current_user.id)
    if not faq:
        raise HTTPException(status_code=404, detail="FAQ não encontrada.")
    try:
        rag.reindex_faq(faq)
    except Exception as exc:
        # O banco já tem o texto novo e a busca usa sempre o texto do banco;
        # salvar de novo é idempotente e refaz o vetor.
        emit_event(
            event="rag.index", status="error", stage="faq-update",
            tenant_id=current_user.id, error_code=safe_error_code(exc),
        )
        raise HTTPException(
            status_code=503,
            detail="FAQ salva, mas a indexação no assistente falhou. Salve novamente.",
        ) from exc
    return faq


@router_faqs.patch("/{faq_id}/toggle-chatbot", response_model=FaqResponse)
def toggle_chatbot(
    faq_id: str,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    """Ativa ou desativa a exibição da FAQ no chatbot (limite: 4 FAQs ativas)."""
    faq = crud.toggle_faq_chatbot(db, faq_id, tenant_id=current_user.id)
    if faq is None:
        raise HTTPException(status_code=404, detail="FAQ não encontrada.")
    if faq == "limit_exceeded":
        raise HTTPException(status_code=409, detail="Limite máximo de 4 FAQs no chatbot atingido.")
    return faq


@router_faqs.delete("/{faq_id}", status_code=204)
def delete_faq(
    faq_id: str,
    db: Session = Depends(get_db),
    rag = Depends(get_rag),
    current_user: CurrentUser = Depends(get_current_user),
):
    if crud.get_faq(db, faq_id, tenant_id=current_user.id) is None:
        raise HTTPException(status_code=404, detail="FAQ não encontrada.")
    # O vetor sai primeiro: se falhar, nada muda e a exclusão pode ser repetida.
    # Antes, a FAQ saía do banco e o vetor órfão continuava respondendo no chat.
    try:
        rag.delete_document(faq_id, source="faq")
    except Exception as exc:
        emit_event(
            event="rag.index", status="error", stage="faq-delete",
            tenant_id=current_user.id, error_code=safe_error_code(exc),
        )
        raise HTTPException(
            status_code=503,
            detail="Não foi possível remover a FAQ do assistente. Tente novamente.",
        ) from exc
    if not crud.delete_faq(db, faq_id, tenant_id=current_user.id):
        raise HTTPException(status_code=404, detail="FAQ não encontrada.")


# ══════════════════════════════════════════════════════════════════════════════
#  EVENTS  /events
# ══════════════════════════════════════════════════════════════════════════════

@router_events.get("", response_model=list[EventResponse])
def list_events(
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    ensure_onboarding(db, current_user)
    return crud.get_events(db, tenant_id=current_user.id)


@router_events.post("", response_model=EventResponse, status_code=201)
def create_event(
    payload: EventCreate,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    ensure_onboarding(db, current_user)
    return crud.create_event(db, payload, tenant_id=current_user.id)


@router_events.get("/courses", response_model=list[EventCourseResponse])
def list_event_courses(
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    ensure_onboarding(db, current_user)
    return crud.get_event_courses(db, tenant_id=current_user.id)


@router_events.post("/courses", response_model=EventCourseResponse, status_code=201)
def create_event_course(
    payload: EventCourseCreate,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    ensure_onboarding(db, current_user)
    return crud.create_event_course(db, payload, tenant_id=current_user.id)


@router_events.put("/{event_id}", response_model=EventResponse)
def update_event(
    event_id: str,
    payload: EventUpdate,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    try:
        event = crud.update_event(db, event_id, payload, tenant_id=current_user.id)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    if not event:
        raise HTTPException(status_code=404, detail="Evento não encontrado.")
    return event


@router_events.delete("/{event_id}", status_code=204)
def delete_event(
    event_id: str,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    if not crud.delete_event(db, event_id, tenant_id=current_user.id):
        raise HTTPException(status_code=404, detail="Evento não encontrado.")


# ══════════════════════════════════════════════════════════════════════════════
#  CONFIGURAÇÕES  /config
# ══════════════════════════════════════════════════════════════════════════════

@router_config.get("", response_model=ConfigResponse)
def get_config(
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    return ensure_onboarding(db, current_user)


@router_config.get("/public", response_model=ConfigResponse)
def get_public_config(
    tenant_id: str = Query(..., min_length=1),
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    _require_own_tenant(tenant_id, current_user)
    config = crud.get_config(db, tenant_id=current_user.id)
    if not config:
        raise HTTPException(status_code=404, detail="Configuração não encontrada. Crie uma primeiro.")
    return config


@router_config.put("", response_model=ConfigResponse)
def update_config(
    payload: ConfigUpdate,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    ensure_onboarding(db, current_user)
    try:
        config = crud.upsert_config(db, payload, tenant_id=current_user.id)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    invalidate_tenant_config(current_user.id)
    return config


# ══════════════════════════════════════════════════════════════════════════════
#  NÃO RESPONDIDAS  /unanswered
# ══════════════════════════════════════════════════════════════════════════════

@router_unanswered.get("", response_model=list[UnansweredQuestionResponse])
def list_unanswered(
    status: Literal["pending", "review", "ignored"] = Query("pending"),
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    return crud.get_unanswered_questions(db, tenant_id=current_user.id, status=status)


@router_unanswered.post("/{question_id}/ignore", status_code=204)
def ignore_unanswered(
    question_id: str,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    if not crud.ignore_unanswered_question(db, question_id, tenant_id=current_user.id):
        raise HTTPException(status_code=404, detail="Pergunta não encontrada.")


@router_unanswered.post("/{question_id}/approve", status_code=204)
def approve_unanswered(
    question_id: str,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    if not crud.approve_unanswered_question(db, question_id, tenant_id=current_user.id):
        raise HTTPException(status_code=404, detail="Pergunta não encontrada.")


@router_unanswered.post("/{question_id}/restore", status_code=204)
def restore_unanswered(
    question_id: str,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    if not crud.restore_unanswered_question(db, question_id, tenant_id=current_user.id):
        raise HTTPException(status_code=404, detail="Pergunta não encontrada.")


@router_unanswered.delete("/{question_id}", status_code=204)
def delete_unanswered(
    question_id: str,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    """Remove permanentemente uma pergunta da lista de pendentes sem convertê-la."""
    if not crud.delete_unanswered_question(db, question_id, tenant_id=current_user.id):
        raise HTTPException(status_code=404, detail="Pergunta não encontrada.")


@router_unanswered.post("/{question_id}/convert", response_model=FaqResponse, status_code=201)
def convert_to_faq(
    question_id: str,
    payload: ConvertToFaqRequest,
    db: Session = Depends(get_db),
    rag = Depends(get_rag),
    current_user: CurrentUser = Depends(get_current_user),
):
    """Converte uma pergunta não respondida em FAQ oficial e a indexa no RAG."""
    faq = crud.convert_unanswered_to_faq(
        db,
        question_id,
        payload.answer,
        payload.question,
        tenant_id=current_user.id,
    )
    if not faq:
        raise HTTPException(status_code=404, detail="Pergunta não encontrada.")
    _index_new_faq_or_undo(
        db, rag, faq, tenant_id=current_user.id, unanswered_id=question_id,
    )
    return faq

# ══════════════════════════════════════════════════════════════════════════════
#  DASHBOARD  /dashboard
# ══════════════════════════════════════════════════════════════════════════════

@router_dashboard.get("", response_model=DashboardResponse)
def get_dashboard(
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    return crud.get_dashboard_stats(db, tenant_id=current_user.id)


@router_dashboard.get("/rag-metrics", response_model=RagMetricsResponse)
def get_dashboard_rag_metrics(
    days: int = Query(default=30, ge=1, le=90),
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    return get_rag_metrics(
        db,
        tenant_id=current_user.id,
        days=days,
    )


# ══════════════════════════════════════════════════════════════════════════════
#  DOCUMENTOS  /documents
# ══════════════════════════════════════════════════════════════════════════════

def process_stored_document(job_path: Path) -> None:
    # The task receives an identity/path only; original bytes are loaded from disk
    # after acquiring the single ingestion slot, never kept in a pending task.
    DocumentRuntime(processor=process_document).run_job(job_path)


def document_storage() -> DocumentStorage:
    try:
        return DocumentStorage()
    except OSError as exc:
        raise HTTPException(status_code=503, detail="Armazenamento de documentos indisponível.") from exc


@router_document_upload.post(
    "/upload",
    response_model=DocumentResponse,
    status_code=202,
    dependencies=[Depends(enforce_upload_rate_limit)],
)
async def upload_document(
    request: Request,
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    document_type: str | None = Form(None),
    document_number: str | None = Form(None),
    department: str | None = Form(None),
    published_at: str | None = Form(None),
    valid_until: str | None = Form(None),
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    storage = document_storage()
    if storage.draining:
        raise HTTPException(status_code=503, detail="Documentos em manutenção. Tente novamente mais tarde.", headers={"Retry-After": "30"})
    form = await request.form()
    if "tenant_id" in form:
        raise HTTPException(status_code=422, detail="tenant_id não é permitido.")
    uploaded_files = [
        value
        for _, value in form.multi_items()
        if isinstance(value, StarletteUploadFile)
    ]
    if len(uploaded_files) != 1:
        raise HTTPException(
            status_code=400,
            detail="Envie exatamente um arquivo por requisição.",
        )

    def persist_upload():
        # Leitura, hash, consultas e fsync são bloqueantes: rodam no threadpool
        # para não congelar o streaming dos chats no único worker.
        try:
            content = read_limited_bytes(
                file.file,
                max_size_bytes=get_max_document_size_bytes(),
            )
            validated = validate_document_for_tenant(
                db,
                tenant_id=current_user.id,
                filename=file.filename or "",
                mime_type=file.content_type,
                content=content,
            )
            with storage.admission():
                document = create_document(
                    db,
                    tenant_id=current_user.id,
                    data=DocumentCreateData(
                        filename=validated.filename,
                        mime_type=validated.mime_type,
                        size_bytes=validated.size_bytes,
                        sha256=validated.sha256,
                        document_type=_optional_form_text(document_type),
                        document_number=_optional_form_text(document_number),
                        department=_optional_form_text(department),
                        published_at=_optional_form_date(published_at, field_name="published_at"),
                        valid_until=_optional_form_date(valid_until, field_name="valid_until"),
                    ),
                )
                # Durable file and job marker precede the relational commit and HTTP 202.
                # Preserve originals on ambiguous DB commit errors; never discard data
                # that a reconnecting recovery worker might still need.
                job_path = storage.save(
                    tenant_id=current_user.id, document_id=document.id,
                    content=content, digest=validated.sha256,
                )
                db.commit()
                db.refresh(document)
        except DocumentMaintenanceError as exc:
            db.rollback()
            raise HTTPException(status_code=503, detail="Documentos em manutenção. Tente novamente mais tarde.", headers={"Retry-After": "30"}) from exc
        except (DocumentStorageError, OSError) as exc:
            db.rollback()
            emit_event(event="rag.ingestion-api", status="error", stage="original-storage", tenant_id=current_user.id, error_code=safe_error_code(exc))
            raise HTTPException(status_code=503, detail="Não foi possível armazenar o arquivo original.") from exc
        except HTTPException:
            db.rollback()
            raise
        except DocumentTooLargeError as exc:
            db.rollback()
            raise HTTPException(status_code=413, detail=str(exc)) from exc
        except (UnsupportedDocumentTypeError, InvalidDocumentMimeTypeError) as exc:
            db.rollback()
            raise HTTPException(status_code=415, detail=str(exc)) from exc
        except (EmptyDocumentError, InvalidDocumentFilenameError) as exc:
            db.rollback()
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except DuplicateDocumentError as exc:
            db.rollback()
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        except InvalidDocumentConfigurationError as exc:
            db.rollback()
            emit_event(
                event="rag.ingestion-api",
                status="error",
                stage="configuration",
                tenant_id=current_user.id,
                error_code=safe_error_code(exc),
            )
            raise HTTPException(
                status_code=500,
                detail="Configuração inválida do limite de upload.",
            ) from exc
        except DocumentValidationError as exc:
            db.rollback()
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except Exception as exc:
            db.rollback()
            emit_event(
                event="rag.ingestion-api",
                status="error",
                stage="persistence",
                tenant_id=current_user.id,
                error_code=safe_error_code(exc),
            )
            raise HTTPException(
                status_code=500,
                detail="Não foi possível criar o documento.",
            ) from exc

        return document, job_path

    document, job_path = await run_in_threadpool(persist_upload)
    background_tasks.add_task(process_stored_document, job_path)
    return document


@router_documents.get("", response_model=DocumentListResponse)
def list_stored_documents(
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    documents = list_documents(db, tenant_id=current_user.id)
    return DocumentListResponse(documents=documents, total=len(documents))


@router_documents.get("/upload-limits", response_model=DocumentUploadLimitsResponse)
def get_document_upload_limits(
    response: Response,
    current_user: CurrentUser = Depends(get_current_user),
):
    response.headers["Cache-Control"] = "no-store"
    try:
        return DocumentUploadLimitsResponse(max_document_size_bytes=get_max_document_size_bytes())
    except InvalidDocumentConfigurationError as exc:
        raise HTTPException(status_code=500, detail="Configuração inválida do limite de upload.") from exc


@router_documents.get("/{document_id}", response_model=DocumentResponse)
def get_stored_document(
    document_id: str,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    document = get_document(
        db,
        tenant_id=current_user.id,
        document_id=document_id,
    )
    if document is None:
        raise HTTPException(status_code=404, detail="Documento não encontrado.")
    return document


def _content_disposition_attachment(filename: str) -> str:
    """Anexo com nome ASCII seguro e o nome UTF-8 original codificado (RFC 6266)."""
    clean = "".join(char for char in filename if char.isprintable()) or "documento"
    fallback = "".join(
        char if char.isascii() and (char.isalnum() or char in " ._-()") else "_"
        for char in clean
    ).strip() or "documento"
    return f"attachment; filename=\"{fallback}\"; filename*=UTF-8''{quote(clean, safe='')}"


@router_documents.get("/{document_id}/download")
def download_stored_document(
    document_id: str,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    """Devolve o arquivo original exatamente como foi enviado pela própria instituição."""
    document = get_document(
        db,
        tenant_id=current_user.id,
        document_id=document_id,
    )
    if document is None:
        raise HTTPException(status_code=404, detail="Documento não encontrado.")

    storage = document_storage()
    try:
        content = storage.read_original(
            tenant_id=current_user.id,
            document_id=document.id,
            digest=document.sha256,
            size=document.size_bytes,
        )
    except FileNotFoundError as exc:
        # Documentos enviados antes do armazenamento durável não têm original.
        raise HTTPException(
            status_code=404,
            detail="Arquivo original indisponível. Envie o documento novamente.",
        ) from exc
    except (DocumentStorageError, OSError) as exc:
        emit_event(
            event="rag.document-download", status="error", stage="original-read",
            tenant_id=current_user.id, error_code=safe_error_code(exc),
        )
        raise HTTPException(
            status_code=503,
            detail="Não foi possível ler o arquivo original.",
        ) from exc

    emit_event(
        event="rag.document-download", status="success", stage="original-read",
        tenant_id=current_user.id,
    )
    return Response(
        content=content,
        media_type=document.mime_type or "application/octet-stream",
        headers={
            "Content-Disposition": _content_disposition_attachment(document.filename),
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


def _compensate_failed_document_delete(
    db: Session,
    rag,
    *,
    tenant_id: str,
    document_id: str,
    previous_status: str,
    previous_error_message: str | None,
) -> None:
    """Restaura apenas fontes antes ready, sem perder o marcador se falhar."""
    try:
        db.rollback()
        if previous_status != DocumentStatus.READY.value:
            return
        document = get_document(
            db, tenant_id=tenant_id, document_id=document_id, for_update=True,
        )
        # Nao ressuscita vetores de registros removidos por outra tentativa,
        # nem altera um estado que outro processamento ja tenha assumido.
        if document is None or document.status != DocumentStatus.ERROR.value:
            return
        chunks = list_document_chunks(db, tenant_id=tenant_id, document_id=document_id)
        rag.reindex_document_chunks(document, chunks)
        document.status = previous_status
        document.error_message = previous_error_message
        db.commit()
    except Exception as exc:
        try:
            db.rollback()
        except Exception:
            # O marcador ja foi confirmado antes de qualquer remocao vetorial.
            # Nao e necessario conseguir outra escrita para preservar o erro.
            pass
        emit_event(
            event="rag.document-delete", status="error", stage="delete-compensation",
            tenant_id=tenant_id, error_code=safe_error_code(exc),
        )
        raise HTTPException(
            status_code=503,
            detail=(
                "Não foi possível restaurar o documento após a falha na exclusão. "
                "O documento permanece em erro, com os chunks preservados; tente excluir novamente."
            ),
        ) from exc


@router_documents.delete("/{document_id}", status_code=204)
def delete_stored_document(
    document_id: str,
    db: Session = Depends(get_db),
    rag = Depends(get_document_rag),
    current_user: CurrentUser = Depends(get_current_user),
):
    storage = document_storage()
    try:
        # Serialize deletion with ingestion and recovery so an old acknowledgement
        # cannot erase a new durable deletion marker during a crash window.
        with storage.admission(), storage.lock("processing"):
            return _delete_stored_document(document_id, db, rag, current_user, storage)
    except DocumentMaintenanceError as exc:
        raise HTTPException(status_code=503, detail="Documentos em manutenção. Tente novamente mais tarde.", headers={"Retry-After": "30"}) from exc
    except (DocumentStorageError, OSError) as exc:
        raise HTTPException(status_code=503, detail="Não foi possível atualizar o armazenamento do documento.") from exc


def _delete_stored_document(document_id, db, rag, current_user, storage):
    document = get_document(
        db,
        tenant_id=current_user.id,
        document_id=document_id,
        for_update=True,
    )
    if document is None:
        raise HTTPException(status_code=404, detail="Documento não encontrado.")

    if document.status in {
        DocumentStatus.PENDING.value,
        DocumentStatus.PROCESSING.value,
    }:
        raise HTTPException(
            status_code=409,
            detail="Documento pendente ou em processamento não pode ser excluído.",
        )

    previous_status = document.status
    previous_error_message = document.error_message
    # PGVector confirma suas proprias transacoes. Persistir este marcador antes
    # da remocao evita deixar um ready sem vetores se a compensacao ou o banco
    # falharem depois. DELETE de error continua sendo uma recuperacao idempotente.
    document.status = DocumentStatus.ERROR.value
    recovery_message = "Exclusão não concluída; tente excluir novamente. Documento e chunks preservados."
    if previous_error_message and previous_error_message.startswith(recovery_message):
        document.error_message = previous_error_message
    else:
        previous_error = f" Erro anterior: {previous_error_message}" if previous_error_message else ""
        document.error_message = (recovery_message + previous_error)[:1000]
    try:
        db.commit()
    except Exception as exc:
        db.rollback()
        emit_event(
            event="rag.document-delete", status="error", stage="delete-prepare",
            tenant_id=current_user.id, error_code=safe_error_code(exc),
        )
        raise HTTPException(
            status_code=500, detail="Não foi possível preparar a exclusão do documento.",
        ) from exc

    # O commit libera o lock. Resolve novamente antes de tocar os vetores.
    document = get_document(
        db, tenant_id=current_user.id, document_id=document_id, for_update=True,
    )
    if document is None:
        raise HTTPException(status_code=404, detail="Documento não encontrado.")
    if document.status in {DocumentStatus.PENDING.value, DocumentStatus.PROCESSING.value}:
        raise HTTPException(
            status_code=409,
            detail="Documento pendente ou em processamento não pode ser excluído.",
        )
    if document.status != DocumentStatus.ERROR.value:
        # Outra tentativa pode ter compensado e restaurado ready entre o
        # commit do marcador e este lock. Nao remove vetores sem o marcador.
        raise HTTPException(
            status_code=409,
            detail="O estado do documento mudou durante a exclusão; tente novamente.",
        )
    # Leave a durable cleanup marker before the relational deletion. Recovery
    # removes originals only after confirming that the database row is gone.
    storage.write_job(current_user.id, document_id, action="delete")
    chunks = list_document_chunks(
        db,
        tenant_id=current_user.id,
        document_id=document_id,
    )
    try:
        rag.delete_document_chunks(document, chunks)
    except Exception as exc:
        emit_event(
            event="rag.document-delete",
            status="error",
            stage="vector-delete",
            tenant_id=current_user.id,
            counts={"persisted_chunks": len(chunks)},
            error_code=safe_error_code(exc),
        )
        _compensate_failed_document_delete(
            db, rag, tenant_id=current_user.id, document_id=document_id,
            previous_status=previous_status, previous_error_message=previous_error_message,
        )
        raise HTTPException(
            status_code=503,
            detail="Não foi possível excluir os vetores do documento.",
        ) from exc

    try:
        deleted = delete_document_record(
            db,
            tenant_id=current_user.id,
            document_id=document_id,
        )
        if not deleted:
            db.rollback()
            raise HTTPException(status_code=404, detail="Documento não encontrado.")
        db.commit()
    except DocumentDeletionBlockedError as exc:
        _compensate_failed_document_delete(
            db, rag, tenant_id=current_user.id, document_id=document_id,
            previous_status=previous_status, previous_error_message=previous_error_message,
        )
        raise HTTPException(
            status_code=409,
            detail="Documento pendente ou em processamento não pode ser excluído.",
        ) from exc
    except HTTPException:
        _compensate_failed_document_delete(
            db, rag, tenant_id=current_user.id, document_id=document_id,
            previous_status=previous_status, previous_error_message=previous_error_message,
        )
        raise
    except Exception as exc:
        emit_event(
            event="rag.document-delete",
            status="error",
            stage="relational-delete",
            tenant_id=current_user.id,
            counts={"persisted_chunks": len(chunks)},
            error_code=safe_error_code(exc),
        )
        _compensate_failed_document_delete(
            db, rag, tenant_id=current_user.id, document_id=document_id,
            previous_status=previous_status, previous_error_message=previous_error_message,
        )
        raise HTTPException(
            status_code=500,
            detail="Não foi possível excluir o documento.",
        ) from exc

    storage.delete(current_user.id, document_id)


# ══════════════════════════════════════════════════════════════════════════════
#  FEEDBACK  /feedback
# ══════════════════════════════════════════════════════════════════════════════

@router_feedback.post(
    "", response_model=FeedbackResponse, status_code=201,
    dependencies=[Depends(enforce_public_feedback_rate_limit)],
    deprecated=True,
)
def save_response_feedback(
    payload: FeedbackRequest,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    """Rota legada do painel: avaliações do teste do administrador não são gravadas.

    O dashboard mede só o atendimento real; visitantes avaliam pelo portal em
    ``POST /public/{public_slug}/feedback``.
    """
    _require_own_tenant(payload.tenant_id, current_user)
    return FeedbackResponse(saved=False, helpful=payload.helpful)

# ─── Health Check ─────────────────────────────────────────────────────────────

@router_system.get("/health")
def health():
    return {"status": "ok", "service": "EchoMind API"}


@router_system.get("/ready")
def ready(response: Response, db: Session = Depends(get_db)):
    """Prontidão: confirma que o banco responde. Não chama a Groq para não gastar cota.

    ``/health`` continua sendo só liveness do processo, usado pelo Docker.
    """
    try:
        db.execute(text("SELECT 1"))
    except Exception as exc:
        emit_event(event="system.readiness", status="error", stage="database", error_code=safe_error_code(exc))
        response.status_code = 503
        return {"status": "unavailable", "checks": {"database": "error"}}
    return {"status": "ok", "checks": {"database": "ok"}}

app.include_router(router_auth)
app.include_router(router_chat)
app.include_router(router_faqs)
app.include_router(router_events)
app.include_router(router_config)
app.include_router(router_unanswered)
app.include_router(router_dashboard)
app.include_router(router_documents)
app.include_router(router_document_upload)
app.include_router(router_feedback)
app.include_router(router_public)
app.include_router(router_campuses)
app.include_router(router_public_geo)
app.include_router(router_system)
