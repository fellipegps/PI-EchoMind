"""Busca lexical sem acentos: configuração pt_unaccent e índices GIN refeitos.

"matricula" passa a achar "matrícula". Cria a extensão unaccent (no schema
``extensions`` do Supabase, ou ``public`` em PostgreSQL comum), um dicionário de
stopwords aplicado antes do unaccent e a configuração ``public.pt_unaccent``.
Os três índices GIN da migration 0010 (FAQs, metadados de documentos e chunks)
são recriados com a nova configuração; o de eventos fica como está, porque
eventos não entram no RAG.

A recriação dos índices lê as tabelas inteiras: rode fora do horário de pico.
O runtime detecta a configuração sozinho e usa ``portuguese`` enquanto esta
migration não roda, então o código pode ser publicado antes.

Revision ID: 0032
Revises: 0031
"""

import re

from alembic import op
from sqlalchemy import text


revision = "0032"
down_revision = "0031"
branch_labels = None
depends_on = None

_CONFIG = "public.pt_unaccent"
_DICTIONARY = "public.pt_stopwords"
_INDEXES = (
    ("faqs", "ix_faqs_fts_portuguese", "ix_faqs_fts_pt_unaccent",
     "coalesce(question, '') || ' ' || coalesce(answer, '')"),
    ("documents", "ix_documents_fts_portuguese", "ix_documents_fts_pt_unaccent",
     "coalesce(filename, '') || ' ' || coalesce(document_type, '') || ' ' || "
     "coalesce(document_number, '') || ' ' || coalesce(department, '')"),
    ("document_chunks", "ix_document_chunks_fts_portuguese", "ix_document_chunks_fts_pt_unaccent",
     "coalesce(content, '') || ' ' || coalesce(section_title, '')"),
)


def upgrade() -> None:
    bind = op.get_bind()
    has_extensions_schema = bind.execute(
        text("SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'extensions')")
    ).scalar()
    target = "extensions" if has_extensions_schema else "public"
    op.execute(f"CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA {target}")
    schema = bind.execute(text(
        "SELECT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace "
        "WHERE e.extname = 'unaccent'"
    )).scalar()
    if not re.fullmatch(r"[a-z_][a-z0-9_]*", schema or ""):
        raise RuntimeError("Extensão unaccent não encontrada após CREATE EXTENSION.")

    op.execute(
        f"CREATE TEXT SEARCH DICTIONARY {_DICTIONARY} "
        "(TEMPLATE = pg_catalog.simple, STOPWORDS = portuguese, ACCEPT = false)"
    )
    op.execute(f"CREATE TEXT SEARCH CONFIGURATION {_CONFIG} (COPY = pg_catalog.portuguese)")
    op.execute(
        f"ALTER TEXT SEARCH CONFIGURATION {_CONFIG} ALTER MAPPING FOR hword, hword_part, word "
        f"WITH {_DICTIONARY}, {schema}.unaccent, pg_catalog.portuguese_stem"
    )
    for table, old_index, new_index, expression in _INDEXES:
        op.execute(f"DROP INDEX IF EXISTS public.{old_index}")
        op.execute(
            f"CREATE INDEX {new_index} ON public.{table} USING gin "
            f"(to_tsvector('{_CONFIG}'::regconfig, {expression}))"
        )


def downgrade() -> None:
    for table, old_index, new_index, expression in _INDEXES:
        op.execute(f"DROP INDEX IF EXISTS public.{new_index}")
        op.execute(
            f"CREATE INDEX IF NOT EXISTS {old_index} ON public.{table} USING gin "
            f"(to_tsvector('portuguese', {expression}))"
        )
    op.execute(f"DROP TEXT SEARCH CONFIGURATION IF EXISTS {_CONFIG}")
    op.execute(f"DROP TEXT SEARCH DICTIONARY IF EXISTS {_DICTIONARY}")
    # A extensão unaccent fica: outros objetos podem depender dela.
