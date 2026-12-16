"""Audit history (read-only; the log is append-only, there are no write endpoints)."""
import json
import re
import uuid
from datetime import datetime
from typing import Any

from fastapi import APIRouter, status
from pydantic import BaseModel
from sqlalchemy import text

from app.deps import CurrentUser, DbSession
from app.errors import api_error

router = APIRouter(prefix="/audit", tags=["audit"])

AUDITED_TABLES = {
    "people", "users", "units", "sites", "equipment_types", "equipment", "approvers", "outage_types",
    "approval_rules", "shift_schemes", "shift_types", "shifts", "shift_assignments", "shift_constraints",
    "works", "work_sites", "work_outages", "work_approvals", "incidents", "incident_updates",
    "order_templates", "orders", "handovers", "handover_items",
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
