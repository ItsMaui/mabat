"""Shift time logic. All wall-clock times are Asia/Jerusalem; DB stores TIMESTAMPTZ."""
import uuid
from datetime import date, datetime, time, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import TZ
from app.models import Shift, ShiftAssignment, ShiftType


def shift_bounds(day: date, start: time, end: time) -> tuple[datetime, datetime]:
    """Concrete start/end for a shift type on a given day. end <= start => ends next day.
    Built from local wall-clock times, so DST transitions are handled correctly."""
    starts_at = datetime.combine(day, start, tzinfo=TZ)
    end_day = day + timedelta(days=1) if end <= start else day
    return starts_at, datetime.combine(end_day, end, tzinfo=TZ)


class DayRules:
    """Which board day a shift belongs to. A day runs from its scheme's first shift: a shift type that
    starts before the first type of its scheme (8-8-8 night at 00:00, before the 08:00 morning) is the
    night that *ends* the previous day. So Wednesday's 8-8-8 night is Thu 00:00-08:00, and 8-8-8 and
    12-12 days both run 08:00 -> 08:00. Caches per scheme for one request."""

    def __init__(self, session: Session) -> None:
        self.session = session
        self._first: dict[uuid.UUID, time] = {}

    def offset(self, t: ShiftType) -> int:
        if t.scheme_id not in self._first:
            self._first[t.scheme_id] = self.session.scalar(
                select(ShiftType.start_time).where(ShiftType.scheme_id == t.scheme_id)
                .order_by(ShiftType.sort_order, ShiftType.start_time).limit(1))
        return 1 if t.start_time < self._first[t.scheme_id] else 0

    def bounds(self, day: date, t: ShiftType) -> tuple[datetime, datetime]:
        """Concrete start/end of shift type `t` on board day `day`."""
        return shift_bounds(day + timedelta(days=self.offset(t)), t.start_time, t.end_time)

    def day(self, s: Shift) -> date:
        return s.starts_at.astimezone(TZ).date() - timedelta(days=self.offset(s.shift_type))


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


__all__ = ["shift_bounds", "DayRules", "active_shifts", "next_shifts", "audit_shift_for", "ShiftAssignment"]
