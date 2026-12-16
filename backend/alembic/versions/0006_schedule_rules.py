"""schedule_rules: the rule set of the automatic weekly shift schedule (spec 4.4, phase 2). One row.
Idempotent: a fresh install already has the table from db/schema.sql (0001).

Revision ID: 0006
"""
from alembic import op

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS schedule_rules (
            id                  SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
            operators_per_shift SMALLINT NOT NULL DEFAULT 2  CHECK (operators_per_shift BETWEEN 1 AND 10),
            min_rest_hours      SMALLINT NOT NULL DEFAULT 8  CHECK (min_rest_hours BETWEEN 0 AND 48),
            max_shifts_per_week SMALLINT NOT NULL DEFAULT 5  CHECK (max_shifts_per_week BETWEEN 1 AND 21),
            max_nights_per_week SMALLINT NOT NULL DEFAULT 2  CHECK (max_nights_per_week BETWEEN 0 AND 7),
            max_hours_per_week  SMALLINT NOT NULL DEFAULT 48 CHECK (max_hours_per_week BETWEEN 8 AND 168),
            updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        INSERT INTO schedule_rules DEFAULT VALUES ON CONFLICT DO NOTHING;
        CREATE OR REPLACE TRIGGER trg_audit_schedule_rules AFTER INSERT OR UPDATE OR DELETE ON schedule_rules
            FOR EACH ROW EXECUTE FUNCTION audit_trigger();
        CREATE OR REPLACE TRIGGER trg_touch_schedule_rules BEFORE UPDATE ON schedule_rules
            FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
    """)


def downgrade() -> None:
    op.execute("DROP TABLE schedule_rules")
