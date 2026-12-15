"""Shift-operator color (people.color), used to highlight their shifts on the board.

Idempotent: a fresh database already gets the column from db/schema.sql in 0001.

Revision ID: 0002
"""
from alembic import op

from app.validation import OPERATOR_COLORS

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE people ADD COLUMN IF NOT EXISTS color TEXT")
    op.execute("""
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_color_only_operator') THEN
            ALTER TABLE people ADD CONSTRAINT chk_color_only_operator
              CHECK (category = 'shift_operator' OR color IS NULL);
          END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_color_format') THEN
            ALTER TABLE people ADD CONSTRAINT chk_color_format
              CHECK (color IS NULL OR color ~ '^#[0-9a-f]{6}$');
          END IF;
        END $$;
    """)
    # Give existing operators distinct colors (palette order, by name).
    palette = "ARRAY[" + ",".join(f"'{c}'" for c in OPERATOR_COLORS) + "]"
    op.execute(f"""
        UPDATE people p SET color = ({palette})[((o.rn - 1) % {len(OPERATOR_COLORS)}) + 1]
        FROM (SELECT id, row_number() OVER (ORDER BY full_name, id) AS rn
              FROM people WHERE category = 'shift_operator' AND color IS NULL) o
        WHERE p.id = o.id
    """)


def downgrade() -> None:
    op.execute("ALTER TABLE people DROP CONSTRAINT IF EXISTS chk_color_format")
    op.execute("ALTER TABLE people DROP CONSTRAINT IF EXISTS chk_color_only_operator")
    op.execute("ALTER TABLE people DROP COLUMN IF EXISTS color")
