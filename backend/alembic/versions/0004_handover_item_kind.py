"""handover_items.kind: why an item is in the report (incident_open, work_next, ...); the UI labels it.

Revision ID: 0004
"""
from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # IF NOT EXISTS: a fresh install gets the column from db/schema.sql (0001)
    op.execute("ALTER TABLE handover_items ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'note'")
    op.execute("ALTER TABLE handover_items ALTER COLUMN kind DROP DEFAULT")


def downgrade() -> None:
    op.execute("ALTER TABLE handover_items DROP COLUMN kind")
