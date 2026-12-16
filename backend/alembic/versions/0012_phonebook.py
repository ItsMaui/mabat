"""Phone book (ספר טלפונים, spec 4.17): a person's unit and position, and general contacts (call centers,
duty desks) that are not people.

Idempotent: a fresh install already has these from db/schema.sql (0001).

Revision ID: 0012
"""
from alembic import op

revision = "0012"
down_revision = "0011"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        ALTER TABLE people ADD COLUMN IF NOT EXISTS unit_id UUID REFERENCES units(id);
        ALTER TABLE people ADD COLUMN IF NOT EXISTS position TEXT;
        CREATE TABLE IF NOT EXISTS contacts (                           -- מוקדים ומספרים
            id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            name            TEXT NOT NULL CHECK (btrim(name) <> ''),
            unit_id         UUID REFERENCES units(id),
            phone           TEXT,
            red_phone       TEXT,
            notes           TEXT,
            is_active       BOOLEAN NOT NULL DEFAULT TRUE,
            created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
            CONSTRAINT chk_contact_has_number CHECK (phone IS NOT NULL OR red_phone IS NOT NULL)
        );
        CREATE OR REPLACE TRIGGER trg_audit_contacts AFTER INSERT OR UPDATE OR DELETE ON contacts
            FOR EACH ROW EXECUTE FUNCTION audit_trigger();
        CREATE OR REPLACE TRIGGER trg_touch_contacts BEFORE UPDATE ON contacts
            FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
    """)


def downgrade() -> None:
    op.execute("""
        DROP TABLE IF EXISTS contacts;
        ALTER TABLE people DROP COLUMN IF EXISTS position;
        ALTER TABLE people DROP COLUMN IF EXISTS unit_id;
    """)
