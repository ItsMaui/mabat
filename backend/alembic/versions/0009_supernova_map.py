"""Phase 2 descriptors (spec 3.8): platforms, supernova_packages, map_settings (tile server for the map).

Idempotent: a fresh install already has them from db/schema.sql (0001).

Revision ID: 0009
"""
from alembic import op

revision = "0009"
down_revision = "0008"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS platforms (
            id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            name            TEXT NOT NULL UNIQUE,
            is_active       BOOLEAN NOT NULL DEFAULT TRUE
        );
        CREATE TABLE IF NOT EXISTS supernova_packages (
            id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            package_code    TEXT NOT NULL UNIQUE,
            serial_number   TEXT NOT NULL,
            platform_id     UUID NOT NULL REFERENCES platforms(id),
            kit_number      TEXT,
            unit_id         UUID NOT NULL REFERENCES units(id),
            sub_unit        TEXT,
            origin_unit_id  UUID REFERENCES units(id),
            chazlash_at     TIMESTAMPTZ,
            is_permanent    BOOLEAN NOT NULL DEFAULT FALSE,
            is_on           BOOLEAN NOT NULL DEFAULT FALSE,
            grid_ref        TEXT,
            is_active       BOOLEAN NOT NULL DEFAULT TRUE,
            created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS map_settings (
            id              SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
            tile_url        TEXT,
            max_zoom        SMALLINT NOT NULL DEFAULT 18 CHECK (max_zoom BETWEEN 1 AND 22),
            updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        INSERT INTO map_settings DEFAULT VALUES ON CONFLICT DO NOTHING;

        CREATE OR REPLACE TRIGGER trg_audit_platforms AFTER INSERT OR UPDATE OR DELETE ON platforms
            FOR EACH ROW EXECUTE FUNCTION audit_trigger();
        CREATE OR REPLACE TRIGGER trg_audit_supernova_packages AFTER INSERT OR UPDATE OR DELETE ON supernova_packages
            FOR EACH ROW EXECUTE FUNCTION audit_trigger();
        CREATE OR REPLACE TRIGGER trg_audit_map_settings AFTER INSERT OR UPDATE OR DELETE ON map_settings
            FOR EACH ROW EXECUTE FUNCTION audit_trigger();
        CREATE OR REPLACE TRIGGER trg_touch_supernova_packages BEFORE UPDATE ON supernova_packages
            FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
        CREATE OR REPLACE TRIGGER trg_touch_map_settings BEFORE UPDATE ON map_settings
            FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
    """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS supernova_packages; DROP TABLE IF EXISTS platforms; DROP TABLE IF EXISTS map_settings")
