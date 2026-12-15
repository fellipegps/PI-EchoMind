"""Rehearse migrations and application backup in disposable LOCAL PostgreSQL.

Requires Docker and the backend Python dependencies already installed.
Never loads .env, connects to Supabase, or downloads an image.
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import subprocess
import sys
import time
import uuid


ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "echomind-backend"
IMAGE = "pgvector/pgvector:0.8.6-pg17"


def run(arguments: list[str], **options) -> str:
    response = subprocess.run(arguments, capture_output=True, text=True, timeout=120, **options)
    if response.returncode:
        # Only synthetic data/credentials are used by this test.
        raise RuntimeError(response.stdout + response.stderr)
    return response.stdout.strip()


def main() -> None:
    name = "echomind-release-test-" + uuid.uuid4().hex[:10]
    created = False

    def inside(*command: str) -> str:
        return run(["docker", "exec", name, *command])

    def sql(query: str, database: str = "echomind_integration") -> str:
        return inside("psql", "-U", "echomind_ci", "-d", database, "-At", "-v", "ON_ERROR_STOP=1", "-c", query)

    try:
        run(["docker", "run", "--rm", "--pull", "never", "--name", name, "-d",
             "-e", "POSTGRES_USER=echomind_ci", "-e", "POSTGRES_PASSWORD=echomind_ci",
             "-e", "POSTGRES_DB=echomind_integration", "-p", "127.0.0.1::5432", IMAGE])
        created = True
        port = int(run(["docker", "port", name, "5432/tcp"]).rsplit(":", 1)[1])
        for _ in range(60):
            try:
                sql("SELECT 1")
                break
            except RuntimeError:
                time.sleep(1)
        else:
            raise RuntimeError("Local PostgreSQL did not become ready.")
        environment = os.environ | {
            "DATABASE_URL": f"postgresql://echomind_ci:echomind_ci@127.0.0.1:{port}/echomind_integration?sslmode=disable",
            "ECHOMIND_ENV": "testing", "PYTHONDONTWRITEBYTECODE": "1",
        }

        def migrate(target: str) -> None:
            run([sys.executable, "-m", "alembic", "upgrade", target], cwd=BACKEND, env=environment)

        def preflight() -> dict:
            return json.loads(run([sys.executable, "scripts/check_database.py", "--inventory"],
                                  cwd=BACKEND, env=environment))

        migrate("0022")
        sql("INSERT INTO campus_locations (id,tenant_id,name,x,y) "
            "VALUES ('release-sentinel','synthetic-tenant','Restore sentinel',50,50)")
        before = preflight()
        assert before["current"] == ["0022"] and before["pending"] == ["0023", "0024", "0025", "0026", "0027", "0028", "0029", "0030", "0031", "0032", "0033", "0034", "0035"]
        assert before["legacy_location_count"] == 1 and not before["ready"]
        print("PASS: read-only preflight detects pending destructive migration", flush=True)

        inside("pg_dump", "-U", "echomind_ci", "-d", "echomind_integration", "--schema=public",
               "--format=custom", "--no-owner", "--no-privileges", "--file=/tmp/before.dump")
        inside("pg_restore", "--list", "/tmp/before.dump")
        migrate("head")
        after = preflight()
        assert after["ready"] and after["current"] == ["0035"]
        assert sql("SELECT to_regclass('public.campus_locations') IS NULL") == "t"
        print("PASS: migration reaches head and removes retired table", flush=True)

        sql("INSERT INTO config (id,tenant_id,public_slug,company_name) "
            "VALUES ('privacy-sentinel','synthetic-tenant','privacy-sentinel','Synthetic controller')")
        assert sql("SELECT chat_retention_enabled=false AND chat_retention_days IS NULL FROM config WHERE id='privacy-sentinel'") == "t"
        run([sys.executable, "-m", "alembic", "downgrade", "0023"], cwd=BACKEND, env=environment)
        assert sql("SELECT company_name FROM config WHERE id='privacy-sentinel'") == "Synthetic controller"
        migrate("head")
        assert sql("SELECT chat_retention_enabled=false FROM config WHERE id='privacy-sentinel'") == "t"
        print("PASS: privacy migration defaults to no deletion and round-trip preserves institution", flush=True)

        sql("CREATE ROLE anon NOLOGIN; GRANT SELECT ON TABLE public.config TO anon")
        exposed = preflight()
        assert not exposed["ready"]
        assert exposed["public_client_table_grants"] == [{"table": "config", "role": "anon"}]
        sql("REVOKE SELECT ON TABLE public.config FROM anon")
        assert preflight()["ready"]
        print("PASS: release preflight rejects direct client grants, including after restore", flush=True)

        sql("CREATE TABLE release_vector_probe (embedding vector); "
            "ALTER TABLE release_vector_probe ENABLE ROW LEVEL SECURITY; "
            "INSERT INTO release_vector_probe VALUES (array_fill(1::real, ARRAY[384])::vector)")
        assert preflight()["ready"]
        sql("UPDATE release_vector_probe SET embedding='[1,2,3]'::vector")
        incompatible = preflight()
        assert not incompatible["ready"]
        assert incompatible["vector_columns_not_384"] == ["release_vector_probe.embedding"]
        sql("DROP TABLE release_vector_probe")
        print("PASS: preflight checks stored dimensions in unbounded vector columns", flush=True)

        inside("createdb", "-U", "echomind_ci", "echomind_restorecheck")
        sql('CREATE EXTENSION vector; CREATE EXTENSION "uuid-ossp"', "echomind_restorecheck")
        # --schema also skips CREATE SCHEMA public, which exists in the empty DB.
        inside("pg_restore", "-U", "echomind_ci", "-d", "echomind_restorecheck", "--schema=public",
               "--no-owner", "--no-privileges", "--exit-on-error", "--single-transaction", "/tmp/before.dump")
        assert sql("SELECT version_num FROM alembic_version", "echomind_restorecheck") == "0022"
        assert sql("SELECT count(*) FROM campus_locations WHERE id='release-sentinel'", "echomind_restorecheck") == "1"
        assert sql("SELECT relrowsecurity FROM pg_class WHERE oid='public.campus_locations'::regclass",
                   "echomind_restorecheck") == "t"
        print("PASS: backup restores previous revision, removed data and RLS in separate empty DB", flush=True)

        # Programmatic migration must honor the caller's transaction and table lock.
        # Force a rollback in the restored synthetic DB, preserving the removed row.
        transaction_check = '''
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text
import os
url = os.environ['DATABASE_URL'].replace('/echomind_integration?', '/echomind_restorecheck?')
engine = create_engine(url)
config = Config('alembic.ini')
try:
    try:
        with engine.begin() as connection:
            connection.execute(text('LOCK TABLE public.campus_locations IN ACCESS EXCLUSIVE MODE'))
            config.attributes['connection'] = connection
            command.upgrade(config, '0023')
            assert connection.execute(text("SELECT to_regclass('public.campus_locations') IS NULL")).scalar_one()
            raise RuntimeError('synthetic rollback')
    except RuntimeError as error:
        assert str(error) == 'synthetic rollback'
    with engine.connect() as connection:
        assert connection.execute(text('SELECT version_num FROM alembic_version')).scalar_one() == '0022'
        assert connection.execute(text('SELECT count(*) FROM campus_locations')).scalar_one() == 1
finally:
    engine.dispose()
'''
        run([sys.executable, '-c', transaction_check], cwd=BACKEND, env=environment)
        print("PASS: shared-connection DDL rolled back with caller transaction; revision and legacy row intact", flush=True)

        # The archive stays inside the disposable container; no real data is read.
        print("PASS: no remote database, real credentials or persistent backup files used", flush=True)
    finally:
        if created:
            run(["docker", "stop", name])


if __name__ == "__main__":
    main()
