"""Operations log (יומן מבצעי, spec 4.15): timestamped entries per shift, optionally linked to a record.

Idempotent: a fresh install already has the table from db/schema.sql (0001).

Revision ID: 0011
"""
from alembic import op

revision = "0011"
down_revision = "0010"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS log_entries (                        -- יומן מבצעי
            id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            occurred_at     TIMESTAMPTZ NOT NULL DEFAULT now(),   -- when it happened (default: when written)
            kind            TEXT NOT NULL DEFAULT 'event'
                            CHECK (kind IN ('event', 'report', 'call', 'instruction', 'note')),
            body            TEXT NOT NULL CHECK (btrim(body) <> ''),
            is_important    BOOLEAN NOT NULL DEFAULT FALSE,       -- must be acknowledged at the handover
            site_id         UUID REFERENCES sites(id),
            equipment_id    UUID REFERENCES equipment(id),
            incident_id     UUID REFERENCES incidents(id),
            work_id         UUID REFERENCES works(id),
            shift_id        UUID REFERENCES shifts(id) ON DELETE SET NULL,  -- the shift at occurred_at
            created_by      UUID REFERENCES users(id),
            created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS idx_log_entries_occurred ON log_entries (occurred_at DESC);
        CREATE OR REPLACE TRIGGER trg_audit_log_entries AFTER INSERT OR UPDATE OR DELETE ON log_entries
            FOR EACH ROW EXECUTE FUNCTION audit_trigger();
        CREATE OR REPLACE TRIGGER trg_touch_log_entries BEFORE UPDATE ON log_entries
            FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
    """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS log_entries")
