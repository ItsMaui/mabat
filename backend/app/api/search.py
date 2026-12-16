"""Global search (חיפוש): one box in the top bar finds any record by its main text fields."""
import uuid
from datetime import datetime

from fastapi import APIRouter, Query
from pydantic import BaseModel
from sqlalchemy import text

from app.deps import CurrentUser, DbSession

router = APIRouter(prefix="/search", tags=["search"])

PER_GROUP = 6

# Each query: id, title, subtitle (data text), active, at (for sorting, newest first). :q is an ILIKE pattern.
QUERIES: dict[str, str] = {
    "works": """
        SELECT w.id, w.purpose, to_char(w.date_from, 'DD/MM/YYYY') || ' · ' ||
               coalesce(string_agg(s.name, ', ' ORDER BY s.name), ''), w.status::text, w.created_at
        FROM works w LEFT JOIN work_sites ws ON ws.work_id = w.id LEFT JOIN sites s ON s.id = ws.site_id
        GROUP BY w.id
        HAVING w.purpose ILIKE :q OR bool_or(s.name ILIKE :q)""",
    "incidents": """
        SELECT i.id, i.description, concat_ws(' · ', s.name, et.name || ' ' || e.serial_number), i.status::text,
               i.opened_at
        FROM incidents i LEFT JOIN sites s ON s.id = i.site_id LEFT JOIN equipment e ON e.id = i.equipment_id
             LEFT JOIN equipment_types et ON et.id = e.type_id
        WHERE i.description ILIKE :q OR s.name ILIKE :q OR e.serial_number ILIKE :q""",
    "orders": """
        SELECT o.id, o.title, t.name, NULL, o.updated_at
        FROM orders o JOIN order_templates t ON t.id = o.template_id
        WHERE o.title ILIKE :q OR o.content::text ILIKE :q""",
    "people": """
        SELECT p.id, p.full_name, concat_ws(' · ', p.rank, p.position, u.name, p.phone),
               CASE WHEN p.is_active THEN NULL ELSE 'inactive' END, p.created_at
        FROM people p LEFT JOIN units u ON u.id = p.unit_id
        WHERE p.full_name ILIKE :q OR p.personal_number ILIKE :q OR p.phone ILIKE :q OR p.red_phone ILIKE :q
              OR p.position ILIKE :q""",
    "contacts": """
        SELECT c.id, c.name, concat_ws(' · ', u.name, c.phone, c.red_phone),
               CASE WHEN c.is_active THEN NULL ELSE 'inactive' END, c.created_at
        FROM contacts c LEFT JOIN units u ON u.id = c.unit_id
        WHERE c.name ILIKE :q OR c.phone ILIKE :q OR c.red_phone ILIKE :q OR c.notes ILIKE :q""",
    "sites": """
        SELECT s.id, s.name, concat_ws(' · ', u.name, s.grid_ref), CASE WHEN s.is_active THEN NULL ELSE 'inactive' END,
               s.created_at
        FROM sites s JOIN units u ON u.id = s.unit_id WHERE s.name ILIKE :q OR s.grid_ref ILIKE :q""",
    "equipment": """
        SELECT e.id, et.name || ' ' || e.serial_number, concat_ws(' · ', u.name, e.grid_ref),
               CASE WHEN NOT e.is_active THEN 'inactive' ELSE e.status::text END, e.created_at
        FROM equipment e JOIN equipment_types et ON et.id = e.type_id JOIN units u ON u.id = e.unit_id
        WHERE e.serial_number ILIKE :q OR et.name ILIKE :q OR e.grid_ref ILIKE :q""",
    "supernova": """
        SELECT p.id, p.package_code, concat_ws(' · ', pl.name, p.serial_number, u.name),
               CASE WHEN p.is_active THEN NULL ELSE 'inactive' END, p.created_at
        FROM supernova_packages p JOIN platforms pl ON pl.id = p.platform_id JOIN units u ON u.id = p.unit_id
        WHERE p.package_code ILIKE :q OR p.serial_number ILIKE :q OR p.kit_number ILIKE :q""",
    "luxury": """
        SELECT l.id, pl.name, concat_ws(' · ', u.name, l.sub_unit, l.location),
               CASE WHEN l.is_active THEN NULL ELSE 'inactive' END, l.created_at
        FROM luxury_items l JOIN platforms pl ON pl.id = l.platform_id JOIN units u ON u.id = l.unit_id
        WHERE pl.name ILIKE :q OR l.location ILIKE :q OR l.sub_unit ILIKE :q""",
    "units": """
        SELECT id, name, NULL, CASE WHEN is_active THEN NULL ELSE 'inactive' END, created_at
        FROM units WHERE name ILIKE :q""",
}


class Hit(BaseModel):
    id: uuid.UUID
    title: str
    subtitle: str | None
    status: str | None      # an enum value of the record, or 'inactive'
    at: datetime


class Group(BaseModel):
    kind: str
    hits: list[Hit]
    more: bool              # there are more than shown


class SearchOut(BaseModel):
    q: str
    groups: list[Group]


def _pattern(q: str) -> str:
    return "%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


@router.get("", response_model=SearchOut)
def search(_: CurrentUser, session: DbSession, q: str = Query(..., max_length=100)) -> SearchOut:
    q = " ".join(q.split())
    if len(q) < 2:
        return SearchOut(q=q, groups=[])
    groups = []
    for kind, sql in QUERIES.items():
        # active records first, then the newest
        rows = session.execute(text(f"""SELECT * FROM ({sql}) r(id, title, subtitle, status, at)
                                         ORDER BY (status = 'inactive') NULLS FIRST, at DESC
                                         LIMIT {PER_GROUP + 1}"""), {"q": _pattern(q)}).all()
        if rows:
            groups.append(Group(kind=kind, hits=[Hit(id=r[0], title=r[1], subtitle=r[2] or None, status=r[3], at=r[4])
                                                 for r in rows[:PER_GROUP]], more=len(rows) > PER_GROUP))
    return SearchOut(q=q, groups=groups)
