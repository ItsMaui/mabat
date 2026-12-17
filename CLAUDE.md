# MABAT (מבט) — System Specification

> Control, management & organization system for the Northern Command Comms/IT Operations Center
> (חמ"ל תקשוב, מתקא"פ צפון).
> Tagline in UI: **מבט** — "בקרה · ניהול · ארגון | חמ"ל תקשוב צפון"

This document is the single source of truth for building the system. Companion file: `db/schema.sql` (PostgreSQL schema, v1.1). See `README.md` for running the project.

---

## 0. Hard Constraints (read first)

1. **Classification.** Real data (site names, coordinates, outages, people) is classified. Development happens on an open network with **fake seed data only**. The production DB lives only on the IDF network. Never commit real data, never call external services/CDNs from production code.
2. **Offline-first deployment.** Assume the production network has **no internet**. All assets (fonts, icons, logos, JS libs) must be bundled locally. No Google Fonts, no CDN, no external APIs.
3. **Hebrew + RTL.** Entire UI is Hebrew, `dir="rtl"`. Use RTL-aware layout (logical CSS properties: `margin-inline-start`, etc.). Dates `DD/MM/YYYY`, times 24h `HH:MM`, timezone `Asia/Jerusalem`.
4. **Everything is audited.** Every create/update/delete on every entity must be recorded in `audit_log` with user, shift and timestamp. Implemented at the DB layer (triggers) — do not rely on per-endpoint logging.
5. **Code language.** Code, identifiers, DB columns, comments: English. UI strings: Hebrew (keep them in a single `he.json` / constants file).

---

## 1. Stack (confirmed)

| Layer | Choice | Why |
|---|---|---|
| DB | PostgreSQL 16 | Schema ready; triggers for audit |
| Backend | Python 3.12 + FastAPI + SQLAlchemy 2 + Alembic | Phase 2 needs `python-pptx` (daily order) and `OR-Tools` (shift scheduler) |
| Frontend | React 18 + Vite + TypeScript + TanStack Query + React Router | Simple, bundles fully offline |
| UI | Mantine 7 (native RTL via `DirectionProvider`), Tabler icons, Rubik (headings, numbers) + Assistant (text) from `@fontsource` (bundled) | No Tailwind — Mantine covers styling; CSS modules for the rest |
| Auth | Personal user per person, username + password (bcrypt), JWT in httpOnly cookie | Must work offline, no SSO dependency |
| PDF export | Browser print CSS first (no system deps); WeasyPrint only if needed | |
| Deploy | IDF network: Windows Server, no Docker — an offline bundle (`deploy/windows`, section 9). Development / demo: Docker Compose (db + api + web/nginx) | The network's software transfer allows 1,000 files / 10 GB |

**Conventions**
- `db/schema.sql` is the readable DDL reference; migration `0001` applies it verbatim. Later DB changes = new Alembic migration **and** update `schema.sql`.
- ORM classes in `backend/app/models.py` only *map* tables; they never create them.
- Writes go through the `AuditedSession` dependency, which sets `app.user_id` / `app.shift_id` on every transaction (`set_config(..., true)` = `SET LOCAL`) in an `after_begin` hook.
- Design: "day and night" (see `DESIGN.md`). Theme in `frontend/src/theme.ts`, shell/board tokens (`--mb-*`) in `global.css`. Appearance is light by day and dark after sunset (computed locally, `sun.ts`), or pinned per workstation from the top bar.
- UI strings only in `frontend/src/he.ts`. Date/time only through `frontend/src/format.ts`.
- Python `datetime` subtraction in the same zone is wall-clock; convert to UTC for real durations (DST).
- API errors: `{"detail": {"code", "field", "params"?}}` (`params` fill `{name}`-style placeholders); codes map to Hebrew in `he.ts → errors`. DB unique/FK/check violations are translated centrally (`app/errors.py`, constraint → field map).
- Descriptor CRUD uses `app/crud.py: register_crud` (list/get/create/patch, no hard delete) on the backend and `components/entity/EntityPage` (list, search, filters, drawer with details + history tabs) on the frontend. New descriptor = one `register_crud` call + one `EntityConfig`.
- Permissions: roles viewer < editor < approver < admin (section 4.9), enforced in the API (`app/permissions.py`); the UI hides what the role cannot do (`useCan()` in `auth.tsx`). Settings (approval rules, shift types, order templates, schedule rules, users) are admin-only (`admin_write=True` / `require_admin`, `RequireAdmin` route guard).
- Uploaded files (operator photos, order logos; `app/files.py`) live in `DATA_DIR` (docker volume `appdata`), served by `/api/files/photos/<name>` to logged-in users only. Max 2MB, JPG/PNG/WEBP checked by magic bytes.

---

## 2. Global UI

### 2.1 Top bar (sticky, every page)
- System logo + name **מבט** + tagline
- Logos: תקשוב פצ"ן, מתקא"פ צפון, פצ"ן (placeholders in `/assets/logos/`, swap later)
- Live date + time (updates every second)
- Current shift name + current shift operators (names). Several shifts can be active at once (overlapping schemes) — show all.
- User menu: **switch user** (החלף משתמש) and logout, available from every screen — used at shift change
- Settings menu (admin): manage all descriptors, approval rules, shift types, order templates, users, backups

### 2.2 Navigation
Dashboard · עבודות · תקלות · פקודות · משמרות · יומן מבצעי · חפיפה · ספר טלפונים · מתארים · מפה · דוחות · יומן עדכונים

---

## 3. Descriptors (מתארים) — the data foundation

All descriptors (all have `is_active`): list view with search/filter, create, edit, deactivate (soft delete), per-record history tab (from `audit_log`).

### 3.1 People (מתאר אנשים)
Single table `people`, field `category`:

| Field | Shift operator (סמב"צ) | Other |
|---|---|---|
| Full name | ✓ | ✓ |
| Rank | ✓ | ✓ |
| Phone | ✓ | ✓ |
| Personal number (מ.א) — unique | ✓ | ✓ |
| Regular / Reserve (סדיר / מילואים) | ✓ | ✓ |
| Photo | ✓ | ✗ |
| Red phone (טלפון אדום) | ✗ | ✓ |
| Color (`#rrggbb`, from a fixed palette) | ✓ | ✗ |
| Unit (יחידה, optional) — phone book | ✓ | ✓ |
| Position (תפקיד, optional) — phone book | ✓ | ✓ |

Form shows/hides fields by category. DB enforces with CHECK constraints.
Category is also enforced by triggers: only `shift_operator` can be assigned to shifts; an approver's contact must be `other`.
Photos are stored on a local volume served by the app (never external URLs).
An operator's color is chosen in the person form (default: the palette color used by the fewest active operators; the API picks it when omitted) and highlights their shifts on the board.

### 3.2 Units (יחידות)
Lookup table shared by people, sites, equipment, approvers and contacts.

### 3.3 Communication sites (מתאר אתרי קשר)
Name, responsible unit, grid reference (נ.צ).

**Grid reference (נ.צ):** Israeli Transverse Mercator (רשת ישראל החדשה, EPSG:2039), 6-digit easting / 6-digit northing in meters, stored as `"EEEEEE/NNNNNN"`. Input may separate them with `/`, `,` or spaces; the API normalizes and rejects anything else or a point outside a loose box around the region (`app/validation.py: GridRef`, 422 `invalid_grid_ref`; the form checks the same rule, `FormFields: parseGrid`). Applies to sites, equipment and supernova packages.

### 3.4 Equipment (מתאר כלים)
Type (lookup), equipment number, grid reference, status (`up` / `down` — למעלה / למטה), responsible unit.

### 3.5 Approvers (גורמים מאשרים)
Unit name + contact person (FK to `people`, category `other`).

### 3.6 Outage types (סוגי השבתה)
Lookup table used by works.

### 3.7 Approval rules (חוקי אישור)
Each rule: `trigger` → value → approver to add.

| trigger | value | effect |
|---|---|---|
| `site` | a specific site | adds approver when that site is in the work |
| `climbing` | — | adds approver when any site in the work has climbing (e.g. ק. אג"ם) |
| `outage_type` | a specific outage type | adds approver when that outage is in the work |

Managed in settings. No code changes needed when rules change.

### 3.8 Phase 2 descriptors
חבילות סופרנובה (implemented), אמצעי יוקרה (implemented), map view (implemented).

**Supernova packages (חבילות סופרנובה)** — table `supernova_packages` (migration 0009), screen `/descriptors/supernova`, API `/api/supernova-packages` (`register_crud`):

| Field | Column | |
|---|---|---|
| חבילה / ID | `package_code` | required, unique |
| מספר סיריאלי | `serial_number` | required |
| פלטפורמה | `platform_id` | required, lookup `platforms` (descriptor tab "פלטפורמות") |
| מספר ערכה | `kit_number` | optional |
| מסגרת נוכחית | `unit_id` | required, from units |
| תת מסגרת | `sub_unit` | optional text |
| מסגרת מקורית | `origin_unit_id` | optional, from units |
| חזל"ש | `chazlash_at` | optional date + time (naive input = Israel time); the list marks a past one red, one within 7 days orange |
| קבוע / לא קבוע | `is_permanent` | |
| דלוק / כבוי | `is_on` | the list badge toggles it |
| נ.צ | `grid_ref` | optional; with it the package shows on the map |

**Luxury items (אמצעי יוקרה)** — table `luxury_items` (migration 0010), screen `/descriptors/luxury`, API `/api/luxury-items` (`register_crud`):

| Field | Column | |
|---|---|---|
| פלטפורמה | `platform_id` | required, the shared `platforms` list |
| מיקום | `location` | optional text |
| אחריות | `unit_id` | required, from units |
| תת יחידה | `sub_unit` | optional text |
| אנטנת סופרנובה | `supernova_package_id` | optional; a package is the antenna of one item at most (unique, 409 `unique`); the list links it to the package's row in the supernova descriptor (`?open=<id>`); the form offers only free packages |

Above the list, an overview of the active items (`pages/descriptors/LuxurySummary.tsx`, through `EntityConfig.summary`): a tile per platform with its count (and the total), and a unit × platform table with row and column totals. A click filters the list by platform, unit, or both; the total tile clears it.

**Map (`/map`, nav "מפה")** — Leaflet + proj4, bundled (no CDN). Sites (diamonds), equipment (circles, green up / red down) and supernova packages (squares, green on / gray off) at their נ.צ, converted ITM → WGS84 in the browser (`pages/map/itm.ts`). Layer toggles with counts, search (name / number / נ.צ), a click shows the record with a link to it (`?open=<id>`), the cursor's נ.צ, an ITM grid (1 / 5 / 10 / 20 km by zoom, labelled in km). Records without a valid נ.צ are counted, not shown.
- Background: the IDF network's tile server, set by an admin on the map page (`map_settings`: `tile_url` with `{z}/{x}/{y}`, `max_zoom`; `GET/PUT /api/map-settings`, 422 `invalid_tile_url`). The browser loads tiles straight from that server. Without one, a bundled outline (Natural Earth coastline, Sea of Galilee, Dead Sea — public domain, `pages/map/region.json`, no borders) and the grid.

---

## 4. Modules

### 4.1 Works & Activities (עבודות ופעילויות) — MVP

**Create/edit form:**
- Sites — multi-select
- Purpose — short text
- Hours — from/to, 24h
- Dates — date range
- Hours are a daily window; `time_to <= time_from` means it crosses midnight
- Per selected site: climbing yes/no; if yes → height in meters (required, > 0)
- Outages — multi-select of outage types; per outage a from/to **date+time** (`starts_at`/`ends_at`, inside the work's dates)
- Executor — select from people
- Approvers — **auto-derived, read-only**: union of all matching approval rules (sites + climbing + outages), de-duplicated. Recomputed on every save. (`work_required_approvers` view → sync into `work_approvals`.)

**Approval tracking:** each approver row has status `pending` / `approved` / `rejected`, who updated it, when, optional note.

**Work status flow:**
`draft` → `pending_approval` → `approved` → `in_progress` → `done` | `cancelled`
- Auto-move to `approved` when all approvers are `approved`.
- Any `rejected` blocks approval (stays `pending_approval`, flagged).
- Editing sites/climbing/outages on a pending work resyncs approvers (keep existing statuses for approvers that remain).

**List view:** filter by date range, site, status, executor. Highlight works for today/tomorrow.

**Implementation notes**
- Engine in `backend/app/works.py`: `sync_approvals` makes `work_approvals` equal the `work_required_approvers` view (remaining approvers keep their status), then `derive_status`: while `pending_approval`/`approved`, status is `approved` iff every approval is `approved` (no approvers = approved). Manual transitions (`POST /works/{id}/status`) follow `TRANSITIONS`; `approved` is never set by hand.
- Editing is allowed in `draft` / `pending_approval` / `approved` (409 `work_locked` otherwise); approvals can change only while `pending_approval` / `approved`.
- `POST /works/approvers-preview` gives the live derived approvers (with reasons) for the form.
- Outages must lie within the work's window: `date_from 00:00` … `date_to` end (`+1 day time_to` when the window crosses midnight). Naive datetimes = Israel time.
- Audit of link tables (`work_sites`, `work_approvals`, `shift_assignments`) is stored under the parent's id; an update also records the row's other key as a plain value. A work's history includes its child rows (`app/api/audit.py: CHILDREN`).

### 4.2 Incidents (תקלות) — MVP
- Fields: site and/or equipment (at least one), description, opened at (default now). **No severity.**
- Status: `open` → `in_progress` → `waiting_external` → `closed` (closed_at set on close).
- Updates thread per incident (free text, author, time).
- List: default shows non-closed; filters by status, site, equipment, date.

**Implementation notes**
- API `backend/app/api/incidents.py`. Any status can follow any other (`POST /incidents/{id}/status`, optional `note` posted as an update); closing stamps `closed_at`, reopening (`open`) clears it. A closed incident takes no edits or updates until reopened (409 `incident_closed`).
- `opened_at` defaults to now, may be set back in time, never in the future (5 min slack). The date filter matches the Israel calendar day of `opened_at`.
- The detail view's thread merges the opening, `incident_updates` and the status changes read from `audit_log` (`status_events`) — no extra table.
- The list shows each incident's age, escalating in color (under 4h, under 24h, beyond).

### 4.3 Orders (פקודות) — MVP
- List of orders.
- Create from a template. Templates are JSON field definitions (`order_templates.schema`), orders store values (`orders.content`).
- Export to PDF (RTL, print-ready).
- Phase 2: multiple templates (implemented).

**Implementation notes**
- A template is a list of fields (`order_templates.schema = {"fields": [...]}`, checked by `backend/app/orders.py`): `key`, `label`, `type` (`text` / `date` / `select` / `textarea` / `section`), `required`, `options` (select), `banner` (one select at most: the classification, printed at the top and bottom of every page). Migration 0005 creates the general template (סיווג, תאריך, סימוכין, גורם מוציא, sections מצב / משימה / ביצוע / מנהלה / פיקוד וקשר, תפוצה, חותם). Admins edit it at `/settings/order-templates` (add, remove, reorder fields, live preview); `PUT /api/order-templates/{id}`. Removing a field hides its values in existing orders.
- Two fixed logos (top right / top left of the first page) belong to the template: `schema.logos = {right, left}`, uploaded by admins in the template settings (`POST/DELETE /api/order-templates/{id}/logos/{right|left}`, JPG/PNG/WEBP up to 2MB, stored in `DATA_DIR/logos`, served by `/api/files/logos/<name>` to logged-in users). Editing the fields keeps them.
- **Multiple templates** (phase 2): admins create a template (empty, or a copy of another: fields + its own copies of the logo files, `POST /api/order-templates {name, fields, copy_from?}`), deactivate / reactivate it (`PUT … {is_active}`, column `order_templates.is_active`, migration 0008) and delete it only while no order uses it (409 `template_in_use`). The last active template stays (409 `last_active_template`). An inactive template keeps its orders (they stay editable) but new orders refuse it (422 `inactive_reference`). Settings screen: a tile per template (fields, orders, inactive) above the editor (`?open=<id>`); actions menu: duplicate, deactivate, delete. "פקודה חדשה" on the orders list asks for the template when several are active (`/orders/new?template=<id>`). The daily order takes its logos and classification choices from a chosen active template (`template_id`, default: the first active one with logos).
- API `backend/app/api/orders.py`: `/api/orders` list / get / create / update / delete. `content` keeps only the template's keys, trimmed; a missing required value, a bad date or an option not in the list is a 422 on `content.<key>`. An order's template cannot change.
- Screens: list `/orders` (search in title and content), form `/orders/new` and `/orders/:id` (with history), paper view `/orders/:id/print` outside the app shell: A4, RTL; the browser prints it or saves it as PDF (no server dependency). Document layout from the template order: leading short fields = header grid, then the title, numbered sections, labelled long texts, trailing short fields = signature (`pages/orders/shared.ts: layout`). The classification sits in the table head and foot, which the browser repeats on each page.

### 4.4 Shifts (משמרות) — MVP manual
- Shift types belong to a **shift scheme** (תצורת משמרות). Seeded schemes:

  | Scheme | Shifts |
  |---|---|
  | 8-8-8 | בוקר 08:00–16:00 · צהריים 16:00–00:00 · לילה 00:00–08:00 |
  | 12-12 | בוקר 08:00–20:00 · לילה 20:00–08:00 |
  | 12-8-8 | בוקר 09:00–17:00 · צהריים 13:00–21:00 · לילה 21:00–09:00 (**overlap** 13:00–17:00) |
- Shift types configurable (name, start time, end time; may cross midnight).
- Concrete shift times are built from Asia/Jerusalem wall-clock times, so DST nights are 1h shorter/longer.
- Overlaps are allowed: "current shift" may be several shifts. For the audit stamp, a user's shift is the active shift they are assigned to, otherwise the most recently started active shift.
- Weekly board (Sunday–Saturday): **columns = days** (across the top), **rows = shift names** (בוקר / צהריים / לילה, merged across schemes; a cell whose hours differ from the row's shows its own hours; a row the day's scheme has no shift for is merged into the neighbouring shift's cell, e.g. a 12-12 morning spans בוקר + צהריים); assign one or more **shift operators only** per shift.
- **A shift's day:** a day runs from its scheme's first shift. A shift type that starts before the scheme's first type (8-8-8 night at 00:00, before the 08:00 morning) is the night that *ends* the previous day: Tuesday's night = Tuesday→Wednesday 00:00–08:00. So 8-8-8 and 12-12 days both run 08:00→08:00 (`app/shifts.py: DayRules`).
- An empty cell offers **הוספת משמרת** (`POST /shifts/single`) to add back a missing shift, refused if it overlaps another scheme's shift.
- In each board cell every assigned operator gets their own block filled with their color (two operators = two colored blocks with their names); thick lines separate the shifts.
- **The scheme is chosen per day** (menu in each day's header, e.g. Monday 8-8-8, Tuesday 12-12): `PUT /shifts/day-scheme` rebuilds that day's shifts, removing its assignments after a confirmation. Refused once a shift of the day has started or has a handover. **Day boundary fitting:** the next day's first shift starts exactly when the previous day's last shift ends — on overlap (12-8-8 night until 09:00 → the next 8-8-8 morning starts 09:00) and on a gap of up to 4h (8-8-8 night until 08:00 → the next 12-8-8 morning starts 08:00). Fitted shifts keep their operators; the board shows their actual hours and the UI lists the adjustments. A new shift already covered by an adjacent day's shift is not created, an adjacent **empty** shift fully covered by a new one is removed. Any other overlap with an adjacent shift needs a decision per shift (`POST /shifts/day-scheme/preview` lists them; the UI asks): **keep** it (the overlapping new shift is not created), **replace** it (deleted with its assignments) or **move** its operators onto the new shift. Without a decision for every overlap nothing changes.
- A scheme's `is_active` means "available"; which scheme a day uses is decided by the shifts generated for it. Generating creates the missing shifts for a date range from one scheme, skips existing ones, and refuses days where it would overlap shifts of a **different** scheme.
- An empty shift (no operators, no handover) can be deleted; otherwise it stays.
- Assignment rules: an operator cannot be on two overlapping shifts (blocked, e.g. 12-8-8 morning + noon). An overlapping constraint is a **warning** only (shown on the board and in the picker).
- Constraint submission: per person (operators only), date-time range + reason; editable and deletable. The UI sends naive `YYYY-MM-DDTHH:MM`, which the server reads as Israel time.
- Weekly load panel: shifts and hours per operator.
- Current shift is derived from `now()` and shown in top bar.
- **Automatic weekly schedule** (phase 2, implemented): rule set + optimal schedule with OR-Tools CP-SAT, respecting constraints (below).

**Automatic schedule — implementation notes**
- Rules: table `schedule_rules` (one row, migration 0006): operators per shift, minimum rest between shifts (hours), max shifts / nights / hours per operator per week. `GET /api/schedule-rules` (everyone), `PUT` (admin). A night shift covers 03:00; a weekend shift starts Friday from 14:00 or on Saturday.
- Engine `backend/app/scheduling.py: plan_week(week_start, mode)`. Hard: active shift operators only; no overlapping shifts and at least `min_rest_hours` between two shifts of one operator (also against the shifts 2 days before / after the week); a constraint (אילוץ) blocks every shift it overlaps; the weekly caps. Soft, by weight: fill every seat, then fairness (max − min of hours, nights, weekend shifts, shift count among the operators), then — in `replace` mode — as few changes as possible. Modes: `fill` keeps today's assignments and only fills empty seats; `replace` re-plans every shift that has not started. Started shifts and shifts with a handover are never touched; their operators count toward the caps (a cap can then be exceeded; the UI flags it). One solver worker and a deterministic time budget: the same input always gives the same schedule (about 1 s a week).
- API: `POST /api/shifts/auto/preview {week_start, mode}` → per shift the proposed operators, `changed`, `locked`, `unfilled` seats, plus per-operator load (shifts, hours, nights, weekend). Nothing is saved. `POST /api/shifts/auto/apply {week_start, assignments}` writes the shifts that differ in one transaction (audited as ordinary assignments); a locked shift → 409 `shift_locked`, an overlap → 409 `assignment_overlap`.
- Screen: "שיבוץ אוטומטי" on the shift board opens a panel (mode, rules, admin edits them); the computed plan is shown on the board itself (proposed cells outlined, empty seats marked) until it is saved or discarded.
- Migrations after 0001 must be idempotent: a fresh install runs 0001 = the current `db/schema.sql`, then every later migration on top.

### 4.5 Handover Report (דו"ח חפיפה) — MVP, key feature

**Timeline (per outgoing shift):**

| When | What |
|---|---|
| `ends_at − 30 min` | Draft generated (status `pending`); outgoing shift writes free-text notes |
| `ends_at` | System locks (read-only except the handover screen) |
| incoming signs | status `completed`, lock released |
| `ends_at + 60 min` (grace) | not signed → status `skipped`, lock released, system `audit_log` entry |

The incoming shift of a handover is the shift starting at the outgoing `ends_at`, or, with overlapping schemes, the shift that is already active then (e.g. 12-8-8: morning ends 17:00 → handover to noon).

**Generation:** snapshot into `handover_items`:
- Incidents opened / closed / still open during the shift
- Works done, pending approval, or scheduled for the next shift
- Active outages
- Equipment that changed status
- Free-text notes from the outgoing shift

Each item stores a frozen `summary` text + a link (`entity_type`, `entity_id`) to the live record, and `is_open`.

**Incoming shift onboarding checklist:**
- Every item has an "עברתי" checkbox (acknowledged by, at).
- Sign/complete button enabled only when all open items are acknowledged.

**System lock:**
- From the outgoing shift's end until the handover is completed, the whole system is **read-only** — only the handover screen is writable. Login / logout / switch user always work.
- Enforce in API middleware (system is locked iff the `system_lock` view returns a row), not only in UI.
- **Grace period: 60 minutes.** If not completed by then → lock releases, handover status = `skipped`, and a system entry is written to `audit_log`: "לא בוצעה חפיפה" + shift + operators. Needs a scheduler job (e.g. APScheduler) running every minute (also generates the drafts).

**History:** from any shift, view the handover reports of the last 2 shifts.

**Implementation notes**
- Engine `backend/app/handovers.py`, API `backend/app/api/handovers.py`, screen `/handover`. A background thread (`app/scheduler.py`, every 30 s, `pg_try_advisory_xact_lock` so several workers are safe; `SCHEDULER_ENABLED=false` turns it off) runs `tick`: generates the draft from `ends_at − 30 min` (late generation still happens inside the grace period), re-syncs its items on every tick until `ends_at` (acknowledgements of items that stay are kept), then the items are frozen; after `ends_at + 60 min` a pending handover becomes `skipped` with an `audit_log` row (`action 'system'`, message `Handover not performed`, `changes` = shift label + operators).
- No handover when there is no incoming shift; the incoming shift is the one starting at `ends_at`, else the one active then (a shift is incoming for one handover only).
- Items: incidents still open (opened before the shift end) or closed during the shift; works in progress / pending approval / approved and overlapping the incoming shift / set to `done` during the shift (from `audit_log`); outages of approved / in-progress works active at the shift end or starting during the incoming shift; equipment down now or back up during the shift. `handover_items.kind` (migration 0004) says why an item is listed; the UI labels it (`he.ts → handover.kinds`). `summary` is frozen data text (names, description).
- Lock: router dependency `app/lock.py` on every `/api` route — writes (non-GET) answer 423 `system_locked` while the `system_lock` view has a row, except `/api/auth/*` (login, logout, password) and `/api/handovers*`. The UI polls `/handovers/status` every 30 s and shows a banner on every screen (and a dot on the nav item while a handover is open).
- Signing (`POST /handovers/{id}/complete`) is allowed once every open item is acknowledged (409 `handover_open_items` otherwise), also before the shift end. Notes and acknowledgements can change only while `pending` (409 `handover_closed`).

### 4.6 Audit Log (יומן עדכונים) — MVP
- DB trigger on every business table writes to `audit_log`: entity type, entity id, action, changed fields `{field: {old, new}}`, user, shift, timestamp.
- Backend must set per transaction: `SET LOCAL app.user_id = ...; SET LOCAL app.shift_id = ...;`
- UI: history tab on every entity page + central log screen with filters (entity type, user, shift, date range). Show field names in Hebrew via a mapping.
- Audit log is append-only. No update/delete endpoints.
- `users.password_hash` is never copied into the log; a password change is recorded as `{"password_hash": {"old": "[REDACTED]", "new": "[REDACTED]"}}`.

**Implementation notes**
- Entity history: `GET /api/audit/{type}/{id}` (the drawer's history tab), including child rows (`CHILDREN` in `app/api/audit.py`).
- Central log: `GET /api/audit` (screen `/audit`), newest first, paged by `before=<id>` (`next_before`). Filters: `date_from`/`date_to` (Israel days), `group` (repeatable; a record type with its child tables, e.g. `works` = works + sites + outages + approvals), `user` (user id, or `system` = no user), `shift_id`, `action` (repeatable). Each entry carries the record it belongs to (`record_type`/`record_id`, a child row → its parent) and the record's live label. `GET /api/audit/filters` lists the users and shifts that appear in the log for the picked dates.
- The screen groups entries by day, expands the changed fields (field names via `he.ts → fields`, values via the shared `formatValue`), and links to the record: works, incidents, descriptors and settings pages open it from `?open=<id>`.

### 4.7 Dashboard — MVP
Cards/widgets:
- Open incidents (count + list)
- Works today and tomorrow
- Works waiting for approvals
- Active outages now
- Equipment currently `down`
- Current and next shift (with operator photos)
- Last handover status (completed / skipped)

Auto-refresh (polling every 30–60s is fine for MVP).

**Implementation notes**
- One read-only snapshot: `GET /api/dashboard` (`backend/app/api/dashboard.py`), polled every 30 s by the home screen `/`.
- Contents: current and next shifts; open incidents (oldest first); works today / tomorrow (draft…in progress, by their date range); works pending approval (not yet ended); outages of approved / in-progress works active now, plus those starting in the next 24 h; active equipment that is `down`, with `down_since` from `audit_log` (last status change or creation); the pending handover (draft or locking) and the last finished one (completed / skipped).
- Screen: a "watch band" in the shell's night color (current shift, time left and a progress track, operators with photos; next shift; handover state) above panels for incidents, works, outages, approvals and equipment. Every item links to its record (`?open=<id>`).

### 4.8 Daily Order → PowerPoint — Phase 2 (implemented)
Aggregate all system data into a formatted `.pptx` from a fixed template (`python-pptx`), RTL Hebrew.

**Implementation notes**
- `GET /api/daily-order?day=YYYY-MM-DD&classification=…` (any logged-in user) returns the deck, built on the fly from live data (`backend/app/daily_order.py`; nothing stored). Screen: "פקודת יום" on the orders list (day: today / tomorrow / any; with several active order templates, which one gives the logos; classification from that template's banner options, required when it has them).
- Fixed design in code, 16:9, the app's night/sun palette, font Arial (present on every office machine): a title slide (the order template's two logos — a WEBP logo is converted to PNG, PowerPoint has no WEBP — the day, figures: operators on shift, works, outages, open incidents, equipment down) then one section each — the day's shifts (by `DayRules` day), works active that day (sites + climbing, daily hours, executor, status, approvals), outages overlapping the day, open incidents (age, status), equipment `down` (since, from `audit_log`). Long tables continue on more slides ("(המשך)"); an empty section says so. Classification at the top and bottom of every slide, page numbers in the footer.
- RTL: python-pptx has no switch — paragraphs get `rtl="1"`, runs `lang="he-IL"` + a complex-script font, tables `rtl="1"`; numbers, times and ranges are wrapped in LRE…PDF so they read left to right.
- The document's Hebrew text lives in `app/daily_order.py: T` (server-generated document; UI strings stay in `he.ts`).

### 4.9 Roles & permissions — Phase 2 (implemented)
View / edit / approve / admin. Each role can do everything the previous one can.

| Role (`users.role`) | Can |
|---|---|
| `viewer` צפייה | read everything (incl. the daily order); change only their own password |
| `editor` עריכה | works, incidents, shifts and constraints, handovers, orders, descriptors |
| `approver` אישור | + set works' approval statuses |
| `admin` מנהל | + settings and users |

**Implementation notes**
- `users.role` (enum `user_role`, default `editor`) replaced `is_admin` in migration 0007 (admins → `admin`, everyone else → `approver`, so nobody lost an ability). `User.is_admin` remains as a property; `/api/auth/me` returns `role` and `is_admin`.
- API (`backend/app/permissions.py`): router dependency `enforce_role` on every `/api` route refuses a viewer's writes (403 `forbidden_editor`; `/api/auth/*` always allowed); `PATCH /works/{id}/approvals/{approver}` needs `approver` (403 `forbidden_approver`); settings need `admin` (403 `forbidden_admin`). An admin cannot demote or deactivate themself (409 `self_lockout`).
- UI: `useCan()` → `{edit, approve, admin}`. A viewer gets no create / edit / status buttons, read-only forms (descriptors, orders), a read-only board (no assigning, generating, scheme menu or auto schedule), a read-only handover, and a "צפייה בלבד" badge in the top bar. Non-approvers see approvals without the controls. Admins pick the role in Settings → Users.
- Seed: `admin` admin, `noa` / `itay` approvers, the other operators editors, `viewer` read only.

### 4.10 Excel export — Phase 2 (implemented)
Every list exports to `.xlsx` as shown (after search and filters): an "Excel" button next to the list's title (descriptors and settings through `EntityPage`, works, incidents, orders, the loaded entries of the audit log).

**Implementation notes**
- Built in the browser (`write-excel-file`, bundled; no server, no network): `frontend/src/export.ts: exportXlsx(name, cols, rows)` — one right-to-left sheet, bold header, column widths from the content, file `<list name> DD-MM-YYYY.xlsx`. `components/ExportButton.tsx` is the button.
- Columns: `EntityPage` derives the text of each column (`Column.text`, else the cell when it renders plain text, `x_id` → `x_name`, enums, yes/no, date-times); the other lists define `XCol`s (`WORK_COLS`, `INCIDENT_COLS`, `orderCols`, `auditCols`). Dates and times as in the UI (`format.ts`).

### 4.11 Alerts (התראות) — Phase 2 (implemented)
A bell in the top bar with the number of alerts this user has not seen yet (red when one of them is critical) and the list; a click opens the record (`?open=<id>`).

| kind | when | severity |
|---|---|---|
| `incident_stale` | an incident open more than 24 h | critical after 72 h |
| `chazlash_passed` / `chazlash_soon` | an active supernova package's חזל"ש passed / within 7 days | critical / warning |
| `outage_soon` | an outage of an approved / in-progress work starting within 2 h | warning |
| `work_unapproved` | a draft / pending work starting within 24 h | critical once its start passed |
| `work_rejected` | the same, with a rejected approval | critical |
| `equipment_down` | active equipment `down` more than 24 h (since, from `audit_log`) | warning |

**Implementation notes**
- `GET /api/alerts` (any logged-in user; `backend/app/api/alerts.py: compute_alerts`), computed live from the data, nothing stored; thresholds are constants at the top of the file. Each alert: `id` = kind + severity + record (stable, so a change of severity is new), `entity_id` (an outage → its work), `title` / `detail` (data text), `at`. Critical first, then by `at`.
- UI `components/AlertsMenu.tsx`, polled every 60 s. Seen ids live in the browser (`localStorage`, per username): closing the list or "סימון הכול כנקרא" marks what it showed.


### 4.12 Reports (דוחות) — Phase 2 (implemented)
Screen `/reports` (nav "דוחות", every role): trends over a date range — last 7 / 30 / 90 days, this month, or a custom range (up to 366 days).

- KPI tiles, each against the previous range of the same length: incidents opened, median time to close, incidents open at the end, works done (of active), outage hours, equipment availability.
- Charts, each with a table view and an Excel export: incidents opened / closed over time (by day up to 31 days, by week up to 120, else by month); incidents by site (opened, still open, median time to close); equipment with the most down time (links to the record); works by status (one segmented bar); outage hours by outage type; operator load (shifts, hours, nights).

**Implementation notes**
- `GET /api/reports?date_from&date_to` (`backend/app/api/reports.py`), computed live, nothing stored. Days are Israel calendar days; 422 `range_order` / `range_too_long` (`max`).
- Incidents: opened / closed by `opened_at` / `closed_at` in the range. Works: overlapping the range (`works` KPI excludes cancelled). Outages: of approved / in-progress / done works, hours clipped to the range. Equipment availability = 1 − down time / observed time, from the status changes in `audit_log` (observed from the range start or the equipment's creation until the range end or now); the KPI is the mean over active equipment. Operators: shifts starting in the range; a night covers 03:00 (`scheduling.is_night`).
- Charts are small in-house SVG / HTML components (`frontend/src/components/charts/`: `TrendChart`, `RankBars`, `SegmentBar`, `Legend`), no chart library. Series palette validated for colour-blind separation, light and dark (`Charts.module.css`).
- Seed: 90 days of fake history (closed incidents, past works with outages and approvals, equipment status changes backdated in `audit_log`, 8 weeks of past shifts), so the screen has data to show.


### 4.13 Global search (חיפוש) — Phase 2 (implemented)
A search field in the top bar (also Ctrl+K / ⌘K or `/` from anywhere) opens a dialog that finds any record as you type: works (purpose, site), incidents (description, site, equipment number), orders (title, content), people (name, מ.א, phone), sites (name, נ.צ), equipment (type, number, נ.צ), supernova packages (code, serial, kit), luxury items (platform, location, sub-unit), units. Results are grouped by kind (6 each, active first, then newest), with the record's status; arrows + Enter or a click open it (`?open=<id>`).

**Implementation notes**
- `GET /api/search?q=` (`backend/app/api/search.py`, any logged-in user): case-insensitive substring (`ILIKE`, `%` and `_` are literal), at least 2 characters. One SQL per kind in `QUERIES`; `more` says a kind has more than shown.
- UI `components/GlobalSearch.tsx`.


### 4.14 Wall display (מסך קיר) — Phase 2 (implemented)
`/wall` (the TV icon in the top bar): for the operations center's wall screen. Full screen, no menus; a slim bar with the current shift, the clock and the controls. It rotates between screens: the dashboard (4.7), the map (3.8, without its tools) and the live alerts in large cards (4.11). Each screen refreshes its data when it comes up (the dashboard also every 30 s).

**Implementation notes**
- `frontend/src/pages/wall/WallPage.tsx`, outside the app shell. Settings per workstation (`localStorage` `mabat-wall`): which screens, seconds per screen (30 s – 5 min), display size (100 / 125 / 150 %, CSS `zoom`). Keys: space pauses / resumes, arrows change screen, F toggles full screen. The pointer and the controls fade after 4 s without movement. The lock banner shows here too.
- The session stays alive while the wall runs: `POST /api/auth/refresh` (every hour) issues a fresh token for the logged-in user.


### 4.15 Operations log (יומן מבצעי) — Phase 2 (implemented)
Screen `/log` (nav "יומן מבצעי"): what happened during the shift, in order — calls, reports, instructions, events, notes. A quick entry box on top (Ctrl+Enter writes): the text, a kind, the time (default now; a typed time after now means yesterday), an optional link to one record (an open incident, a live work, a site or equipment) and "important for the handover". Below, the entries by day, newest first, with a mark where each shift starts; filters: dates (default the last 3 days), kind, text, important only. Each entry can be edited or deleted (both kept in the audit log); Excel export.

| Field | Column | |
|---|---|---|
| מועד | `occurred_at` | default now, never in the future (5 min slack; 422 `occurred_in_future`) |
| סוג | `kind` | `event` אירוע / `report` דיווח / `call` שיחה / `instruction` הנחיה / `note` הערה |
| רישום | `body` | required, up to 4000 chars |
| חשוב לחפיפה | `is_important` | |
| קישור | `site_id` / `equipment_id` / `incident_id` / `work_id` | optional |
| משמרת | `shift_id` | set by the server: the shift at `occurred_at` (the writer's own shift when several are active) |

**Implementation notes**
- Table `log_entries` (migration 0011), API `backend/app/api/log.py`: `GET /api/log?date_from&date_to&kind&important&q&shift_id&record_id` (newest first, up to 1000), `POST`, `PUT /{id}`, `DELETE /{id}`. Editors and up write; viewers read.
- Handover (4.5): every entry of the outgoing shift is an item (`entity_type 'log_entry'`): `log_important` must be acknowledged ("עברתי"), `log_entry` is for reading. Daily order (4.8): a section with the day's important entries.
- Seed: a few entries per shift over the last 3 days.


### 4.16 Backups (גיבויים) — Phase 2 (implemented)
Settings → גיבויים (`/settings/backups`, admin): the whole database (the audit log included) and the uploaded files (photos, logos) in one zip. A daily automatic backup, "גיבוי עכשיו", download, upload of a backup file (from another machine or downloaded earlier), delete, and restore.

**Restore** replaces all the data with the backup's, after typing "שחזור" to confirm. A backup of the current state is made first (`before-restore`), so a restore can be undone. It runs in one transaction (all or nothing), then puts the files back. The audit log gets a system entry ("הנתונים שוחזרו מגיבוי") with who restored and from which backup.

**Implementation notes**
- Engine `backend/app/backups.py`, API `backend/app/api/backups.py` (`require_admin`): `GET /api/backups`, `POST /api/backups`, `GET /{name}/download`, `DELETE /{name}`, `POST /upload` (multipart, up to 2 GB), `POST /{name}/restore {confirm: true}`. Errors: 404 `backup_not_found`, 422 `backup_invalid` / `backup_newer` / `confirm_required`, 409 `backup_busy` (a lock held too long).
- File `mabat-YYYYMMDD-HHMMSS-<auto|manual|upload|before-restore>.zip`: `manifest.json` (format, created_at, schema revision, row counts, file list), `db/<table>.csv` per table (`COPY … CSV HEADER`), `files/…`. No `pg_dump`: plain `COPY` from Python, so the API image needs no PostgreSQL client and a backup moves between machines and Postgres versions.
- A backup is a consistent snapshot (a `REPEATABLE READ, READ ONLY` transaction). A restore truncates every table, loads them parents-first with user triggers off (rows come back as they were; foreign keys are still checked) and resets the sequences. A backup from an older schema revision restores into the columns both have (new columns take their defaults); one from a newer revision is refused.
- Where: `BACKUP_DIR` (default `DATA_DIR/backups`, i.e. the `appdata` volume; better a separate disk or mount in production). Automatic: every day from 02:30 Israel time (the scheduler thread; advisory lock across workers; `BACKUPS_ENABLED=false` turns it off), keeping the newest 14 automatic and 5 `before-restore` backups; manual and uploaded ones stay until deleted. Copying backups off the server is the operators' job (download).


### 4.17 Phone book (ספר טלפונים) — Phase 2 (implemented)
Screen `/phonebook` (nav "ספר טלפונים", every role): every active person and general line, grouped by unit, with the phone and red phone in their own columns. A click on a number copies it (the workstations have no dialer). On top, who is on shift right now with their numbers. Search by name, rank, position, unit or any part of a number (dashes and spaces ignored); show all / operators / other people / approvers / lines; a unit filter; Excel export and a print view.

- People got an optional unit (`people.unit_id`) and position (`people.position`, תפקיד), migration 0012.
- **Lines that are not people** (call centers, duty desks, general numbers): table `contacts` (migration 0012), descriptor tab "מוקדים ומספרים" (`/descriptors/contacts`, API `/api/contacts`, `register_crud`): name, unit (optional), phone, red phone (at least one of the two: 422 `contact_number_required`), notes. Audited; in the global search.
- `GET /api/phonebook` (`backend/app/api/phonebook.py`): the active people and contacts, each with `approver_units` (the active approving units the person is the contact for) and `on_shift` (the names of the active shifts they are assigned to). The screen filters in the browser. Editors get a pencil to the record in the descriptors.

### 4.18 Record timeline (ציר זמן) — Phase 2 (implemented)
A "ציר זמן" tab in the drawer of every site and piece of equipment (between the details and the field-by-field history): everything that happened there over the last 30 / 90 / 365 days, newest first, by month, each linking to its record.

- Site: incidents opened / closed, works at the site (planned ones on top, marked) and their outages, operations log entries linked to the site. Figures: incidents opened, open now, median time to close, works, outage hours (approved / in progress / done, up to now), log entries.
- Equipment: the same incidents and log entries, plus every up / down change (who, from `audit_log`), a status strip over the period (green up / red down, to scale), the current status and since when. Figures: availability (1 − down time / observed time), downs, hours down.
- `GET /api/timeline/{sites|equipment}/{id}?days=` (`backend/app/api/timeline.py`, 1–3650 days, default 90), computed live; UI `components/entity/TimelineTab.tsx`, added through `EntityConfig.tabs`.

---

## 5. Data Model Summary

See `db/schema.sql` for full DDL. Tables:

```
people, users (role), units, sites, equipment_types, equipment, platforms, supernova_packages, luxury_items,
approvers, outage_types, approval_rules,
shift_schemes, shift_types, shifts, shift_assignments, shift_constraints, schedule_rules,
works, work_sites, work_outages, work_approvals,
incidents, incident_updates, log_entries, contacts,
order_templates, orders,
handovers, handover_items, map_settings,
audit_log
Views: work_required_approvers, system_lock
Functions: audit_trigger(), touch_updated_at(), check_person_category()
```

Alembic migration `0001` applies `db/schema.sql` (triggers/views included) as raw SQL.

---

## 6. Build Order

Status: ✅ = done.

1. ✅ **Scaffold** — Docker Compose, FastAPI, React+Vite, RTL base layout, auth (login, current user).
2. ✅ **DB + seed** — apply schema; write `seed.py` generating fake units, people, sites, equipment, approvers, rules, shift types, a week of shifts.
3. ✅ **Descriptors CRUD** — all lookup/descriptor screens + settings.
4. ✅ **Top bar + shifts (manual)** — current shift resolution, weekly board, constraints.
5. ✅ **Works + approval engine** — form, auto-derived approvers, approval statuses, status flow.
6. ✅ **Incidents.**
7. ✅ **Handover + lock** — generation job, checklist, middleware lock, skip job, last-2 history.
8. ✅ **Audit log UI** — entity history tabs + central screen.
9. ✅ **Dashboard.**
10. ✅ **Orders** — template, form, PDF export.

Each step: working end-to-end before moving on.

---

## 7. MVP Done Criteria

The operations center uses מבט for a full week for works, incidents, shifts and handovers **without falling back to Excel/WhatsApp**.

---

## 8. Open Decisions

- [x] **Auth model:** personal user per person; switch user from any screen.
- [x] **Stack confirmation** (section 1).
- [x] **Shift types:** three schemes (section 4.4).
- [x] **Handover grace period:** 60 min; draft 30 min before shift end.
- [ ] **Order template:** exact fields. MVP ships a general template, editable in settings.
- [x] **Grid reference format:** ITM (רשת ישראל החדשה) 6+6 digits; map tiles from a tile server on the IDF network.
- [x] **אמצעי יוקרה:** platform, location, responsible unit, sub-unit, supernova antenna (section 3.8).
- [x] **Deployment target:** Windows Server, no Docker; one-time offline install through the network's software transfer (≤ 1,000 files counted inside archives, ≤ 10 GB). Section 9.

---

## 9. Deployment — Windows server on the IDF network

A one-time, offline install (no Docker, no internet). The software transfer (הלבנה) counts every file, archives opened, and allows **1,000 files and 10 GB**; it scans formats strictly, so the bundle holds plain sources, official signed installers and the libraries' own builds — no self-made executables, no nested archives.

**Build** (Linux with internet, e.g. the Codespace): `./deploy/windows/build.sh` (Docker only: node:22 for the frontend, python:3.12 for `build_bundle.py`) → `deploy/windows/build/MABAT/` + `MABAT.zip` (gitignored), ~190 files, ~530 MB; fails over the limits; `MANIFEST.txt` = SHA-256 of every file.

| Part | What |
|---|---|
| `installers/` | python.org Python 3.12.10 (last 3.12 with Windows installers; the wheels are cp312) and EnterpriseDB PostgreSQL 16 (`--no-installers` when the server has them) |
| `lib/` | `deploy/windows/requirements-windows.txt` (everything pinned, `--no-deps`) as win_amd64 wheels, trimmed by `trim_site.py`: no pandas (OR-Tools imports it for helpers MABAT does not use; `pandas_stub/pandas.py` stands in), tests, stubs, headers, unused extension modules, tzdata only Asia/Jerusalem + UTC |
| `lib/python-sources.txt` | every `.py` of the libraries in one UTF-8 text file (`libpack.py`): ~1,100 sources → 1 file. A meta-path finder imports from it with `__file__` = the real path, so data and `.pyd` files on disk next to it still load |
| `backend/`, `db/`, `web/` | the app, migrations, `schema.sql`, the built frontend (fonts: Hebrew + Latin woff2 only, `frontend/src/fonts.css`) |
| `launch.py` | entry point: installs the finder, runs `app.serve`; restarts it after a failure (e.g. PostgreSQL not up yet at boot) |
| `install.ps1` | checks `MANIFEST.txt`, copies to `C:\MABAT`, installs Python (private, not on PATH) and PostgreSQL (service, localhost only), creates role + database, writes `.env` (random secrets, Administrators only), creates the tables and `admin` (`app.serve --create-admin`, base data from `app/bootstrap.py`), registers the Scheduled Task `MABAT` (SYSTEM, at startup) and a firewall rule |

**Serving without nginx:** `python -m app.serve` (`backend/app/serve.py`) migrates, then runs uvicorn (one worker; the scheduler thread lives in the process). With `STATIC_DIR` the API serves the frontend too (`app/static.py`, same rules as `nginx.conf`). Settings: `HOST`, `PORT`, `STATIC_DIR`, `SSL_CERTFILE` / `SSL_KEYFILE` (HTTPS), `LOG_DIR` (rotating `mabat.log`).

**Checks:** `deploy/windows/verify_trim.py` trims and packs a Linux site with the same rules and runs the whole test suite against it alone (`python -S`); `tests/test_deploy.py` covers `static.py`, `libpack` and the trim rules. Not testable here: the PowerShell installer on a real Windows (syntax-checked with pwsh only).

