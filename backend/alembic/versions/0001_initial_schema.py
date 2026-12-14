"""Initial schema, applied verbatim from db/schema.sql (tables, views, triggers).

Later changes go in new migrations, and db/schema.sql is kept in sync as the readable reference.

Revision ID: 0001
"""
import os
from pathlib import Path

from alembic import op

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None


def _schema_path() -> Path:
    env = os.environ.get("MABAT_SCHEMA_SQL")
    if env:
        return Path(env)
    here = Path(__file__).resolve()
    for parent in here.parents:  # repo layout: <root>/db/schema.sql ; image layout: /app/db/schema.sql
        candidate = parent / "db" / "schema.sql"
        if candidate.exists():
            return candidate
    raise FileNotFoundError("db/schema.sql not found (set MABAT_SCHEMA_SQL)")


def upgrade() -> None:
    sql = _schema_path().read_text(encoding="utf-8")
    # Raw driver cursor with no parameters, so '%' in format() strings is not
    # treated as a placeholder.
    dbapi_conn = op.get_bind().connection.dbapi_connection
    with dbapi_conn.cursor() as cur:
        cur.execute(sql.encode("utf-8"))


def downgrade() -> None:
    op.execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public;")
