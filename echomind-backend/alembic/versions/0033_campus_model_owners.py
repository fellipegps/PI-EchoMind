"""Vincula cada maquete a uma única instituição.

Revision ID: 0033
Revises: 0032
"""

import re
import unicodedata

import sqlalchemy as sa
from alembic import op

revision = "0033"
down_revision = "0032"
branch_labels = None
depends_on = None

ANAPOLIS_KEY = "anapolis"
ANAPOLIS_CENTER = (-16.294, -48.944)


def _normalize(name: str) -> str:
    text = unicodedata.normalize("NFD", name.casefold())
    return " ".join("".join(char for char in text if not unicodedata.combining(char)).split())


def _is_unievangelica(slug: str | None, company_name: str | None) -> bool:
    return bool(re.match(r"^unievangelica(?:-|$)", slug or "", re.I)
                or re.search(r"\bunievangelica\b", _normalize(company_name or "")))


def upgrade() -> None:
    op.create_table(
        "campus_models",
        sa.Column("key", sa.String(80), primary_key=True),
        sa.Column("tenant_id", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("key", "tenant_id", name="uq_campus_models_key_tenant"),
    )
    op.execute("ALTER TABLE public.campus_models ENABLE ROW LEVEL SECURITY")
    op.execute("REVOKE ALL PRIVILEGES ON TABLE public.campus_models FROM PUBLIC")
    for role in ("anon", "authenticated"):
        op.execute(f"""
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='{role}') THEN
                    REVOKE ALL PRIVILEGES ON TABLE public.campus_models FROM {role};
                END IF;
            END $$;
        """)

    bind = op.get_bind()
    institutions = {
        row.tenant_id for row in bind.execute(sa.text("SELECT tenant_id, public_slug, company_name FROM config"))
        if _is_unievangelica(row.public_slug, row.company_name)
    }

    # O vínculo implícito por slug, nome e coordenadas deixa de existir: grava a chave explícita.
    for row in bind.execute(sa.text(
        "SELECT id, tenant_id, center_lat, center_lng FROM campuses WHERE model_key IS NULL"
    )).all():
        near = (abs(row.center_lat - ANAPOLIS_CENTER[0]) < .01 and abs(row.center_lng - ANAPOLIS_CENTER[1]) < .01)
        if row.tenant_id in institutions and near:
            bind.execute(sa.text("UPDATE campuses SET model_key = :key WHERE id = :id"),
                         {"key": ANAPOLIS_KEY, "id": row.id})

    # Cada chave fica com uma instituição; as demais perdem a maquete e voltam ao mapa comum.
    owners: dict[str, str] = {}
    for row in bind.execute(sa.text(
        "SELECT model_key, tenant_id FROM campuses WHERE model_key IS NOT NULL ORDER BY created_at, id"
    )).all():
        current = owners.get(row.model_key)
        if current is None:
            owners[row.model_key] = row.tenant_id
        elif (row.model_key == ANAPOLIS_KEY and current not in institutions and row.tenant_id in institutions):
            owners[row.model_key] = row.tenant_id

    for key, tenant_id in owners.items():
        bind.execute(sa.text("INSERT INTO campus_models (key, tenant_id) VALUES (:key, :tenant)"),
                     {"key": key, "tenant": tenant_id})
        bind.execute(sa.text(
            "UPDATE campuses SET model_key = NULL WHERE model_key = :key AND tenant_id <> :tenant"
        ), {"key": key, "tenant": tenant_id})

    op.create_foreign_key(
        "fk_campuses_model_owner", "campuses", "campus_models",
        ["model_key", "tenant_id"], ["key", "tenant_id"], ondelete="RESTRICT",
    )


def downgrade() -> None:
    op.drop_constraint("fk_campuses_model_owner", "campuses", type_="foreignkey")
    op.drop_table("campus_models")
