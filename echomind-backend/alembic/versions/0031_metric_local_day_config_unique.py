"""Agrupa métricas pelo dia de São Paulo e garante uma configuração por tenant.

Revision ID: 0031
Revises: 0030
"""
from alembic import op


revision = "0031"
down_revision = "0030"
branch_labels = None
depends_on = None


_FUNCTION = """
    CREATE OR REPLACE FUNCTION public.record_chat_metric() RETURNS trigger
    LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
    AS $$
    BEGIN
        INSERT INTO public.chat_metric_daily AS metric
            (tenant_id, metric_date, question_count, positive_feedback_count, negative_feedback_count)
        VALUES (
            NEW.tenant_id,
            {metric_date},
            CASE WHEN NEW.feedback_helpful IS NULL THEN 1 ELSE 0 END,
            CASE WHEN NEW.feedback_helpful IS TRUE THEN 1 ELSE 0 END,
            CASE WHEN NEW.feedback_helpful IS FALSE THEN 1 ELSE 0 END
        )
        ON CONFLICT (tenant_id, metric_date) DO UPDATE SET
            question_count = metric.question_count + EXCLUDED.question_count,
            positive_feedback_count = metric.positive_feedback_count + EXCLUDED.positive_feedback_count,
            negative_feedback_count = metric.negative_feedback_count + EXCLUDED.negative_feedback_count;
        RETURN NEW;
    END;
    $$
"""
# asked_at guarda UTC sem fuso; o painel mostra dias civis de São Paulo.
_LOCAL_DAY = "((NEW.asked_at AT TIME ZONE 'UTC') AT TIME ZONE 'America/Sao_Paulo')::date"


def upgrade() -> None:
    op.execute(_FUNCTION.format(metric_date=_LOCAL_DAY))
    op.execute("REVOKE EXECUTE ON FUNCTION public.record_chat_metric() FROM PUBLIC")
    duplicates = op.get_bind().exec_driver_sql(
        "SELECT count(*) FROM (SELECT tenant_id FROM public.config "
        "GROUP BY tenant_id HAVING count(*) > 1) AS repeated"
    ).scalar()
    if duplicates:
        raise RuntimeError(
            f"{duplicates} tenant(s) com mais de uma configuração. "
            "Remova as duplicatas manualmente antes de aplicar a migration 0031."
        )
    op.create_index("uq_config_tenant_id", "config", ["tenant_id"], unique=True)


def downgrade() -> None:
    op.drop_index("uq_config_tenant_id", table_name="config")
    op.execute(_FUNCTION.format(metric_date="NEW.asked_at::date"))
    op.execute("REVOKE EXECUTE ON FUNCTION public.record_chat_metric() FROM PUBLIC")
