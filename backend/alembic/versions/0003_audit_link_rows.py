"""Audit: log link-table rows (work_sites, work_approvals, shift_assignments) under their parent's id,
and keep the row key on updates, so an approval change shows up in its work's history.

Re-creates audit_trigger() from db/schema.sql (single source) and backfills old link-table entries.

Revision ID: 0003
"""
import os
import re
from pathlib import Path

from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None

def _schema_path() -> Path:  # same lookup as 0001
    env = os.environ.get("MABAT_SCHEMA_SQL")
    if env:
        return Path(env)
    for parent in Path(__file__).resolve().parents:  # repo: <root>/db/schema.sql ; image: /app/db/schema.sql
        candidate = parent / "db" / "schema.sql"
        if candidate.exists():
            return candidate
    raise FileNotFoundError("db/schema.sql not found (set MABAT_SCHEMA_SQL)")


def _function_sql() -> str:
    sql = _schema_path().read_text(encoding="utf-8")
    m = re.search(r"CREATE OR REPLACE FUNCTION audit_trigger\(\).*?\$\$ LANGUAGE plpgsql;", sql, re.S)
    if not m:
        raise RuntimeError("audit_trigger() not found in db/schema.sql")
    return m.group(0)


def upgrade() -> None:
    # raw cursor: the function body contains '%' and '?' that must not be read as placeholders
    with op.get_bind().connection.dbapi_connection.cursor() as cur:
        cur.execute(_function_sql())
    op.execute("""
        UPDATE audit_log SET entity_id = COALESCE(changes->>'work_id', changes->>'shift_id')
        WHERE entity_id IS NULL AND entity_type IN ('work_sites', 'work_approvals', 'shift_assignments')
          AND action IN ('insert', 'delete')
    """)


def downgrade() -> None:
    pass  # the old function logged NULL ids; nothing worth restoring
