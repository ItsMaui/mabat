"""Audit history (read-only; the log is append-only, there are no write endpoints)."""
import json
import re
import uuid
from datetime import date, datetime, time, timedelta
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Query, status
from pydantic import BaseModel
from sqlalchemy import text

from app.config import TZ
from app.deps import CurrentUser, DbSession
from app.errors import api_error

router = APIRouter(prefix="/audit", tags=["audit"])

AUDITED_TABLES = {
    "people", "users", "units", "sites", "equipment_types", "equipment", "approvers", "outage_types",
    "approval_rules", "shift_schemes", "shift_types", "shifts", "shift_assignments", "shift_constraints",
    "works", "work_sites", "work_outages", "work_approvals", "incidents", "incident_updates",
    "order_templates", "orders", "handovers", "handover_items", "schedule_rules",
    "platforms", "supernova_packages", "map_settings", "luxury_items", "log_entries", "contacts",
}
UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")

# Human-readable label for any id that may appear inside `changes`.
REF_LABELS_SQL = """
SELECT id::text, full_name FROM people WHERE id = ANY(CAST(:ids AS uuid[]))
UNION ALL SELECT id::text, name FROM units WHERE id = ANY(CAST(:ids AS uuid[]))
UNION ALL SELECT id::text, name FROM sites WHERE id = ANY(CAST(:ids AS uuid[]))
UNION ALL SELECT id::text, name FROM equipment_types WHERE id = ANY(CAST(:ids AS uuid[]))
UNION ALL SELECT id::text, name FROM outage_types WHERE id = ANY(CAST(:ids AS uuid[]))
UNION ALL SELECT id::text, name FROM shift_schemes WHERE id = ANY(CAST(:ids AS uuid[]))
UNION ALL SELECT st.id::text, sc.name || ' · ' || st.name
          FROM shift_types st JOIN shift_schemes sc ON sc.id = st.scheme_id WHERE st.id = ANY(CAST(:ids AS uuid[]))
UNION ALL SELECT u.id::text, p.full_name || ' (' || u.username || ')'
          FROM users u JOIN people p ON p.id = u.person_id WHERE u.id = ANY(CAST(:ids AS uuid[]))
UNION ALL SELECT a.id::text, un.name || ' — ' || p.full_name
          FROM approvers a JOIN units un ON un.id = a.unit_id JOIN people p ON p.id = a.contact_id
          WHERE a.id = ANY(CAST(:ids AS uuid[]))
UNION ALL SELECT e.id::text, t.name || ' ' || e.serial_number
          FROM equipment e JOIN equipment_types t ON t.id = e.type_id WHERE e.id = ANY(CAST(:ids AS uuid[]))
UNION ALL SELECT id::text, name FROM order_templates WHERE id = ANY(CAST(:ids AS uuid[]))
UNION ALL SELECT id::text, name FROM platforms WHERE id = ANY(CAST(:ids AS uuid[]))
UNION ALL SELECT id::text, package_code FROM supernova_packages WHERE id = ANY(CAST(:ids AS uuid[]))
UNION ALL SELECT id::text, purpose FROM works WHERE id = ANY(CAST(:ids AS uuid[]))
UNION ALL SELECT id::text, description FROM incidents WHERE id = ANY(CAST(:ids AS uuid[]))
"""


class AuditEntry(BaseModel):
    id: int
    entity_type: str
    action: str
    changes: dict[str, Any] | None
    message: str | None
    created_at: datetime
    user_name: str | None
    shift_label: str | None
    shift_starts_at: datetime | None


class AuditHistory(BaseModel):
    entries: list[AuditEntry]
    refs: dict[str, str]  # uuid -> label, for ids inside `changes`


def _collect_ids(value: Any, out: set[str]) -> None:
    if isinstance(value, str) and UUID_RE.match(value):
        out.add(value)
    elif isinstance(value, dict):
        for v in value.values():
            _collect_ids(v, out)
    elif isinstance(value, list):
        for v in value:
            _collect_ids(v, out)


# A record's history includes its child rows: link rows are logged under the parent's id (by_id);
# rows with their own id carry the parent in a column (by_ref: table -> parent column; they are inserted/deleted,
# not updated, so the column is always in `changes`).
CHILDREN: dict[str, dict] = {
    "works": {"by_id": ["work_sites", "work_approvals"], "by_ref": {"work_outages": "work_id"}},
    "shifts": {"by_id": ["shift_assignments"], "by_ref": {}},
    "incidents": {"by_id": [], "by_ref": {"incident_updates": "incident_id"}},
    "handovers": {"by_id": [], "by_ref": {"handover_items": "handover_id"}},
}


@router.get("/{entity_type}/{entity_id}", response_model=AuditHistory)
def entity_history(entity_type: str, entity_id: uuid.UUID, session: DbSession, _: CurrentUser) -> AuditHistory:
    if entity_type not in AUDITED_TABLES:
        raise api_error(status.HTTP_404_NOT_FOUND, "not_found")
    rows = session.execute(text("""
        SELECT a.id, a.entity_type, a.action::text AS action, a.changes, a.message, a.created_at,
               p.full_name AS user_name, st.name AS shift_label, s.starts_at AS shift_starts_at
        FROM audit_log a
        LEFT JOIN users u ON u.id = a.user_id
        LEFT JOIN people p ON p.id = u.person_id
        LEFT JOIN shifts s ON s.id = a.shift_id
        LEFT JOIN shift_types st ON st.id = s.shift_type_id
        WHERE (a.entity_type = ANY(CAST(:types AS text[])) AND a.entity_id = :i)
           OR (a.entity_type = ANY(CAST(:ref_types AS text[]))
               AND a.changes->>(CAST(:ref_keys AS jsonb)->>a.entity_type) = :i)
        ORDER BY a.id DESC LIMIT 500"""), {
        "types": [entity_type, *CHILDREN.get(entity_type, {}).get("by_id", [])],
        "ref_types": list(CHILDREN.get(entity_type, {}).get("by_ref", {})),
        "ref_keys": json.dumps(CHILDREN.get(entity_type, {}).get("by_ref", {})),
        "i": str(entity_id)}).mappings().all()
    entries = [AuditEntry(**r) for r in rows]

    ids: set[str] = set()
    for e in entries:
        _collect_ids(e.changes, ids)
    ids.discard(str(entity_id))
    refs: dict[str, str] = {}
    if ids:
        refs = dict(session.execute(text(REF_LABELS_SQL), {"ids": list(ids)}).tuples().all())
    return AuditHistory(entries=entries, refs=refs)


# ---------------------------------------------------------------- central log (יומן עדכונים)

# Filter groups: a record type and the child rows logged with it.
GROUPS: dict[str, list[str]] = {
    t: [t, *CHILDREN.get(t, {}).get("by_id", []), *CHILDREN.get(t, {}).get("by_ref", {})]
    for t in AUDITED_TABLES - {c for v in CHILDREN.values() for c in [*v["by_id"], *v["by_ref"]]}
}
# child table -> (parent table, parent column or None when logged under the parent's id)
PARENT: dict[str, tuple[str, str | None]] = {
    **{c: (p, None) for p, v in CHILDREN.items() for c in v["by_id"]},
    **{c: (p, col) for p, v in CHILDREN.items() for c, col in v["by_ref"].items()},
}
_IDS = "id = ANY(CAST(:ids AS uuid[]))"
_SHIFT = ("sc.name || ' ' || st.name || ' ' || to_char(s.starts_at AT TIME ZONE 'Asia/Jerusalem', 'DD/MM HH24:MI')")
# Readable name of a record, per table (data only: names, purposes, descriptions).
RECORD_LABEL_SQL: dict[str, str] = {
    **{t: f"SELECT id::text, name FROM {t} WHERE {_IDS}"
       for t in ("units", "sites", "equipment_types", "outage_types", "shift_schemes", "order_templates",
                 "platforms")},
    "supernova_packages": f"SELECT id::text, package_code FROM supernova_packages WHERE {_IDS}",
    "luxury_items": f"SELECT x.id::text, p.name || ' · ' || un.name || coalesce(' · ' || x.location, '') "
                    f"FROM luxury_items x JOIN platforms p ON p.id = x.platform_id JOIN units un ON un.id = x.unit_id "
                    f"WHERE x.{_IDS}",
    "people": f"SELECT id::text, full_name FROM people WHERE {_IDS}",
    "users": f"SELECT u.id::text, p.full_name || ' (' || u.username || ')' FROM users u "
             f"JOIN people p ON p.id = u.person_id WHERE u.{_IDS}",
    "equipment": f"SELECT e.id::text, t.name || ' ' || e.serial_number FROM equipment e "
                 f"JOIN equipment_types t ON t.id = e.type_id WHERE e.{_IDS}",
    "approvers": f"SELECT a.id::text, un.name || ' — ' || p.full_name FROM approvers a JOIN units un ON un.id = a.unit_id "
                 f"JOIN people p ON p.id = a.contact_id WHERE a.{_IDS}",
    "approval_rules": f"SELECT r.id::text, un.name FROM approval_rules r JOIN approvers a ON a.id = r.approver_id "
                      f"JOIN units un ON un.id = a.unit_id WHERE r.{_IDS}",
    "shift_types": f"SELECT st.id::text, sc.name || ' ' || st.name FROM shift_types st "
                   f"JOIN shift_schemes sc ON sc.id = st.scheme_id WHERE st.{_IDS}",
    "shifts": f"SELECT s.id::text, {_SHIFT} FROM shifts s JOIN shift_types st ON st.id = s.shift_type_id "
              f"JOIN shift_schemes sc ON sc.id = st.scheme_id WHERE s.{_IDS}",
    "shift_constraints": f"SELECT c.id::text, p.full_name FROM shift_constraints c JOIN people p ON p.id = c.person_id "
                         f"WHERE c.{_IDS}",
    "works": f"SELECT id::text, purpose FROM works WHERE {_IDS}",
    "incidents": f"SELECT id::text, description FROM incidents WHERE {_IDS}",
    "orders": f"SELECT id::text, title FROM orders WHERE {_IDS}",
    "log_entries": f"SELECT id::text, left(body, 80) FROM log_entries WHERE {_IDS}",
    "contacts": f"SELECT id::text, name FROM contacts WHERE {_IDS}",
    "handovers": f"SELECT h.id::text, {_SHIFT} FROM handovers h JOIN shifts s ON s.id = h.outgoing_shift_id "
                 f"JOIN shift_types st ON st.id = s.shift_type_id JOIN shift_schemes sc ON sc.id = st.scheme_id "
                 f"WHERE h.{_IDS}",
}


class LogEntry(AuditEntry):
    entity_id: str | None
    record_type: str           # the record the entry belongs to (a child row -> its parent)
    record_id: str | None
    record_label: str | None   # None when the record no longer exists (the UI falls back to `changes`)


class LogPage(BaseModel):
    entries: list[LogEntry]
    refs: dict[str, str]
    next_before: int | None    # pass as `before` for the next (older) page


class FilterUser(BaseModel):
    id: uuid.UUID
    name: str


class FilterShift(BaseModel):
    id: uuid.UUID
    label: str
    starts_at: datetime


class LogFilters(BaseModel):
    users: list[FilterUser]
    shifts: list[FilterShift]


def _day_range(date_from: date | None, date_to: date | None) -> dict[str, datetime]:
    """Israel calendar days -> [from 00:00, day after `to` 00:00)."""
    out: dict[str, datetime] = {}
    if date_from:
        out["t0"] = datetime.combine(date_from, time(0), TZ)
    if date_to:
        out["t1"] = datetime.combine(date_to + timedelta(days=1), time(0), TZ)
    return out


def _where(params: dict, date_from: date | None, date_to: date | None, groups: list[str] | None = None,
           user: str | None = None, shift_id: uuid.UUID | None = None, actions: list[str] | None = None) -> str:
    clauses = ["TRUE"]
    rng = _day_range(date_from, date_to)
    params.update(rng)
    if "t0" in rng:
        clauses.append("a.created_at >= :t0")
    if "t1" in rng:
        clauses.append("a.created_at < :t1")
    if groups:
        params["types"] = [t for g in groups for t in GROUPS.get(g, [])]
        clauses.append("a.entity_type = ANY(CAST(:types AS text[]))")
    if user == "system":
        clauses.append("a.user_id IS NULL")
    elif user:
        params["user"] = user
        clauses.append("a.user_id = CAST(:user AS uuid)")
    if shift_id:
        params["shift"] = shift_id
        clauses.append("a.shift_id = :shift")
    if actions:
        params["actions"] = actions
        clauses.append("a.action::text = ANY(CAST(:actions AS text[]))")
    return " AND ".join(clauses)


def _record(session, e: dict) -> tuple[str, str | None]:
    parent = PARENT.get(e["entity_type"])
    if parent is None:
        return e["entity_type"], e["entity_id"]
    ptype, col = parent
    if col is None:
        return ptype, e["entity_id"]
    v = (e["changes"] or {}).get(col)
    if isinstance(v, dict):  # an update diff
        v = v.get("new") or v.get("old")
    if v is None and e["entity_id"]:  # updates of rows with their own id don't repeat the parent column
        v = session.scalar(text(f"SELECT {col}::text FROM {e['entity_type']} WHERE id::text = :i"),
                           {"i": e["entity_id"]})
    return ptype, v


@router.get("", response_model=LogPage)
def log(session: DbSession, _: CurrentUser,
        date_from: date | None = None, date_to: date | None = None,
        group: Annotated[list[str] | None, Query()] = None,
        user: str | None = None,  # a user id, or "system"
        shift_id: uuid.UUID | None = None,
        action: Annotated[list[Literal["insert", "update", "delete", "system"]] | None, Query()] = None,
        before: int | None = None, limit: int = 100) -> LogPage:
    limit = max(1, min(limit, 300))
    if user and user != "system" and not UUID_RE.match(user):
        raise api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "validation", "user")
    params: dict = {"limit": limit + 1}
    where = _where(params, date_from, date_to, group, user, shift_id, action)
    if before:
        params["before"] = before
        where += " AND a.id < :before"
    rows = session.execute(text(f"""
        SELECT a.id, a.entity_type, a.entity_id, a.action::text AS action, a.changes, a.message, a.created_at,
               p.full_name AS user_name, st.name AS shift_label, s.starts_at AS shift_starts_at
        FROM audit_log a
        LEFT JOIN users u ON u.id = a.user_id
        LEFT JOIN people p ON p.id = u.person_id
        LEFT JOIN shifts s ON s.id = a.shift_id
        LEFT JOIN shift_types st ON st.id = s.shift_type_id
        WHERE {where}
        ORDER BY a.id DESC LIMIT :limit"""), params).mappings().all()
    more = len(rows) > limit
    rows = [dict(r) for r in rows[:limit]]

    records = [_record(session, r) for r in rows]
    wanted: dict[str, set[str]] = {}
    for rtype, rid in records:
        if rid and UUID_RE.match(rid) and rtype in RECORD_LABEL_SQL:
            wanted.setdefault(rtype, set()).add(rid)
    labels: dict[tuple[str, str], str] = {}
    for rtype, ids in wanted.items():
        for rid, label in session.execute(text(RECORD_LABEL_SQL[rtype]), {"ids": list(ids)}).tuples():
            labels[(rtype, rid)] = label

    entries = [LogEntry(**r, record_type=rt, record_id=rid, record_label=labels.get((rt, rid or "")))
               for r, (rt, rid) in zip(rows, records)]
    ids: set[str] = set()
    for e in entries:
        _collect_ids(e.changes, ids)
    refs = dict(session.execute(text(REF_LABELS_SQL), {"ids": list(ids)}).tuples().all()) if ids else {}
    return LogPage(entries=entries, refs=refs, next_before=entries[-1].id if more else None)


@router.get("/filters", response_model=LogFilters)
def log_filters(session: DbSession, _: CurrentUser, date_from: date | None = None,
                date_to: date | None = None) -> LogFilters:
    """Users and shifts that appear in the log for the date range (filter options)."""
    params: dict = {}
    where = _where(params, date_from, date_to)
    users = session.execute(text(f"""
        SELECT DISTINCT u.id, p.full_name AS name FROM audit_log a
        JOIN users u ON u.id = a.user_id JOIN people p ON p.id = u.person_id
        WHERE {where} ORDER BY p.full_name"""), params).mappings().all()
    shifts = session.execute(text(f"""
        SELECT s.id, {_SHIFT} AS label, s.starts_at FROM shifts s
        JOIN shift_types st ON st.id = s.shift_type_id JOIN shift_schemes sc ON sc.id = st.scheme_id
        WHERE s.id IN (SELECT DISTINCT a.shift_id FROM audit_log a WHERE {where} AND a.shift_id IS NOT NULL)
        ORDER BY s.starts_at DESC LIMIT 200"""), params).mappings().all()
    return LogFilters(users=[FilterUser(**u) for u in users], shifts=[FilterShift(**s) for s in shifts])
