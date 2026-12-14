"""Shift time logic. All wall-clock times are Asia/Jerusalem; DB stores TIMESTAMPTZ."""
import uuid
from datetime import date, datetime, time, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import TZ
from app.models import Shift, ShiftAssignment


def shift_bounds(day: date, start: time, end: time) -> tuple[datetime, datetime]:
    """Concrete start/end for a shift type on a given day. end <= start => ends next day.
    Built from local wall-clock times, so DST transitions are handled correctly."""
    starts_at = datetime.combine(day, start, tzinfo=TZ)
    end_day = day + timedelta(days=1) if end <= start else day
    return starts_at, datetime.combine(end_day, end, tzinfo=TZ)


def active_shifts(session: Session, at: datetime | None = None) -> list[Shift]:
    """All shifts active at `at` (several may overlap, e.g. scheme 12-8-8)."""
    at = at or datetime.now(TZ)
    stmt = select(Shift).where(Shift.starts_at <= at, Shift.ends_at > at).order_by(Shift.starts_at)
    return list(session.scalars(stmt))


def next_shifts(session: Session, at: datetime | None = None) -> list[Shift]:
    """The shift(s) starting soonest after `at`."""
    at = at or datetime.now(TZ)
    first = session.scalar(select(Shift.starts_at).where(Shift.starts_at > at).order_by(Shift.starts_at).limit(1))
    if first is None:
        return []
    return list(session.scalars(select(Shift).where(Shift.starts_at == first)))


def audit_shift_for(session: Session, person_id: uuid.UUID, at: datetime | None = None) -> uuid.UUID | None:
    """Shift to stamp on audit entries: the active shift the person is assigned to,
    otherwise the most recently started active shift."""
    shifts = active_shifts(session, at)
    if not shifts:
        return None
    for s in shifts:
        if any(a.person_id == person_id for a in s.assignments):
            return s.id
    return shifts[-1].id


__all__ = ["shift_bounds", "active_shifts", "next_shifts", "audit_shift_for", "ShiftAssignment"]
