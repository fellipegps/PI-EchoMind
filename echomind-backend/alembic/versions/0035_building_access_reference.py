"""Guarda no cadastro do bloco a referência de acesso da ficha da maquete.

Os dois campos são opcionais: enquanto ficam nulos, a ficha continua mostrando
o status e o texto de acesso que vêm com a maquete.

Revision ID: 0035
Revises: 0034
"""

import sqlalchemy as sa
from alembic import op

revision = "0035"
down_revision = "0034"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("campus_buildings", sa.Column("access_status", sa.String(20), nullable=True))
    op.add_column("campus_buildings", sa.Column("access_description", sa.Text(), nullable=True))
    op.create_check_constraint(
        "ck_campus_buildings_access_status", "campus_buildings",
        "access_status IN ('confirmed', 'unconfirmed')",
    )


def downgrade() -> None:
    op.drop_constraint("ck_campus_buildings_access_status", "campus_buildings", type_="check")
    op.drop_column("campus_buildings", "access_description")
    op.drop_column("campus_buildings", "access_status")
