"""Luxury items (אמצעי יוקרה, spec 3.8): platform, location, responsible unit, sub-unit, linked supernova package.

Idempotent: a fresh install already has the table from db/schema.sql (0001).

Revision ID: 0010
"""
from alembic import op

revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS luxury_items (
            id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            platform_id           UUID NOT NULL REFERENCES platforms(id),
            location              TEXT,
            unit_id               UUID NOT NULL REFERENCES units(id),
            sub_unit              TEXT,
            supernova_package_id  UUID UNIQUE REFERENCES supernova_packages(id),
            is_active             BOOLEAN NOT NULL DEFAULT TRUE,
            created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE OR REPLACE TRIGGER trg_audit_luxury_items AFTER INSERT OR UPDATE OR DELETE ON luxury_items
            FOR EACH ROW EXECUTE FUNCTION audit_trigger();
        CREATE OR REPLACE TRIGGER trg_touch_luxury_items BEFORE UPDATE ON luxury_items
            FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
    """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS luxury_items")
