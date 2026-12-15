"""Adapta os campi de Anápolis à maquete refinada (15 destinos).

Na maquete antiga, o "Bloco B1" ocupava o destino `biblioteca`. Na nova, B1 e
Biblioteca Central são destinos separados e surgem a Clínica Odontológica e a
praça de alimentação. Esta migração religa o bloco ao destino `bloco-b1` e
libera o campus para ser preparado de novo, o que cria os destinos que faltam
sem mexer nos nomes, descrições e laboratórios editados pela instituição.

Revision ID: 0034
Revises: 0033
"""

import unicodedata

import sqlalchemy as sa
from alembic import op

revision = "0034"
down_revision = "0033"
branch_labels = None
depends_on = None


def _normalize(name: str) -> str:
    text = unicodedata.normalize("NFD", name.casefold())
    return " ".join("".join(char for char in text if not unicodedata.combining(char)).split())


def upgrade() -> None:
    bind = op.get_bind()
    campuses = bind.execute(sa.text("SELECT id, tenant_id FROM campuses WHERE model_key = 'anapolis'")).all()
    for campus_id, tenant_id in campuses:
        rows = bind.execute(sa.text(
            "SELECT id, name, model_destination_id FROM campus_buildings "
            "WHERE tenant_id = :tenant AND campus_id = :campus AND model_destination_id IN ('biblioteca', 'bloco-b1')"
        ), {"tenant": tenant_id, "campus": campus_id}).all()
        destinations = {row.model_destination_id: row for row in rows}
        library = destinations.get("biblioteca")
        if library is not None and "bloco-b1" not in destinations and _normalize(library.name).startswith("bloco b1"):
            bind.execute(sa.text("UPDATE campus_buildings SET model_destination_id = 'bloco-b1' WHERE id = :id"),
                         {"id": library.id})
        bind.execute(sa.text("UPDATE campuses SET model_defaults_applied = false WHERE id = :id"), {"id": campus_id})


def downgrade() -> None:
    # Os destinos criados pela nova preparação ficam: podem ter sido editados pela instituição.
    bind = op.get_bind()
    bind.execute(sa.text(
        "UPDATE campus_buildings b SET model_destination_id = 'biblioteca' FROM campuses c "
        "WHERE b.campus_id = c.id AND c.model_key = 'anapolis' AND b.model_destination_id = 'bloco-b1' "
        "AND NOT EXISTS (SELECT 1 FROM campus_buildings o WHERE o.campus_id = b.campus_id "
        "AND o.model_destination_id = 'biblioteca')"
    ))
