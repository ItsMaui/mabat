-- =====================================================================
-- MABAT (מבט) - Database Schema v1.1 (MVP)
-- Target: PostgreSQL 15+
-- Dev on open network with SEED/FAKE data only.
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ---------------------------------------------------------------------
-- ENUMS
-- ---------------------------------------------------------------------
CREATE TYPE person_category   AS ENUM ('shift_operator', 'other');   -- סמב"צ / כל השאר
CREATE TYPE service_type      AS ENUM ('regular', 'reserve');        -- סדיר / מילואים
CREATE TYPE equipment_status  AS ENUM ('up', 'down');
CREATE TYPE approval_trigger  AS ENUM ('site', 'climbing', 'outage_type');
CREATE TYPE approval_status   AS ENUM ('pending', 'approved', 'rejected');
CREATE TYPE work_status       AS ENUM ('draft', 'pending_approval', 'approved', 'in_progress', 'done', 'cancelled');
CREATE TYPE incident_status   AS ENUM ('open', 'in_progress', 'waiting_external', 'closed');
CREATE TYPE handover_status   AS ENUM ('pending', 'completed', 'skipped');  -- skipped = shift ended w/o handover
CREATE TYPE audit_action      AS ENUM ('insert', 'update', 'delete', 'system');
CREATE TYPE user_role         AS ENUM ('viewer', 'editor', 'approver', 'admin');  -- צפייה / עריכה / אישור / מנהל

-- ---------------------------------------------------------------------
-- 1. UNITS (יחידות) - shared by people, sites, equipment, approvers
-- ---------------------------------------------------------------------
CREATE TABLE units (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name            TEXT NOT NULL UNIQUE,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- 2. PEOPLE (מתאר אנשים)
-- ---------------------------------------------------------------------
CREATE TABLE people (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    category        person_category NOT NULL,
    full_name       TEXT NOT NULL,
    rank            TEXT NOT NULL,
    phone           TEXT NOT NULL,
    personal_number TEXT NOT NULL UNIQUE,          -- מ.א
    service         service_type NOT NULL,
    photo_url       TEXT,                          -- shift_operator only
    red_phone       TEXT,                          -- other only
    color           TEXT,                          -- shift_operator only: '#rrggbb', highlights their shifts
    unit_id         UUID REFERENCES units(id),     -- phone book: the person's unit
    position        TEXT,                          -- phone book: role / job title (תפקיד)
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_photo_only_operator CHECK (category = 'shift_operator' OR photo_url IS NULL),
    CONSTRAINT chk_redphone_only_other CHECK (category = 'other' OR red_phone IS NULL),
    CONSTRAINT chk_color_only_operator CHECK (category = 'shift_operator' OR color IS NULL),
    CONSTRAINT chk_color_format CHECK (color IS NULL OR color ~ '^#[0-9a-f]{6}$')
);

-- App users (login). Linked to a person.
CREATE TABLE users (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    person_id       UUID NOT NULL UNIQUE REFERENCES people(id),
    username        TEXT NOT NULL UNIQUE,
    password_hash   TEXT NOT NULL,
    role            user_role NOT NULL DEFAULT 'editor',  -- each role can do everything the previous one can
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- 3. SITES (מתאר אתרי קשר)
-- ---------------------------------------------------------------------
CREATE TABLE sites (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name            TEXT NOT NULL UNIQUE,
    unit_id         UUID NOT NULL REFERENCES units(id),
    grid_ref        TEXT NOT NULL,                 -- נ.צ, ITM "EEEEEE/NNNNNN" (app/validation.py)
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- 4. EQUIPMENT (מתאר כלים)
-- ---------------------------------------------------------------------
CREATE TABLE equipment_types (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name            TEXT NOT NULL UNIQUE,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE equipment (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    type_id         UUID NOT NULL REFERENCES equipment_types(id),
    serial_number   TEXT NOT NULL,                 -- מספר כלי
    grid_ref        TEXT NOT NULL,
    status          equipment_status NOT NULL DEFAULT 'up',
    unit_id         UUID NOT NULL REFERENCES units(id),
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (type_id, serial_number)
);

-- ---------------------------------------------------------------------
-- 4b. SUPERNOVA PACKAGES (חבילות סופרנובה) + platforms (פלטפורמות)
-- ---------------------------------------------------------------------
CREATE TABLE platforms (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name            TEXT NOT NULL UNIQUE,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE supernova_packages (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    package_code    TEXT NOT NULL UNIQUE,          -- חבילה / ID
    serial_number   TEXT NOT NULL,                 -- מספר סיריאלי
    platform_id     UUID NOT NULL REFERENCES platforms(id),
    kit_number      TEXT,                          -- מספר ערכה
    unit_id         UUID NOT NULL REFERENCES units(id),   -- מסגרת נוכחית
    sub_unit        TEXT,                          -- תת מסגרת
    origin_unit_id  UUID REFERENCES units(id),     -- מסגרת מקורית
    chazlash_at     TIMESTAMPTZ,                   -- חזל"ש
    is_permanent    BOOLEAN NOT NULL DEFAULT FALSE, -- סטטוס: קבוע / לא קבוע
    is_on           BOOLEAN NOT NULL DEFAULT FALSE, -- סטטוס: דלוק / כבוי
    grid_ref        TEXT,                          -- נ.צ (optional)
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE luxury_items (                       -- אמצעי יוקרה
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    platform_id           UUID NOT NULL REFERENCES platforms(id),
    location              TEXT,                    -- מיקום
    unit_id               UUID NOT NULL REFERENCES units(id),   -- אחריות
    sub_unit              TEXT,                    -- תת יחידה
    supernova_package_id  UUID UNIQUE REFERENCES supernova_packages(id),  -- אנטנת סופרנובה (optional)
    is_active             BOOLEAN NOT NULL DEFAULT TRUE,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- 5. APPROVERS + APPROVAL RULES (גורמים מאשרים + חוקי אישור)
-- ---------------------------------------------------------------------
CREATE TABLE approvers (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    unit_id         UUID NOT NULL REFERENCES units(id),
    contact_id      UUID NOT NULL REFERENCES people(id),   -- איש קשר (category 'other', enforced by trigger)
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (unit_id, contact_id)
);

CREATE TABLE outage_types (                       -- סוגי השבתה
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name            TEXT NOT NULL UNIQUE,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE
);

-- One row = "when <trigger> matches <value>, add <approver>"
CREATE TABLE approval_rules (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    trigger         approval_trigger NOT NULL,
    site_id         UUID REFERENCES sites(id),
    outage_type_id  UUID REFERENCES outage_types(id),
    approver_id     UUID NOT NULL REFERENCES approvers(id),
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    CONSTRAINT chk_rule_target CHECK (
        (trigger = 'site'        AND site_id IS NOT NULL AND outage_type_id IS NULL) OR
        (trigger = 'climbing'    AND site_id IS NULL     AND outage_type_id IS NULL) OR
        (trigger = 'outage_type' AND site_id IS NULL     AND outage_type_id IS NOT NULL)
    )
);

-- ---------------------------------------------------------------------
-- 6. SHIFTS (משמרות)
-- ---------------------------------------------------------------------
-- A shift scheme (תצורת משמרות) groups shift types: 8-8-8, 12-12, 12-8-8.
-- Shift types inside a scheme MAY overlap (e.g. 12-8-8: morning 09-17, noon 13-21),
-- so more than one shift can be active at the same moment.
CREATE TABLE shift_schemes (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name            TEXT NOT NULL UNIQUE,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE shift_types (                        -- e.g. בוקר / צהריים / לילה
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scheme_id       UUID NOT NULL REFERENCES shift_schemes(id),
    name            TEXT NOT NULL,
    start_time      TIME NOT NULL,
    end_time        TIME NOT NULL,                 -- <= start_time means it crosses midnight
    sort_order      SMALLINT NOT NULL DEFAULT 0,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    UNIQUE (scheme_id, name)
);

CREATE TABLE shifts (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shift_type_id   UUID NOT NULL REFERENCES shift_types(id),
    starts_at       TIMESTAMPTZ NOT NULL,
    ends_at         TIMESTAMPTZ NOT NULL,
    CHECK (ends_at > starts_at),
    UNIQUE (shift_type_id, starts_at)
);

CREATE TABLE shift_assignments (
    shift_id        UUID NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
    person_id       UUID NOT NULL REFERENCES people(id),
    PRIMARY KEY (shift_id, person_id)
    -- person must be category 'shift_operator' (enforced by trigger below)
);
CREATE INDEX idx_shifts_range ON shifts (starts_at, ends_at);

CREATE TABLE shift_constraints (                  -- אילוצים
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    person_id       UUID NOT NULL REFERENCES people(id),
    starts_at       TIMESTAMPTZ NOT NULL,
    ends_at         TIMESTAMPTZ NOT NULL,
    reason          TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (ends_at > starts_at)
);

-- Rule set of the automatic weekly schedule (phase 2, app/scheduling.py). A single row (id = 1).
CREATE TABLE schedule_rules (
    id                  SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    operators_per_shift SMALLINT NOT NULL DEFAULT 2  CHECK (operators_per_shift BETWEEN 1 AND 10),
    min_rest_hours      SMALLINT NOT NULL DEFAULT 8  CHECK (min_rest_hours BETWEEN 0 AND 48),
    max_shifts_per_week SMALLINT NOT NULL DEFAULT 5  CHECK (max_shifts_per_week BETWEEN 1 AND 21),
    max_nights_per_week SMALLINT NOT NULL DEFAULT 2  CHECK (max_nights_per_week BETWEEN 0 AND 7),
    max_hours_per_week  SMALLINT NOT NULL DEFAULT 48 CHECK (max_hours_per_week BETWEEN 8 AND 168),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO schedule_rules DEFAULT VALUES;

-- Map (spec 3.8): one row. tile_url = the IDF network's tile server ({z}/{x}/{y}); NULL = grid only.
CREATE TABLE map_settings (
    id              SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    tile_url        TEXT,
    max_zoom        SMALLINT NOT NULL DEFAULT 18 CHECK (max_zoom BETWEEN 1 AND 22),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO map_settings DEFAULT VALUES;

-- ---------------------------------------------------------------------
-- 7. WORKS (עבודות ופעילויות)
-- ---------------------------------------------------------------------
CREATE TABLE works (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    purpose         TEXT NOT NULL,                 -- מטרת העבודה
    date_from       DATE NOT NULL,
    date_to         DATE NOT NULL,
    time_from       TIME NOT NULL,                 -- daily window; time_to <= time_from
    time_to         TIME NOT NULL,                 --   means it crosses midnight
    executor_id     UUID NOT NULL REFERENCES people(id),   -- מבצע העבודה
    status          work_status NOT NULL DEFAULT 'draft',
    created_by      UUID REFERENCES users(id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (date_to >= date_from)
);

CREATE TABLE work_sites (
    work_id         UUID NOT NULL REFERENCES works(id) ON DELETE CASCADE,
    site_id         UUID NOT NULL REFERENCES sites(id),
    has_climbing    BOOLEAN NOT NULL DEFAULT FALSE,
    climb_height_m  NUMERIC(6,1),
    PRIMARY KEY (work_id, site_id),
    CHECK (has_climbing OR climb_height_m IS NULL),
    CHECK (NOT has_climbing OR climb_height_m > 0)
);

CREATE TABLE work_outages (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    work_id         UUID NOT NULL REFERENCES works(id) ON DELETE CASCADE,
    outage_type_id  UUID NOT NULL REFERENCES outage_types(id),
    starts_at       TIMESTAMPTZ NOT NULL,          -- full date+time, so a multi-day work
    ends_at         TIMESTAMPTZ NOT NULL,          -- can have outages on specific days
    CHECK (ends_at > starts_at)
);
CREATE INDEX idx_work_outages_range ON work_outages (starts_at, ends_at);

-- Derived from approval_rules on save; one row per unique approver
CREATE TABLE work_approvals (
    work_id         UUID NOT NULL REFERENCES works(id) ON DELETE CASCADE,
    approver_id     UUID NOT NULL REFERENCES approvers(id),
    status          approval_status NOT NULL DEFAULT 'pending',
    updated_by      UUID REFERENCES users(id),
    updated_at      TIMESTAMPTZ,
    note            TEXT,
    PRIMARY KEY (work_id, approver_id)
);

-- Which approvers a work requires (union of all matching rules, de-duped)
CREATE VIEW work_required_approvers AS
SELECT DISTINCT ws.work_id, r.approver_id
FROM work_sites ws JOIN approval_rules r
  ON r.is_active AND r.trigger = 'site' AND r.site_id = ws.site_id
UNION
SELECT DISTINCT ws.work_id, r.approver_id
FROM work_sites ws JOIN approval_rules r
  ON r.is_active AND r.trigger = 'climbing' AND ws.has_climbing
UNION
SELECT DISTINCT wo.work_id, r.approver_id
FROM work_outages wo JOIN approval_rules r
  ON r.is_active AND r.trigger = 'outage_type' AND r.outage_type_id = wo.outage_type_id;

-- ---------------------------------------------------------------------
-- 8. INCIDENTS (תקלות)
-- ---------------------------------------------------------------------
CREATE TABLE incidents (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    site_id         UUID REFERENCES sites(id),
    equipment_id    UUID REFERENCES equipment(id),
    description     TEXT NOT NULL,
    status          incident_status NOT NULL DEFAULT 'open',
    opened_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    closed_at       TIMESTAMPTZ,
    opened_by       UUID REFERENCES users(id),
    CHECK (site_id IS NOT NULL OR equipment_id IS NOT NULL),
    CHECK ((status = 'closed') = (closed_at IS NOT NULL))
);

CREATE TABLE incident_updates (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    incident_id     UUID NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
    body            TEXT NOT NULL,
    created_by      UUID REFERENCES users(id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE log_entries (                        -- יומן מבצעי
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
CREATE INDEX idx_log_entries_occurred ON log_entries (occurred_at DESC);

-- Phone book entries that are not people: call centers, duty desks, general lines (spec 4.17)
CREATE TABLE contacts (                           -- מוקדים ומספרים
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

-- ---------------------------------------------------------------------
-- 9. ORDERS (פקודות)
-- ---------------------------------------------------------------------
CREATE TABLE order_templates (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name            TEXT NOT NULL UNIQUE,
    schema          JSONB NOT NULL,                -- field definitions for the form
    is_active       BOOLEAN NOT NULL DEFAULT TRUE  -- inactive: kept for its orders, not offered for new ones
);
-- schema = {"fields": [{key, label, type: text|date|select|textarea|section, required, options, banner}],
--           "logos": {"right": url|null, "left": url|null}}
-- (validated in backend/app/orders.py). Migration 0005 inserts the general template.

CREATE TABLE orders (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    template_id     UUID NOT NULL REFERENCES order_templates(id),
    title           TEXT NOT NULL,
    content         JSONB NOT NULL,                -- values matching template schema
    created_by      UUID REFERENCES users(id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- 10. HANDOVER (דו"ח חפיפה)
-- ---------------------------------------------------------------------
CREATE TABLE handovers (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    outgoing_shift_id UUID NOT NULL UNIQUE REFERENCES shifts(id),
    incoming_shift_id UUID NOT NULL UNIQUE REFERENCES shifts(id),
    status          handover_status NOT NULL DEFAULT 'pending',
    outgoing_notes  TEXT,                          -- הערות חופשיות
    completed_by    UUID REFERENCES users(id),
    completed_at    TIMESTAMPTZ,
    generated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Lifecycle (see CLAUDE.md 4.5):
--   ends_at - 30min : draft generated (status 'pending'); outgoing shift adds notes
--   ends_at         : system locks (read-only except handover screen)
--   completed       : incoming shift acknowledged all open items and signed
--   ends_at + 60min : grace period over -> status 'skipped', lock released, system audit entry

-- Snapshot of items at generation time. entity_* points to the live record.
CREATE TABLE handover_items (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    handover_id     UUID NOT NULL REFERENCES handovers(id) ON DELETE CASCADE,
    entity_type     TEXT NOT NULL,                 -- 'incident' | 'work' | 'outage' | 'equipment' | 'log_entry'
    entity_id       UUID NOT NULL,
    kind            TEXT NOT NULL,                 -- why it is in the report, e.g. incident_open, work_next (UI label)
    summary         TEXT NOT NULL,                 -- frozen text shown in report
    is_open         BOOLEAN NOT NULL,              -- open vs. happened-and-closed
    acknowledged    BOOLEAN NOT NULL DEFAULT FALSE,
    acknowledged_by UUID REFERENCES users(id),
    acknowledged_at TIMESTAMPTZ
);

-- Lock check used by API middleware.
-- One row per handover currently locking the system. The system is locked
-- iff this view returns any row. The lock starts when the outgoing shift ends
-- and lasts at most the grace period (60 min); after that the scheduler marks
-- the handover 'skipped'.
CREATE VIEW system_lock AS
SELECT h.id                               AS handover_id,
       h.outgoing_shift_id,
       h.incoming_shift_id,
       so.ends_at                         AS locked_from,
       so.ends_at + INTERVAL '60 minutes' AS locked_until
FROM handovers h
JOIN shifts so ON so.id = h.outgoing_shift_id
WHERE h.status = 'pending'
  AND now() >= so.ends_at
  AND now() <  so.ends_at + INTERVAL '60 minutes';

-- ---------------------------------------------------------------------
-- 11. AUDIT LOG (יומן עדכונים) - generic, trigger-based
-- ---------------------------------------------------------------------
CREATE TABLE audit_log (
    id              BIGSERIAL PRIMARY KEY,
    entity_type     TEXT NOT NULL,                 -- table name
    entity_id       TEXT,
    action          audit_action NOT NULL,
    changes         JSONB,                         -- {field: {old, new}} or full row on insert/delete
    message         TEXT,                          -- for 'system' events, e.g. handover skipped
    user_id         UUID,
    shift_id        UUID,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_entity  ON audit_log (entity_type, entity_id);
CREATE INDEX idx_audit_user    ON audit_log (user_id);
CREATE INDEX idx_audit_shift   ON audit_log (shift_id);
CREATE INDEX idx_audit_created ON audit_log (created_at DESC);

-- App sets these per request/transaction:
--   SET LOCAL app.user_id  = '<uuid>';
--   SET LOCAL app.shift_id = '<uuid>';
CREATE OR REPLACE FUNCTION audit_trigger() RETURNS TRIGGER AS $$
DECLARE
    v_old    JSONB;
    v_new    JSONB;
    v_diff   JSONB := '{}'::JSONB;
    v_key    TEXT;
    v_id     TEXT;
    v_user   UUID := NULLIF(current_setting('app.user_id',  true), '')::UUID;
    v_shift  UUID := NULLIF(current_setting('app.shift_id', true), '')::UUID;
BEGIN
    -- Never copy password hashes into the (append-only) audit log.
    -- A password change is still recorded, with the value redacted.
    IF TG_OP IN ('INSERT', 'UPDATE') THEN v_new := to_jsonb(NEW); END IF;
    IF TG_OP IN ('UPDATE', 'DELETE') THEN v_old := to_jsonb(OLD); END IF;
    IF TG_TABLE_NAME = 'users' THEN
        IF v_old IS NOT NULL AND v_new IS NOT NULL
           AND (v_old->'password_hash') IS DISTINCT FROM (v_new->'password_hash') THEN
            v_diff := jsonb_build_object('password_hash',
                      jsonb_build_object('old', '[REDACTED]', 'new', '[REDACTED]'));
        END IF;
        v_old := v_old - 'password_hash';
        v_new := v_new - 'password_hash';
    END IF;

    -- Link tables without an `id` (work_sites, work_approvals, shift_assignments) are logged under
    -- their parent (the work / the shift), so a work's or shift's history includes them.
    IF TG_OP = 'INSERT' THEN
        v_id  := COALESCE(v_new->>'id', v_new->>'work_id', v_new->>'shift_id');
        INSERT INTO audit_log(entity_type, entity_id, action, changes, user_id, shift_id)
        VALUES (TG_TABLE_NAME, v_id, 'insert', v_new, v_user, v_shift);
        RETURN NEW;

    ELSIF TG_OP = 'UPDATE' THEN
        v_id  := COALESCE(v_new->>'id', v_new->>'work_id', v_new->>'shift_id');
        FOR v_key IN SELECT jsonb_object_keys(v_new) LOOP
            IF v_key NOT IN ('updated_at') AND (v_old->v_key) IS DISTINCT FROM (v_new->v_key) THEN
                v_diff := v_diff || jsonb_build_object(v_key,
                          jsonb_build_object('old', v_old->v_key, 'new', v_new->v_key));
            END IF;
        END LOOP;
        -- a link-table row has no id: keep its key, so the change says which row (e.g. which approver)
        IF v_diff <> '{}'::JSONB AND NOT (v_new ? 'id') THEN
            FOR v_key IN SELECT unnest(ARRAY['approver_id', 'site_id', 'person_id']) LOOP
                IF v_new ? v_key AND NOT (v_diff ? v_key) THEN
                    v_diff := v_diff || jsonb_build_object(v_key, v_new->v_key);
                END IF;
            END LOOP;
        END IF;
        IF v_diff <> '{}'::JSONB THEN
            INSERT INTO audit_log(entity_type, entity_id, action, changes, user_id, shift_id)
            VALUES (TG_TABLE_NAME, v_id, 'update', v_diff, v_user, v_shift);
        END IF;
        RETURN NEW;

    ELSIF TG_OP = 'DELETE' THEN
        v_id  := COALESCE(v_old->>'id', v_old->>'work_id', v_old->>'shift_id');
        INSERT INTO audit_log(entity_type, entity_id, action, changes, user_id, shift_id)
        VALUES (TG_TABLE_NAME, v_id, 'delete', v_old, v_user, v_shift);
        RETURN OLD;
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

-- updated_at helper
CREATE OR REPLACE FUNCTION touch_updated_at() RETURNS TRIGGER AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

-- Attach audit trigger to every business table
DO $$
DECLARE t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'people','users','units','sites','equipment_types','equipment',
        'approvers','outage_types','approval_rules',
        'shift_schemes','shift_types','shifts','shift_assignments','shift_constraints',
        'works','work_sites','work_outages','work_approvals',
        'incidents','incident_updates',
        'order_templates','orders',
        'handovers','handover_items','schedule_rules',
        'platforms','supernova_packages','map_settings','luxury_items','log_entries','contacts'
    ] LOOP
        EXECUTE format(
            'CREATE TRIGGER trg_audit_%1$s AFTER INSERT OR UPDATE OR DELETE ON %1$I
             FOR EACH ROW EXECUTE FUNCTION audit_trigger();', t);
    END LOOP;

    FOREACH t IN ARRAY ARRAY['people','sites','equipment','works','orders','schedule_rules',
                             'supernova_packages','map_settings','luxury_items','log_entries','contacts'] LOOP
        EXECUTE format(
            'CREATE TRIGGER trg_touch_%1$s BEFORE UPDATE ON %1$I
             FOR EACH ROW EXECUTE FUNCTION touch_updated_at();', t);
    END LOOP;
END $$;

-- ---------------------------------------------------------------------
-- 12. INTEGRITY TRIGGERS (category checks)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION check_person_category() RETURNS TRIGGER AS $$
DECLARE
    v_person   UUID;
    v_expected person_category := TG_ARGV[1]::person_category;
    v_actual   person_category;
BEGIN
    EXECUTE format('SELECT ($1).%I', TG_ARGV[0]) INTO v_person USING NEW;
    SELECT category INTO v_actual FROM people WHERE id = v_person;
    IF v_actual IS DISTINCT FROM v_expected THEN
        RAISE EXCEPTION 'person % must be of category %', v_person, v_expected
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_assignment_operator BEFORE INSERT OR UPDATE ON shift_assignments
    FOR EACH ROW EXECUTE FUNCTION check_person_category('person_id', 'shift_operator');
CREATE TRIGGER trg_approver_contact_other BEFORE INSERT OR UPDATE ON approvers
    FOR EACH ROW EXECUTE FUNCTION check_person_category('contact_id', 'other');

-- NOTE: junction tables without an `id` column (shift_assignments, work_sites,
-- work_approvals) log entity_id = their parent's id (shift_id / work_id); an update
-- also carries the row's other key (approver_id / site_id / person_id) as a plain value.

-- System event example (handover skipped), called by a scheduled job at shift end:
--   UPDATE handovers SET status = 'skipped' WHERE id = :id;
--   INSERT INTO audit_log(entity_type, entity_id, action, message, shift_id)
--   VALUES ('handovers', :id, 'system', 'Handover not performed', :shift_id);
