"""
database.py – Conexão SQLAlchemy + pgvector
Modelos ORM para todas as entidades do EchoMind.
"""

import os
import uuid
from datetime import datetime, timezone

from sqlalchemy import (
    create_engine, BigInteger, Column, String, Boolean, Text, LargeBinary,
    CheckConstraint, Date, DateTime, Float, ForeignKey, ForeignKeyConstraint, Index, Integer,
    UniqueConstraint, false, text,
)
from sqlalchemy.orm import declarative_base, deferred, relationship, sessionmaker
from .runtime_config import load_runtime_environment

# ─── Conexão ─────────────────────────────────────────────────────────────────

load_runtime_environment()

DATABASE_URL = os.getenv("DATABASE_URL")
if not DATABASE_URL:
    raise RuntimeError(
        "DATABASE_URL não configurada. Defina no .env com a connection string do Supabase."
    )

if DATABASE_URL.startswith("postgresql") and "sslmode" not in DATABASE_URL:
    DATABASE_URL += "?sslmode=require" if "?" not in DATABASE_URL else "&sslmode=require"

engine_options = {"pool_pre_ping": True}
if not DATABASE_URL.startswith("sqlite"):
    engine_options.update(pool_size=10, max_overflow=20)

engine = create_engine(DATABASE_URL, **engine_options)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()

def utc_now() -> datetime:
    return datetime.now(timezone.utc)


# ─── Dependency ──────────────────────────────────────────────────────────────

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


# ══════════════════════════════════════════════════════════════════════════════
#  MODELOS ORM
# ══════════════════════════════════════════════════════════════════════════════

def new_uuid() -> str:
    return str(uuid.uuid4())


class Faq(Base):
    """Perguntas frequentes com resposta oficial."""
    __tablename__ = "faqs"

    id           = Column(String, primary_key=True, default=new_uuid)
    tenant_id    = Column(String, nullable=False, index=True)
    question     = Column(Text, nullable=False)
    answer       = Column(Text, nullable=False)
    show_in_chatbot = Column(Boolean, default=False, nullable=False)
    total_consults = Column(Integer, default=0, nullable=False)
    positive_feedback = Column(Integer, default=0, nullable=False)
    negative_feedback = Column(Integer, default=0, nullable=False)
    created_at   = Column(DateTime, default=utc_now, nullable=False)
    updated_at   = Column(DateTime, default=utc_now, onupdate=utc_now)


class EventCourse(Base):
    """Catálogo de cursos disponíveis para classificar eventos do tenant."""
    __tablename__ = "event_courses"
    __table_args__ = (
        UniqueConstraint("tenant_id", "name", name="uq_event_courses_tenant_name"),
        Index("ix_event_courses_tenant_name", "tenant_id", "name"),
    )

    id         = Column(String, primary_key=True, default=new_uuid)
    tenant_id  = Column(String, nullable=False)
    name       = Column(String(200), nullable=False)
    created_at = Column(DateTime, default=utc_now, nullable=False)
    updated_at = Column(DateTime, default=utc_now, onupdate=utc_now, nullable=False)


class CompanyEvent(Base):
    """Eventos e datas institucionais."""
    __tablename__ = "events"
    __table_args__ = (
        Index("ix_events_tenant_end_date", "tenant_id", "event_end_date"),
    )

    id          = Column(String, primary_key=True, default=new_uuid)
    tenant_id   = Column(String, nullable=False, index=True)
    title       = Column(Text, nullable=False)
    event_date  = Column(String, nullable=False)   # formato: YYYY-MM-DD
    event_end_date = Column(String, nullable=False)  # formato: YYYY-MM-DD
    event_type  = Column(String, nullable=False)
    course      = Column(String(200), nullable=False, default="Geral")
    description = Column(Text, nullable=True)
    location    = Column(String(300), nullable=False, default="Local a definir")
    image_url   = Column(String(2000), nullable=True)
    link_url    = Column(String(2000), nullable=True)
    created_at  = Column(DateTime, default=utc_now, nullable=False)
    updated_at  = Column(DateTime, default=utc_now, onupdate=utc_now)


class CampusModel(Base):
    """Maquete publicada no portal e a única instituição que pode usá-la."""

    __tablename__ = "campus_models"
    __table_args__ = (
        UniqueConstraint("key", "tenant_id", name="uq_campus_models_key_tenant"),
    )

    key = Column(String(80), primary_key=True)
    tenant_id = Column(String, nullable=False)
    created_at = Column(DateTime, default=utc_now, nullable=False)


class Campus(Base):
    """Mapa geográfico de um campus pertencente a uma instituição."""

    __tablename__ = "campuses"
    __table_args__ = (
        UniqueConstraint("id", "tenant_id", name="uq_campuses_id_tenant"),
        ForeignKeyConstraint(
            ["model_key", "tenant_id"], ["campus_models.key", "campus_models.tenant_id"],
            name="fk_campuses_model_owner", ondelete="RESTRICT",
        ),
        UniqueConstraint("tenant_id", "name", name="uq_campuses_tenant_name"),
        CheckConstraint("center_lat BETWEEN -90 AND 90", name="ck_campuses_lat"),
        CheckConstraint("center_lng BETWEEN -180 AND 180", name="ck_campuses_lng"),
        CheckConstraint("zoom BETWEEN 1 AND 22", name="ck_campuses_zoom"),
        Index("ix_campuses_tenant_active", "tenant_id", "active"),
    )

    id = Column(String, primary_key=True, default=new_uuid)
    tenant_id = Column(String, nullable=False)
    name = Column(String(200), nullable=False)
    description = Column(Text, nullable=True)
    model_key = Column(String(80), nullable=True)
    model_defaults_applied = Column(Boolean, nullable=False, default=False, server_default=false())
    center_lat = Column(Float, nullable=False)
    center_lng = Column(Float, nullable=False)
    zoom = Column(Integer, nullable=False, default=17)
    active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime, default=utc_now, nullable=False)
    updated_at = Column(DateTime, default=utc_now, onupdate=utc_now, nullable=False)


class CampusBuilding(Base):
    """Bloco e sua posição no guia visual; vínculos de rotas são legados."""

    __tablename__ = "campus_buildings"
    __table_args__ = (
        UniqueConstraint("id", "tenant_id", "campus_id", name="uq_campus_buildings_identity"),
        UniqueConstraint("public_code", name="uq_campus_buildings_public_code"),
        UniqueConstraint("tenant_id", "campus_id", "name", name="uq_campus_buildings_name"),
        ForeignKeyConstraint(
            ["campus_id", "tenant_id"], ["campuses.id", "campuses.tenant_id"],
            name="fk_campus_buildings_campus", ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["entrance_node_id", "tenant_id", "campus_id"],
            ["campus_path_nodes.id", "campus_path_nodes.tenant_id", "campus_path_nodes.campus_id"],
            name="fk_campus_buildings_entrance_node", ondelete="RESTRICT",
        ),
        UniqueConstraint("tenant_id", "campus_id", "model_destination_id", name="uq_campus_buildings_model_destination"),
        CheckConstraint("entrance_lat BETWEEN -90 AND 90", name="ck_campus_buildings_lat"),
        CheckConstraint("access_status IN ('confirmed', 'unconfirmed')", name="ck_campus_buildings_access_status"),
        CheckConstraint("entrance_lng BETWEEN -180 AND 180", name="ck_campus_buildings_lng"),
        Index("ix_campus_buildings_tenant_campus_active", "tenant_id", "campus_id", "active"),
    )

    id = Column(String, primary_key=True, default=new_uuid)
    tenant_id = Column(String, nullable=False)
    campus_id = Column(String, nullable=False)
    name = Column(String(200), nullable=False)
    description = Column(Text, nullable=True)
    category = Column(String(100), nullable=False, default="predio")
    model_destination_id = Column(String(80), nullable=True)
    # Referência de acesso da ficha da maquete; nulos mantêm o texto e o status da maquete.
    access_status = Column(String(20), nullable=True)
    access_description = Column(Text, nullable=True)
    entrance_lat = Column(Float, nullable=False)
    entrance_lng = Column(Float, nullable=False)
    entrance_node_id = Column(String, nullable=True)
    public_code = Column(String(36), nullable=False, default=new_uuid)
    active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime, default=utc_now, nullable=False)
    updated_at = Column(DateTime, default=utc_now, onupdate=utc_now, nullable=False)


class CampusSpace(Base):
    """Espaço no interior de um prédio, descrito por piso e tipo."""

    __tablename__ = "campus_spaces"
    __table_args__ = (
        UniqueConstraint("id", "tenant_id", "campus_id", name="uq_campus_spaces_identity"),
        UniqueConstraint("public_code", name="uq_campus_spaces_public_code"),
        UniqueConstraint("tenant_id", "campus_id", "building_id", "name", name="uq_campus_spaces_name"),
        ForeignKeyConstraint(
            ["campus_id", "tenant_id"], ["campuses.id", "campuses.tenant_id"],
            name="fk_campus_spaces_campus", ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["building_id", "tenant_id", "campus_id"],
            ["campus_buildings.id", "campus_buildings.tenant_id", "campus_buildings.campus_id"],
            name="fk_campus_spaces_building", ondelete="RESTRICT",
        ),
        Index("ix_campus_spaces_tenant_building_active", "tenant_id", "building_id", "active"),
    )

    id = Column(String, primary_key=True, default=new_uuid)
    tenant_id = Column(String, nullable=False)
    campus_id = Column(String, nullable=False)
    building_id = Column(String, nullable=False)
    name = Column(String(200), nullable=False)
    kind = Column(String(100), nullable=False, default="outro")
    floor = Column(String(50), nullable=True)
    description = Column(Text, nullable=True)
    public_code = Column(String(36), nullable=False, default=new_uuid)
    active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime, default=utc_now, nullable=False)
    updated_at = Column(DateTime, default=utc_now, onupdate=utc_now, nullable=False)


class CampusLandmark(Base):
    """Referência visual posicionada livremente dentro de um campus."""

    __tablename__ = "campus_landmarks"
    __table_args__ = (
        UniqueConstraint("id", "tenant_id", "campus_id", name="uq_campus_landmarks_identity"),
        UniqueConstraint("public_code", name="uq_campus_landmarks_public_code"),
        UniqueConstraint("tenant_id", "campus_id", "name", name="uq_campus_landmarks_name"),
        ForeignKeyConstraint(
            ["campus_id", "tenant_id"], ["campuses.id", "campuses.tenant_id"],
            name="fk_campus_landmarks_campus", ondelete="RESTRICT",
        ),
        CheckConstraint("lat BETWEEN -90 AND 90", name="ck_campus_landmarks_lat"),
        CheckConstraint("lng BETWEEN -180 AND 180", name="ck_campus_landmarks_lng"),
        Index("ix_campus_landmarks_tenant_campus_active", "tenant_id", "campus_id", "active"),
    )

    id = Column(String, primary_key=True, default=new_uuid)
    tenant_id = Column(String, nullable=False)
    campus_id = Column(String, nullable=False)
    public_code = Column(String(36), nullable=False, default=new_uuid)
    name = Column(String(200), nullable=False)
    description = Column(Text, nullable=True)
    lat = Column(Float, nullable=False)
    lng = Column(Float, nullable=False)
    active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime, default=utc_now, nullable=False)
    updated_at = Column(DateTime, default=utc_now, onupdate=utc_now, nullable=False)


class CampusPlacePhoto(Base):
    """Imagem e metadados persistidos na mesma transação do cadastro do local."""

    __tablename__ = "campus_place_photos"
    __table_args__ = (
        ForeignKeyConstraint(
            ["building_id", "tenant_id", "campus_id"],
            ["campus_buildings.id", "campus_buildings.tenant_id", "campus_buildings.campus_id"],
            name="fk_campus_photos_building", ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["space_id", "tenant_id", "campus_id"],
            ["campus_spaces.id", "campus_spaces.tenant_id", "campus_spaces.campus_id"],
            name="fk_campus_photos_space", ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["landmark_id", "tenant_id", "campus_id"],
            ["campus_landmarks.id", "campus_landmarks.tenant_id", "campus_landmarks.campus_id"],
            name="fk_campus_photos_landmark", ondelete="CASCADE",
        ),
        CheckConstraint(
            "(CASE WHEN building_id IS NOT NULL THEN 1 ELSE 0 END + "
            "CASE WHEN space_id IS NOT NULL THEN 1 ELSE 0 END + "
            "CASE WHEN landmark_id IS NOT NULL THEN 1 ELSE 0 END) = 1",
            name="ck_campus_photos_one_place",
        ),
        CheckConstraint("size_bytes > 0 AND size_bytes <= 5242880", name="ck_campus_photos_size"),
        CheckConstraint("sort_order >= 0", name="ck_campus_photos_order"),
        UniqueConstraint("building_id", "sha256", name="uq_campus_photos_building_digest"),
        UniqueConstraint("space_id", "sha256", name="uq_campus_photos_space_digest"),
        UniqueConstraint("landmark_id", "sha256", name="uq_campus_photos_landmark_digest"),
        Index("ix_campus_photos_tenant_campus", "tenant_id", "campus_id"),
    )

    id = Column(String, primary_key=True, default=new_uuid)
    tenant_id = Column(String, nullable=False)
    campus_id = Column(String, nullable=False)
    building_id = Column(String, nullable=True)
    space_id = Column(String, nullable=True)
    landmark_id = Column(String, nullable=True)
    caption = Column(String(300), nullable=True)
    sort_order = Column(Integer, nullable=False, default=0)
    mime_type = Column(String(30), nullable=False)
    sha256 = Column(String(64), nullable=False)
    size_bytes = Column(Integer, nullable=False)
    content = deferred(Column(LargeBinary, nullable=False))
    created_at = Column(DateTime, default=utc_now, nullable=False)


class CampusPathNode(Base):
    """Vértice de uma rede de caminhos para pedestres em um campus."""

    __tablename__ = "campus_path_nodes"
    __table_args__ = (
        UniqueConstraint("id", "tenant_id", "campus_id", name="uq_campus_path_nodes_identity"),
        ForeignKeyConstraint(
            ["campus_id", "tenant_id"], ["campuses.id", "campuses.tenant_id"],
            name="fk_campus_path_nodes_campus", ondelete="RESTRICT",
        ),
        CheckConstraint("lat BETWEEN -90 AND 90", name="ck_campus_path_nodes_lat"),
        CheckConstraint("lng BETWEEN -180 AND 180", name="ck_campus_path_nodes_lng"),
        Index("ix_campus_path_nodes_tenant_campus", "tenant_id", "campus_id"),
    )

    id = Column(String, primary_key=True, default=new_uuid)
    tenant_id = Column(String, nullable=False)
    campus_id = Column(String, nullable=False)
    lat = Column(Float, nullable=False)
    lng = Column(Float, nullable=False)
    label = Column(String(200), nullable=True)
    created_at = Column(DateTime, default=utc_now, nullable=False)
    updated_at = Column(DateTime, default=utc_now, onupdate=utc_now, nullable=False)


class CampusPathEdge(Base):
    """Trecho bidirecional entre nós; acessibilidade pode ser filtrada na rota."""

    __tablename__ = "campus_path_edges"
    __table_args__ = (
        UniqueConstraint("tenant_id", "campus_id", "from_node_id", "to_node_id", name="uq_campus_path_edges_pair"),
        ForeignKeyConstraint(
            ["campus_id", "tenant_id"], ["campuses.id", "campuses.tenant_id"],
            name="fk_campus_path_edges_campus", ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["from_node_id", "tenant_id", "campus_id"],
            ["campus_path_nodes.id", "campus_path_nodes.tenant_id", "campus_path_nodes.campus_id"],
            name="fk_campus_path_edges_from", ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["to_node_id", "tenant_id", "campus_id"],
            ["campus_path_nodes.id", "campus_path_nodes.tenant_id", "campus_path_nodes.campus_id"],
            name="fk_campus_path_edges_to", ondelete="RESTRICT",
        ),
        CheckConstraint("from_node_id < to_node_id", name="ck_campus_path_edges_order"),
        CheckConstraint("distance_m IS NULL OR distance_m > 0", name="ck_campus_path_edges_distance"),
        Index("ix_campus_path_edges_tenant_campus_active", "tenant_id", "campus_id", "active"),
    )

    id = Column(String, primary_key=True, default=new_uuid)
    tenant_id = Column(String, nullable=False)
    campus_id = Column(String, nullable=False)
    from_node_id = Column(String, nullable=False)
    to_node_id = Column(String, nullable=False)
    distance_m = Column(Float, nullable=True)
    accessible = Column(Boolean, nullable=False, default=True)
    active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime, default=utc_now, nullable=False)
    updated_at = Column(DateTime, default=utc_now, onupdate=utc_now, nullable=False)


class Config(Base):
    """Configurações da instituição (singleton – um registro por instalação)."""
    __tablename__ = "config"
    __table_args__ = (
        UniqueConstraint("public_slug", name="uq_config_public_slug"),
        Index("uq_config_tenant_id", "tenant_id", unique=True),
        CheckConstraint(
            "length(public_slug) BETWEEN 3 AND 100",
            name="ck_config_public_slug_length",
        ),
    )

    id              = Column(String, primary_key=True, default=new_uuid)
    tenant_id       = Column(String, nullable=False, index=True)
    public_slug     = Column(String(100), nullable=False)
    company_name    = Column(String, nullable=False, default="EchoMind Institution")
    description     = Column(Text, nullable=True)
    tone_of_voice   = Column(String, default="profissional e cordial")
    chat_voice_gender = Column(String, default="feminina")
    website         = Column(String, nullable=True)
    phone           = Column(String, nullable=True)
    address         = Column(Text, nullable=True)
    business_hours  = Column(String, nullable=True)
    privacy_controller = Column(String(200), nullable=True)
    privacy_email = Column(String(320), nullable=True)
    privacy_purpose = Column(String(1000), nullable=True)
    privacy_legal_basis = Column(String(1000), nullable=True)
    # As colunas chat_retention_days e chat_retention_enabled (0024) continuam no
    # banco para permitir rollback, mas não são mais lidas: o prazo vem de
    # CHAT_HISTORY_RETENTION_DAYS. Remover numa migração futura, revisada no rollout.
    updated_at      = Column(DateTime, default=utc_now, onupdate=utc_now)

    @property
    def privacy_ready(self) -> bool:
        return bool(
            self.privacy_controller and self.privacy_email and self.privacy_purpose
            and self.privacy_legal_basis
        )


class Interaction(Base):
    """
    Histórico completo de interações – base para o Dashboard e
    para detectar perguntas não respondidas.
    """
    __tablename__ = "interactions"

    id          = Column(String, primary_key=True, default=new_uuid)
    tenant_id   = Column(String, nullable=False, index=True)
    question    = Column(Text, nullable=False)
    answer      = Column(Text, nullable=True)
    was_answered = Column(Boolean, default=True, nullable=False)
    feedback_helpful = Column(Boolean, nullable=True)
    asked_at    = Column(DateTime, default=utc_now, nullable=False)
    unanswered_token_hash = Column(String(64), nullable=True)
    unanswered_submitted_at = Column(DateTime, nullable=True)

    __table_args__ = (
        Index("ix_interactions_unanswered_token_hash", "unanswered_token_hash", unique=True),
    )


class UnansweredQuestion(Base):
    """
    Agregação de perguntas que a IA não conseguiu responder
    com base suficiente (baixo score de similaridade no retriever).
    """
    __tablename__ = "unanswered_questions"

    id                  = Column(String, primary_key=True, default=new_uuid)
    tenant_id           = Column(String, nullable=False, index=True)
    canonical_question  = Column(Text, nullable=False)   # versão "representativa"
    count               = Column(Integer, default=1, nullable=False)
    first_asked         = Column(DateTime, default=utc_now, nullable=False)
    last_asked          = Column(DateTime, default=utc_now, nullable=False)
    # variações detectadas (JSON list serializado como texto)
    similar_questions   = Column(Text, default="[]")     # JSON array de strings
    converted           = Column(Boolean, default=False) # True após virar FAQ
    triage_status       = Column(String(16), default="pending", server_default="pending", nullable=False)
    triage_reason       = Column(String(40), nullable=True)
    fingerprint         = Column(String(64), nullable=True)

    __table_args__ = (
        CheckConstraint(
            "triage_status IN ('pending', 'review', 'ignored')",
            name="ck_unanswered_triage_status",
        ),
        Index("ix_unanswered_tenant_fingerprint", "tenant_id", "fingerprint"),
    )


class UnansweredSuppression(Base):
    """Impressão normalizada de pergunta ignorada, sempre isolada por tenant."""

    __tablename__ = "unanswered_suppressions"

    tenant_id = Column(String, primary_key=True)
    fingerprint = Column(String(64), primary_key=True)
    question_id = Column(String, primary_key=True)
    created_at = Column(DateTime, default=utc_now, nullable=False)

    __table_args__ = (
        Index("ix_unanswered_suppressions_tenant_question", "tenant_id", "question_id"),
    )


class Document(Base):
    """Estado e metadados auditaveis de um documento por tenant."""

    __tablename__ = "documents"
    __table_args__ = (
        UniqueConstraint(
            "id",
            "tenant_id",
            name="uq_documents_id_tenant_id",
        ),
        CheckConstraint(
            "status IN ('pending', 'processing', 'ready', 'error')",
            name="ck_documents_status",
        ),
        CheckConstraint("size_bytes > 0", name="ck_documents_size_bytes_positive"),
        CheckConstraint("length(sha256) = 64", name="ck_documents_sha256_length"),
        CheckConstraint("chunk_count >= 0", name="ck_documents_chunk_count_nonnegative"),
        Index("ix_documents_tenant_status", "tenant_id", "status"),
        Index("ix_documents_tenant_sha256", "tenant_id", "sha256"),
        Index(
            "uq_documents_active_tenant_sha256", "tenant_id", "sha256",
            unique=True,
            postgresql_where=text("status IN ('pending', 'processing', 'ready')"),
            sqlite_where=text("status IN ('pending', 'processing', 'ready')"),
        ),
        Index("ix_documents_tenant_created_at", "tenant_id", "created_at"),
    )

    id              = Column(String, primary_key=True, default=new_uuid)
    tenant_id       = Column(String, nullable=False, index=True)
    filename        = Column(String, nullable=False)
    mime_type       = Column(String, nullable=False)
    size_bytes      = Column(Integer, nullable=False)
    sha256          = Column(String, nullable=False)
    status          = Column(String, default="pending", nullable=False)
    chunk_count     = Column(Integer, default=0, nullable=False)
    document_type   = Column(String, nullable=True)
    document_number = Column(String, nullable=True)
    department      = Column(String, nullable=True)
    published_at    = Column(Date, nullable=True)
    valid_until     = Column(Date, nullable=True)
    error_message   = Column(Text, nullable=True)
    created_at      = Column(DateTime, default=utc_now, nullable=False)
    updated_at      = Column(DateTime, default=utc_now, onupdate=utc_now, nullable=False)
    processed_at    = Column(DateTime, nullable=True)

    chunks = relationship(
        "DocumentChunk",
        back_populates="document",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="DocumentChunk.chunk_index",
    )
    chunk_parents = relationship(
        "DocumentChunkParent",
        back_populates="document",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="DocumentChunkParent.parent_index",
    )


class DocumentChunkParent(Base):
    """Contexto maior persistido; seus children continuam sendo os vetores."""

    __tablename__ = "document_chunk_parents"
    __table_args__ = (
        UniqueConstraint(
            "id",
            "tenant_id",
            "document_id",
            name="uq_document_chunk_parents_id_tenant_document",
        ),
        UniqueConstraint(
            "document_id",
            "parent_index",
            name="uq_document_chunk_parents_document_id_parent_index",
        ),
        CheckConstraint(
            "parent_index >= 0",
            name="ck_document_chunk_parents_parent_index_nonnegative",
        ),
        CheckConstraint(
            "page_start IS NULL OR page_start > 0",
            name="ck_document_chunk_parents_page_start_positive",
        ),
        CheckConstraint(
            "page_end IS NULL OR page_end > 0",
            name="ck_document_chunk_parents_page_end_positive",
        ),
        CheckConstraint(
            "page_start IS NULL OR page_end IS NULL OR page_end >= page_start",
            name="ck_document_chunk_parents_page_range",
        ),
        Index("ix_document_chunk_parents_tenant_document", "tenant_id", "document_id"),
    )

    id            = Column(String, primary_key=True)
    tenant_id     = Column(String, nullable=False, index=True)
    document_id   = Column(
        String,
        ForeignKey(
            "documents.id",
            name="fk_document_chunk_parents_document_id_documents",
            ondelete="CASCADE",
        ),
        nullable=False,
        index=True,
    )
    parent_index  = Column(Integer, nullable=False)
    content       = Column(Text, nullable=False)
    page_start    = Column(Integer, nullable=True)
    page_end      = Column(Integer, nullable=True)
    section_title = Column(String, nullable=True)
    created_at    = Column(DateTime, default=utc_now, nullable=False)

    document = relationship("Document", back_populates="chunk_parents")
    children = relationship("DocumentChunk", back_populates="parent")


class DocumentChunk(Base):
    """Trecho textual ordenado e rastreavel de um documento."""

    __tablename__ = "document_chunks"
    __table_args__ = (
        UniqueConstraint(
            "document_id",
            "chunk_index",
            name="uq_document_chunks_document_id_chunk_index",
        ),
        CheckConstraint(
            "chunk_index >= 0",
            name="ck_document_chunks_chunk_index_nonnegative",
        ),
        CheckConstraint(
            "page_start IS NULL OR page_start > 0",
            name="ck_document_chunks_page_start_positive",
        ),
        CheckConstraint(
            "page_end IS NULL OR page_end > 0",
            name="ck_document_chunks_page_end_positive",
        ),
        CheckConstraint(
            "page_start IS NULL OR page_end IS NULL OR page_end >= page_start",
            name="ck_document_chunks_page_range",
        ),
    )

    id            = Column(String, primary_key=True, default=new_uuid)
    tenant_id     = Column(String, nullable=False, index=True)
    document_id   = Column(
        String,
        ForeignKey(
            "documents.id",
            name="fk_document_chunks_document_id_documents",
            ondelete="CASCADE",
        ),
        nullable=False,
        index=True,
    )
    parent_id     = Column(
        String,
        ForeignKey(
            "document_chunk_parents.id",
            name="fk_document_chunks_parent_id_document_chunk_parents",
            ondelete="SET NULL",
        ),
        nullable=True,
        index=True,
    )
    chunk_index   = Column(Integer, nullable=False)
    content       = Column(Text, nullable=False)
    page_start    = Column(Integer, nullable=True)
    page_end      = Column(Integer, nullable=True)
    section_title = Column(String, nullable=True)
    created_at    = Column(DateTime, default=utc_now, nullable=False)

    document = relationship("Document", back_populates="chunks")
    parent = relationship("DocumentChunkParent", back_populates="children")


class ChatMetricDaily(Base):
    """Contagens de atendimento por instituição e dia em UTC, sem texto do chat."""

    __tablename__ = "chat_metric_daily"
    __table_args__ = (
        CheckConstraint(
            "question_count >= 0 AND positive_feedback_count >= 0 AND negative_feedback_count >= 0",
            name="ck_chat_metric_daily_counts_nonnegative",
        ),
        Index("ix_chat_metric_daily_metric_date", "metric_date"),
    )

    tenant_id = Column(String, primary_key=True)
    metric_date = Column(Date, primary_key=True)
    question_count = Column(BigInteger, nullable=False, server_default="0")
    positive_feedback_count = Column(BigInteger, nullable=False, server_default="0")
    negative_feedback_count = Column(BigInteger, nullable=False, server_default="0")


class RagMetricDaily(Base):
    """Agregados operacionais diarios do RAG, sem conteudo livre."""

    __tablename__ = "rag_metric_daily"
    __table_args__ = (
        CheckConstraint(
            "chat_success >= 0 AND chat_error >= 0 "
            "AND retrieval_success >= 0 AND retrieval_error >= 0 "
            "AND retrieved_results >= 0 AND unanswered >= 0 "
            "AND ingestion_success >= 0 AND ingestion_error >= 0 "
            "AND source_faq >= 0 AND source_event >= 0 "
            "AND source_document_chunk >= 0 "
            "AND source_document_parent >= 0 AND source_other >= 0",
            name="ck_rag_metric_daily_counts_nonnegative",
        ),
        CheckConstraint(
            "retrieval_duration_ms >= 0 AND ingestion_duration_ms >= 0",
            name="ck_rag_metric_daily_durations_nonnegative",
        ),
        Index("ix_rag_metric_daily_metric_date", "metric_date"),
    )

    tenant_id                 = Column(String, primary_key=True)
    metric_date               = Column(Date, primary_key=True)
    chat_success              = Column(Integer, default=0, nullable=False)
    chat_error                = Column(Integer, default=0, nullable=False)
    retrieval_success         = Column(Integer, default=0, nullable=False)
    retrieval_error           = Column(Integer, default=0, nullable=False)
    retrieval_duration_ms     = Column(Float, default=0.0, nullable=False)
    retrieved_results         = Column(Integer, default=0, nullable=False)
    unanswered                = Column(Integer, default=0, nullable=False)
    ingestion_success         = Column(Integer, default=0, nullable=False)
    ingestion_error           = Column(Integer, default=0, nullable=False)
    ingestion_duration_ms     = Column(Float, default=0.0, nullable=False)
    source_faq                = Column(Integer, default=0, nullable=False)
    source_event              = Column(Integer, default=0, nullable=False)
    source_document_chunk     = Column(Integer, default=0, nullable=False)
    source_document_parent    = Column(Integer, default=0, nullable=False)
    source_other              = Column(Integer, default=0, nullable=False)
    created_at                = Column(DateTime, default=utc_now, nullable=False)
    updated_at                = Column(
        DateTime,
        default=utc_now,
        onupdate=utc_now,
        nullable=False,
    )

