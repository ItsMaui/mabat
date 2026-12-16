"""order_templates.is_active (spec 4.3, multiple templates): an inactive template keeps its orders but
cannot be used for new ones. Idempotent: a fresh install already has the column from db/schema.sql (0001).

Revision ID: 0008
"""
from alembic import op

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE order_templates ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE")


def downgrade() -> None:
    op.execute("ALTER TABLE order_templates DROP COLUMN IF EXISTS is_active")
