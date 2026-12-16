"""Operations log (יומן מבצעי, spec 4.15): what happened during the shift, in order."""
import uuid
from datetime import date, datetime, time, timedelta
from typing import Literal

from fastapi import APIRouter, Query, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.api.incidents import equipment_label
from app.config import TZ
from app.crud import get_or_404
from app.deps import AuditedSession, CurrentUser, DbSession
from app.errors import api_error
from app.handovers import shift_label
from app.models import Equipment, Incident, LogEntry, Site, User, Work
from app.shifts import audit_shift_for
from app.validation import ensure_active

router = APIRouter(prefix="/log", tags=["log"])

Kind = Literal["event", "report", "call", "instruction", "note"]
FUTURE_SLACK = timedelta(minutes=5)
LIMIT = 1000


class LogIn(BaseModel):
    occurred_at: datetime | None = None   # default now; without an offset = Israel wall-clock time
    kind: Kind = "event"
    body: str = Field(min_length=1, max_length=4000)
    is_important: bool = False
    site_id: uuid.UUID | None = None
    equipment_id: uuid.UUID | None = None
    incident_id: uuid.UUID | None = None
    work_id: uuid.UUID | None = None


class Ref(BaseModel):
    id: uuid.UUID
    name: str


class ShiftRef(BaseModel):
    id: uuid.UUID
    label: str           # scheme + name + start
    name: str            # shift type name
    starts_at: datetime


class LogOut(BaseModel):
    id: uuid.UUID
    occurred_at: datetime
    kind: str
    body: str
    is_important: bool
    site: Ref | None
    equipment: Ref | None
    incident: Ref | None
    work: Ref | None
    shift: ShiftRef | None
    author_name: str | None
    created_at: datetime
    edited: bool


def log_out(e: LogEntry) -> LogOut:
    return LogOut(
        id=e.id, occurred_at=e.occurred_at, kind=e.kind, body=e.body, is_important=e.is_important,
        site=Ref(id=e.site.id, name=e.site.name) if e.site else None,
        equipment=Ref(id=e.equipment.id, name=equipment_label(e.equipment)) if e.equipment else None,
        incident=Ref(id=e.incident.id, name=e.incident.description) if e.incident else None,
        work=Ref(id=e.work.id, name=e.work.purpose) if e.work else None,
        shift=ShiftRef(id=e.shift.id, label=shift_label(e.shift), name=e.shift.shift_type.name,
                       starts_at=e.shift.starts_at) if e.shift else None,
        author_name=e.author.person.full_name if e.author else None,
        created_at=e.created_at, edited=e.updated_at > e.created_at + timedelta(seconds=1))


def _validate(session: Session, body: LogIn, current: LogEntry | None = None) -> datetime:
    bad = lambda code, field: api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, code, field)  # noqa: E731
    body.body = body.body.strip()
    if not body.body:
        raise bad("required", "body")
    at = body.occurred_at
    if at is None:
        at = current.occurred_at if current else datetime.now(TZ)
    elif at.tzinfo is None:
        at = at.replace(tzinfo=TZ)
    if at > datetime.now(TZ) + FUTURE_SLACK:
        raise bad("occurred_in_future", "occurred_at")
    # a link kept from before may point to a record deactivated since
    if body.site_id and not (current and current.site_id == body.site_id):
        ensure_active(session, Site, body.site_id, "site_id")
    if body.equipment_id and not (current and current.equipment_id == body.equipment_id):
        ensure_active(session, Equipment, body.equipment_id, "equipment_id")
    if body.incident_id and session.get(Incident, body.incident_id) is None:
        raise bad("not_found", "incident_id")
    if body.work_id and session.get(Work, body.work_id) is None:
        raise bad("not_found", "work_id")
    return at


def _apply(session: Session, e: LogEntry, body: LogIn, at: datetime, user: User) -> None:
    if e.id is None or e.occurred_at != at:
        e.shift_id = audit_shift_for(session, user.person_id, at)
    e.occurred_at = at
    e.kind, e.body, e.is_important = body.kind, body.body, body.is_important
    e.site_id, e.equipment_id, e.incident_id, e.work_id = body.site_id, body.equipment_id, body.incident_id, body.work_id


@router.get("", response_model=list[LogOut])
def list_log(session: DbSession, _: CurrentUser,
             date_from: date | None = None, date_to: date | None = None,
             kind: list[Kind] | None = Query(default=None), important: bool = False,
             shift_id: uuid.UUID | None = None, q: str | None = Query(default=None, max_length=100),
             record_id: uuid.UUID | None = None) -> list[LogOut]:
    """Newest first. Days are Israel calendar days of `occurred_at`; `record_id` = linked to that record."""
    s = select(LogEntry)
    if date_from:
        s = s.where(LogEntry.occurred_at >= datetime.combine(date_from, time(0), TZ))
    if date_to:
        s = s.where(LogEntry.occurred_at < datetime.combine(date_to + timedelta(days=1), time(0), TZ))
    if kind:
        s = s.where(LogEntry.kind.in_(kind))
    if important:
        s = s.where(LogEntry.is_important)
    if shift_id:
        s = s.where(LogEntry.shift_id == shift_id)
    if record_id:
        s = s.where(or_(LogEntry.site_id == record_id, LogEntry.equipment_id == record_id,
                        LogEntry.incident_id == record_id, LogEntry.work_id == record_id))
    if q and q.strip():
        pattern = "%" + q.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        s = s.where(LogEntry.body.ilike(pattern))
    rows = session.scalars(s.order_by(LogEntry.occurred_at.desc(), LogEntry.created_at.desc()).limit(LIMIT)).all()
    return [log_out(e) for e in rows]


@router.post("", response_model=LogOut, status_code=201)
def create_entry(body: LogIn, session: AuditedSession, user: CurrentUser) -> LogOut:
    at = _validate(session, body)
    e = LogEntry(created_by=user.id)
    _apply(session, e, body, at, user)
    session.add(e)
    session.commit()
    session.refresh(e)
    return log_out(e)


@router.put("/{entry_id}", response_model=LogOut)
def update_entry(entry_id: uuid.UUID, body: LogIn, session: AuditedSession, user: CurrentUser) -> LogOut:
    e = get_or_404(session, LogEntry, entry_id)
    at = _validate(session, body, e)
    _apply(session, e, body, at, user)
    session.commit()
    session.refresh(e)
    return log_out(e)


@router.delete("/{entry_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_entry(entry_id: uuid.UUID, session: AuditedSession, _: CurrentUser) -> Response:
    session.delete(get_or_404(session, LogEntry, entry_id))
    session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
