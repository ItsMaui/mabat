"""Handover reports (דו"ח חפיפה): current drafts, checklist, notes, signing, recent history.
The scheduler (app/scheduler.py) generates and skips them; see app/handovers.py."""
import uuid
from datetime import datetime

from fastapi import APIRouter, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import TZ
from app.crud import get_or_404
from app.deps import AuditedSession, CurrentUser, DbSession
from app.errors import api_error
from app.handovers import GRACE, sort_key
from app.models import Handover, HandoverItem, Shift
from app.schemas import ShiftOut, shift_out

router = APIRouter(prefix="/handovers", tags=["handovers"])


class ItemOut(BaseModel):
    id: uuid.UUID
    entity_type: str
    entity_id: uuid.UUID
    kind: str
    summary: str
    is_open: bool
    acknowledged: bool
    acknowledged_by_name: str | None
    acknowledged_at: datetime | None


class HandoverOut(BaseModel):
    id: uuid.UUID
    status: str
    outgoing: ShiftOut
    incoming: ShiftOut
    outgoing_notes: str | None
    generated_at: datetime
    completed_at: datetime | None
    completed_by_name: str | None
    locks_at: datetime       # = outgoing shift end
    lock_ends_at: datetime   # end of the grace period
    locked: bool             # locking the system right now
    items: list[ItemOut]


class StatusOut(BaseModel):
    locked: bool
    lock_ends_at: datetime | None
    pending: list[uuid.UUID]  # pending handovers (drafts or locking)


class NotesIn(BaseModel):
    outgoing_notes: str | None = Field(default=None, max_length=8000)


class AckIn(BaseModel):
    acknowledged: bool


def _out(h: Handover, now: datetime) -> HandoverOut:
    lock_ends = h.outgoing.ends_at + GRACE
    return HandoverOut(
        id=h.id, status=h.status, outgoing=shift_out(h.outgoing), incoming=shift_out(h.incoming),
        outgoing_notes=h.outgoing_notes, generated_at=h.generated_at, completed_at=h.completed_at,
        completed_by_name=h.completer.person.full_name if h.completer else None,
        locks_at=h.outgoing.ends_at, lock_ends_at=lock_ends,
        locked=h.status == "pending" and h.outgoing.ends_at <= now < lock_ends,
        items=[ItemOut(id=i.id, entity_type=i.entity_type, entity_id=i.entity_id, kind=i.kind, summary=i.summary,
                       is_open=i.is_open, acknowledged=i.acknowledged,
                       acknowledged_by_name=i.acknowledger.person.full_name if i.acknowledger else None,
                       acknowledged_at=i.acknowledged_at)
               for i in sorted(h.items, key=sort_key)],
    )


def _pending(session: Session, handover_id: uuid.UUID) -> Handover:
    h = get_or_404(session, Handover, handover_id)
    if h.status != "pending":
        raise api_error(status.HTTP_409_CONFLICT, "handover_closed")
    return h


def _now() -> datetime:
    return datetime.now(TZ)


@router.get("/status", response_model=StatusOut)
def lock_status(_: CurrentUser, session: DbSession) -> StatusOut:
    now = _now()
    pending = list(session.scalars(select(Handover).join(Shift, Shift.id == Handover.outgoing_shift_id)
                                   .where(Handover.status == "pending").order_by(Shift.ends_at)))
    locking = [h for h in pending if h.outgoing.ends_at <= now < h.outgoing.ends_at + GRACE]
    return StatusOut(locked=bool(locking),
                     lock_ends_at=max((h.outgoing.ends_at + GRACE for h in locking), default=None),
                     pending=[h.id for h in pending])


@router.get("/current", response_model=list[HandoverOut])
def current(_: CurrentUser, session: DbSession) -> list[HandoverOut]:
    """Pending handovers (drafts before the shift end, or locking the system)."""
    now = _now()
    rows = session.scalars(select(Handover).join(Shift, Shift.id == Handover.outgoing_shift_id)
                           .where(Handover.status == "pending").order_by(Shift.ends_at))
    return [_out(h, now) for h in rows]


@router.get("/recent", response_model=list[HandoverOut])
def recent(_: CurrentUser, session: DbSession, limit: int = 2) -> list[HandoverOut]:
    """The last finished handovers (completed or skipped), newest first."""
    now = _now()
    rows = session.scalars(select(Handover).join(Shift, Shift.id == Handover.outgoing_shift_id)
                           .where(Handover.status != "pending").order_by(Shift.ends_at.desc())
                           .limit(max(1, min(limit, 20))))
    return [_out(h, now) for h in rows]


@router.get("/{handover_id}", response_model=HandoverOut)
def get_one(handover_id: uuid.UUID, _: CurrentUser, session: DbSession) -> HandoverOut:
    return _out(get_or_404(session, Handover, handover_id), _now())


@router.put("/{handover_id}/notes", response_model=HandoverOut)
def set_notes(handover_id: uuid.UUID, body: NotesIn, session: AuditedSession) -> HandoverOut:
    h = _pending(session, handover_id)
    h.outgoing_notes = (body.outgoing_notes or "").strip() or None
    session.commit()
    return _out(h, _now())


@router.put("/{handover_id}/items/{item_id}", response_model=HandoverOut)
def acknowledge(handover_id: uuid.UUID, item_id: uuid.UUID, body: AckIn, session: AuditedSession,
                user: CurrentUser) -> HandoverOut:
    h = _pending(session, handover_id)
    item = session.get(HandoverItem, item_id)
    if item is None or item.handover_id != h.id:
        raise api_error(status.HTTP_404_NOT_FOUND, "not_found")
    if item.acknowledged != body.acknowledged:
        item.acknowledged = body.acknowledged
        item.acknowledged_by = user.id if body.acknowledged else None
        item.acknowledged_at = _now() if body.acknowledged else None
    session.commit()
    session.refresh(item)
    return _out(h, _now())


@router.post("/{handover_id}/complete", response_model=HandoverOut)
def complete(handover_id: uuid.UUID, session: AuditedSession, user: CurrentUser) -> HandoverOut:
    """The incoming shift signs. Every open item must be acknowledged first."""
    h = _pending(session, handover_id)
    missing = sum(1 for i in h.items if i.is_open and not i.acknowledged)
    if missing:
        raise api_error(status.HTTP_409_CONFLICT, "handover_open_items", count=str(missing))
    h.status, h.completed_by, h.completed_at = "completed", user.id, _now()
    session.commit()
    session.refresh(h)
    return _out(h, _now())
