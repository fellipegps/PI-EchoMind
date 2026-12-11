"""Configuração de busca textual (full-text) usada pela busca lexical do RAG.

``public.pt_unaccent`` é a configuração ``portuguese`` com ``unaccent`` antes do
stemmer, para "matricula" achar "matrícula". Ela é criada pela migration 0032;
enquanto a migration não roda, o runtime continua com ``portuguese`` (os índices
GIN antigos seguem válidos), então publicar o código antes não quebra a busca.
"""

from __future__ import annotations

import re
import threading
from typing import Any

from sqlalchemy import text

UNACCENT_CONFIG = "public.pt_unaccent"
LEGACY_CONFIG = "portuguese"
STOPWORDS_DICTIONARY = "public.pt_stopwords"
_MAX_OR_TERMS = 12

# Expressões indexadas: o texto precisa ser idêntico ao das consultas para o
# PostgreSQL usar os índices GIN.
FAQ_EXPRESSION = "coalesce(question, '') || ' ' || coalesce(answer, '')"
DOCUMENT_METADATA_EXPRESSION = (
    "coalesce(filename, '') || ' ' || coalesce(document_type, '') || ' ' || "
    "coalesce(document_number, '') || ' ' || coalesce(department, '')"
)
CHUNK_EXPRESSION = "coalesce(content, '') || ' ' || coalesce(section_title, '')"
INDEXES = (
    ("faqs", "ix_faqs_fts_portuguese", "ix_faqs_fts_pt_unaccent", FAQ_EXPRESSION),
    ("documents", "ix_documents_fts_portuguese", "ix_documents_fts_pt_unaccent", DOCUMENT_METADATA_EXPRESSION),
    ("document_chunks", "ix_document_chunks_fts_portuguese", "ix_document_chunks_fts_pt_unaccent", CHUNK_EXPRESSION),
)

_CONFIG_EXISTS_SQL = text(
    "SELECT EXISTS (SELECT 1 FROM pg_ts_config c JOIN pg_namespace n ON n.oid = c.cfgnamespace "
    "WHERE n.nspname = 'public' AND c.cfgname = 'pt_unaccent')"
)

_lock = threading.Lock()
_active_config: str | None = None


def or_tsquery_text(question: str) -> str:
    """Termos da pergunta unidos por OR, no formato aceito por ``to_tsquery``.

    Só letras e dígitos chegam ao PostgreSQL, então a entrada do visitante não
    consegue injetar operadores. Stopwords são descartadas pela configuração.
    """
    terms = list(dict.fromkeys(re.findall(r"[^\W_]{2,}", question.casefold())))
    return " | ".join(terms[:_MAX_OR_TERMS])


def active_config(session: Any) -> str:
    """Usa ``pt_unaccent`` quando a migration já criou a configuração."""
    global _active_config
    if _active_config is None:
        with _lock:
            if _active_config is None:
                exists = session.execute(_CONFIG_EXISTS_SQL).scalar()
                _active_config = UNACCENT_CONFIG if exists else LEGACY_CONFIG
    return _active_config


def reset_active_config() -> None:
    """Esquece a configuração detectada (testes e eval)."""
    global _active_config
    with _lock:
        _active_config = None


def _extension_schema(connection: Any) -> str:
    schema = connection.execute(text(
        "SELECT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace "
        "WHERE e.extname = 'unaccent'"
    )).scalar()
    if not re.fullmatch(r"[a-z_][a-z0-9_]*", schema or ""):
        raise RuntimeError("Extensão unaccent não encontrada após CREATE EXTENSION.")
    return schema


def install_text_search(connection: Any, *, rebuild_indexes: bool = True) -> list[str]:
    """Cria ``pt_unaccent`` e troca os índices GIN. Idempotente.

    No Supabase as extensões ficam no schema ``extensions``; em PostgreSQL comum,
    no ``public``.
    """
    has_extensions_schema = connection.execute(
        text("SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'extensions')")
    ).scalar()
    target = "extensions" if has_extensions_schema else "public"
    connection.execute(text(f"CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA {target}"))
    schema = _extension_schema(connection)
    steps = [f"unaccent em {schema}"]
    dictionary_exists = connection.execute(text(
        "SELECT EXISTS (SELECT 1 FROM pg_ts_dict d JOIN pg_namespace n ON n.oid = d.dictnamespace "
        "WHERE n.nspname = 'public' AND d.dictname = 'pt_stopwords')"
    )).scalar()
    if not dictionary_exists:
        # Remove stopwords acentuadas antes do unaccent ("não", "é", "você").
        connection.execute(text(
            f"CREATE TEXT SEARCH DICTIONARY {STOPWORDS_DICTIONARY} "
            "(TEMPLATE = pg_catalog.simple, STOPWORDS = portuguese, ACCEPT = false)"
        ))
    if not connection.execute(_CONFIG_EXISTS_SQL).scalar():
        connection.execute(text(f"CREATE TEXT SEARCH CONFIGURATION {UNACCENT_CONFIG} (COPY = pg_catalog.portuguese)"))
    connection.execute(text(
        f"ALTER TEXT SEARCH CONFIGURATION {UNACCENT_CONFIG} "
        "ALTER MAPPING FOR hword, hword_part, word "
        f"WITH {STOPWORDS_DICTIONARY}, {schema}.unaccent, pg_catalog.portuguese_stem"
    ))
    steps.append(f"configuração {UNACCENT_CONFIG}")
    if rebuild_indexes:
        for table, old_index, new_index, expression in INDEXES:
            connection.execute(text(f"DROP INDEX IF EXISTS public.{old_index}"))
            connection.execute(text(
                f"CREATE INDEX IF NOT EXISTS {new_index} ON public.{table} USING gin "
                f"(to_tsvector('{UNACCENT_CONFIG}'::regconfig, {expression}))"
            ))
            steps.append(f"índice {new_index}")
    reset_active_config()
    return steps
