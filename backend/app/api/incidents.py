"""Incidents (תקלות): site and/or equipment, status, updates thread."""
import uuid
from datetime import date, datetime, time, timedelta
from typing import Literal

from fastapi import APIRouter, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import or_, select, text
from sqlalchemy.orm import Session

from app.config import TZ
from app.crud import get_or_404
from app.deps import AuditedSession, CurrentUser, DbSession
from app.errors import api_error
from app.models import Equipment, Incident, IncidentUpdate, Site, User
from app.validation import ensure_active

router = APIRouter(prefix="/incidents", tags=["incidents"])

IncidentStatus = Literal["open", "in_progress", "waiting_external", "closed"]
FUTURE_SLACK = timedelta(minutes=5)  # clock drift between workstations and the server
Body = Field(min_length=1, max_length=4000)


# ---------------------------------------------------------------- input

class IncidentIn(BaseModel):
    site_id: uuid.UUID | None = None
    equipment_id: uuid.UUID | None = None
    description: str = Body
    opened_at: datetime | None = None  # default now; without an offset = Israel wall-clock time


class StatusIn(BaseModel):
    status: IncidentStatus
    note: str | None = Field(default=None, max_length=4000)  # optional update posted with the change


class UpdateIn(BaseModel):
    body: str = Body


# ---------------------------------------------------------------- output

class Ref(BaseModel):
    id: uuid.UUID
    name: str


class EquipmentRef(Ref):
    status: str  # up / down


class UpdateOut(BaseModel):
    id: uuid.UUID
    body: str
    author_name: str | None
    created_at: datetime


class StatusEvent(BaseModel):
    old: str | None
    new: str
    author_name: str | None
    at: datetime


class IncidentOut(BaseModel):
    id: uuid.UUID
    site: Ref | None
    equipment: EquipmentRef | None
    description: str
    status: str
    opened_at: datetime
    closed_at: datetime | None
    opened_by_name: str | None
    updates_count: int
    last_update: UpdateOut | None


class IncidentDetail(IncidentOut):
    updates: list[UpdateOut]
    status_events: list[StatusEvent]  # from the audit log; the UI merges them into the thread


def _name(u: User | None) -> str | None:
    return u.person.full_name if u else None


def _update_out(u: IncidentUpdate) -> UpdateOut:
    return UpdateOut(id=u.id, body=u.body, author_name=_name(u.author), created_at=u.created_at)


def equipment_label(e: Equipment) -> str:
    return f"{e.type.name} {e.serial_number}"


def incident_out(i: Incident) -> IncidentOut:
    return IncidentOut(
        id=i.id,
        site=Ref(id=i.site.id, name=i.site.name) if i.site else None,
        equipment=EquipmentRef(id=i.equipment.id, name=equipment_label(i.equipment), status=i.equipment.status)
        if i.equipment else None,
        description=i.description, status=i.status, opened_at=i.opened_at, closed_at=i.closed_at,
        opened_by_name=_name(i.opener), updates_count=len(i.updates),
        last_update=_update_out(i.updates[-1]) if i.updates else None)


def incident_detail(session: Session, i: Incident) -> IncidentDetail:
    rows = session.execute(text("""
        SELECT a.changes->'status'->>'old' AS old, a.changes->'status'->>'new' AS new,
               p.full_name AS author_name, a.created_at AS at
        FROM audit_log a
        LEFT JOIN users u ON u.id = a.user_id LEFT JOIN people p ON p.id = u.person_id
        WHERE a.entity_type = 'incidents' AND a.entity_id = :i AND a.action = 'update' AND a.changes->'status' IS NOT NULL
        ORDER BY a.id"""), {"i": str(i.id)}).mappings().all()
    return IncidentDetail(**incident_out(i).model_dump(), updates=[_update_out(u) for u in i.updates],
                          status_events=[StatusEvent(**r) for r in rows])


# ---------------------------------------------------------------- validation

def _aware(t: datetime) -> datetime:
    return t if t.tzinfo else t.replace(tzinfo=TZ)


def _validate(session: Session, body: IncidentIn, current: Incident | None = None) -> None:
    bad = lambda code, field: api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, code, field)  # noqa: E731
    if body.site_id is None and body.equipment_id is None:
        raise bad("site_or_equipment", "site_id")
    # keep a reference that was deactivated after the incident was opened
    if body.site_id and not (current and current.site_id == body.site_id):
        ensure_active(session, Site, body.site_id, "site_id")
    if body.equipment_id and not (current and current.equipment_id == body.equipment_id):
        ensure_active(session, Equipment, body.equipment_id, "equipment_id")
    body.description = body.description.strip()
    if not body.description:
        raise bad("required", "description")
    if body.opened_at is not None:
        body.opened_at = _aware(body.opened_at)
        if body.opened_at > datetime.now(TZ) + FUTURE_SLACK:
            raise bad("opened_in_future", "opened_at")


def _open_or_409(i: Incident) -> None:
    if i.status == "closed":
        raise api_error(status.HTTP_409_CONFLICT, "incident_closed", None)


# ---------------------------------------------------------------- endpoints

@router.get("", response_model=list[IncidentOut])
def list_incidents(session: DbSession, _: CurrentUser,
                   date_from: date | None = None, date_to: date | None = None,
                   site_id: uuid.UUID | None = None, equipment_id: uuid.UUID | None = None,
                   status_: list[str] | None = Query(default=None, alias="status")) -> list[IncidentOut]:
    q = select(Incident)
    if date_from:  # opened on these Israel calendar days
        q = q.where(Incident.opened_at >= datetime.combine(date_from, time(0), TZ))
    if date_to:
        q = q.where(Incident.opened_at < datetime.combine(date_to + timedelta(days=1), time(0), TZ))
    if site_id:
        q = q.where(Incident.site_id == site_id)
    if equipment_id:
        q = q.where(Incident.equipment_id == equipment_id)
    if status_:
        q = q.where(or_(*(Incident.status == s for s in status_)))
    rows = session.scalars(q.order_by(Incident.opened_at.desc())).unique().all()
    return [incident_out(i) for i in rows]


@router.get("/{incident_id}", response_model=IncidentDetail)
def get_incident(incident_id: uuid.UUID, session: DbSession, _: CurrentUser) -> IncidentDetail:
    return incident_detail(session, get_or_404(session, Incident, incident_id))


@router.post("", response_model=IncidentDetail, status_code=201)
def create_incident(body: IncidentIn, session: AuditedSession, user: CurrentUser) -> IncidentDetail:
    _validate(session, body)
    i = Incident(site_id=body.site_id, equipment_id=body.equipment_id, description=body.description,
                 opened_by=user.id, status="open")
    if body.opened_at:
        i.opened_at = body.opened_at
    session.add(i)
    session.commit()
    session.refresh(i)
    return incident_detail(session, i)


@router.put("/{incident_id}", response_model=IncidentDetail)
def update_incident(incident_id: uuid.UUID, body: IncidentIn, session: AuditedSession, _: CurrentUser) -> IncidentDetail:
    i = get_or_404(session, Incident, incident_id)
    _open_or_409(i)
    _validate(session, body, i)
    i.site_id, i.equipment_id, i.description = body.site_id, body.equipment_id, body.description
    if body.opened_at:
        i.opened_at = body.opened_at
    session.commit()
    session.refresh(i)
    return incident_detail(session, i)


@router.post("/{incident_id}/status", response_model=IncidentDetail)
def set_status(incident_id: uuid.UUID, body: StatusIn, session: AuditedSession, user: CurrentUser) -> IncidentDetail:
    """Any status can follow any other; closing stamps closed_at, reopening clears it."""
    i = get_or_404(session, Incident, incident_id)
    if body.status == i.status:
        raise api_error(status.HTTP_409_CONFLICT, "bad_transition", "status")
    i.status = body.status
    i.closed_at = datetime.now(TZ) if body.status == "closed" else None
    note = (body.note or "").strip()
    if note:
        i.updates.append(IncidentUpdate(body=note, created_by=user.id))
    session.commit()
    session.refresh(i)
    return incident_detail(session, i)


@router.post("/{incident_id}/updates", response_model=IncidentDetail, status_code=201)
def add_update(incident_id: uuid.UUID, body: UpdateIn, session: AuditedSession, user: CurrentUser) -> IncidentDetail:
    i = get_or_404(session, Incident, incident_id)
    _open_or_409(i)
    text_ = body.body.strip()
    if not text_:
        raise api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "required", "body")
    i.updates.append(IncidentUpdate(body=text_, created_by=user.id))
    session.commit()
    session.refresh(i)
    return incident_detail(session, i)
