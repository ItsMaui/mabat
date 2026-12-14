"""Weekly shift board (spec 4.4): generate shifts from a scheme, assign operators,
operator constraints (אילוצים). Editable by every user (MVP)."""
import uuid
from datetime import date, datetime, time, timedelta

from fastapi import APIRouter, Query, status
from pydantic import BaseModel, Field, StringConstraints, model_validator
from sqlalchemy import delete, exists, or_, select
from sqlalchemy.orm import Session
from typing import Annotated

from app.config import TZ
from app.crud import get_or_404
from app.deps import AuditedSession, CurrentUser, DbSession
from app.errors import api_error
from app.models import (
    Handover,
    Person,
    Shift,
    ShiftAssignment,
    ShiftConstraint,
    ShiftScheme,
    ShiftType,
)
from app.schemas import PersonBrief, person_brief
from app.shifts import shift_bounds

router = APIRouter(prefix="/shifts", tags=["shifts"])
constraints_router = APIRouter(prefix="/shift-constraints", tags=["shifts"])


def week_start(d: date) -> date:
    """Sunday of the week containing d (Israeli week)."""
    return d - timedelta(days=(d.weekday() + 1) % 7)


def local_midnight(d: date) -> datetime:
    return datetime.combine(d, time(0), tzinfo=TZ)


# --- schemas -----------------------------------------------------------------
class ConstraintOut(BaseModel):
    id: uuid.UUID
    person_id: uuid.UUID
    person_name: str
    starts_at: datetime
    ends_at: datetime
    reason: str | None


def constraint_out(c: ShiftConstraint) -> ConstraintOut:
    return ConstraintOut(id=c.id, person_id=c.person_id, person_name=c.person.full_name,
                         starts_at=c.starts_at, ends_at=c.ends_at, reason=c.reason)


class BoardColumn(BaseModel):
    shift_type_id: uuid.UUID
    name: str
    scheme_name: str
    start_time: time
    end_time: time


class BoardShift(BaseModel):
    id: uuid.UUID
    day: date  # local date of starts_at = the board row
    shift_type_id: uuid.UUID
    starts_at: datetime
    ends_at: datetime
    operators: list[PersonBrief]
    constraint_conflicts: list[ConstraintOut]  # assigned operators with an overlapping constraint
    has_handover: bool


class Board(BaseModel):
    week_start: date
    days: list[date]
    columns: list[BoardColumn]
    shifts: list[BoardShift]
    constraints: list[ConstraintOut]
    missing_days: list[date]  # days with no shifts at all


def _overlapping_constraints(session: Session, start: datetime, end: datetime) -> list[ShiftConstraint]:
    return list(session.scalars(select(ShiftConstraint).where(
        ShiftConstraint.starts_at < end, ShiftConstraint.ends_at > start).order_by(ShiftConstraint.starts_at)))


def _board_shift(s: Shift, constraints: list[ShiftConstraint], handover_ids: set[uuid.UUID]) -> BoardShift:
    assigned = {a.person_id for a in s.assignments}
    conflicts = [constraint_out(c) for c in constraints
                 if c.person_id in assigned and c.starts_at < s.ends_at and c.ends_at > s.starts_at]
    ops = sorted((a.person for a in s.assignments), key=lambda p: p.full_name)
    return BoardShift(id=s.id, day=s.starts_at.astimezone(TZ).date(), shift_type_id=s.shift_type_id,
                      starts_at=s.starts_at, ends_at=s.ends_at, operators=[person_brief(p) for p in ops],
                      constraint_conflicts=conflicts, has_handover=s.id in handover_ids)


def _handover_shift_ids(session: Session, shift_ids: list[uuid.UUID]) -> set[uuid.UUID]:
    if not shift_ids:
        return set()
    rows = session.execute(select(Handover.outgoing_shift_id, Handover.incoming_shift_id).where(
        or_(Handover.outgoing_shift_id.in_(shift_ids), Handover.incoming_shift_id.in_(shift_ids)))).all()
    return {i for r in rows for i in r}


# --- board -------------------------------------------------------------------
@router.get("/week", response_model=Board)
def week_board(session: DbSession, _: CurrentUser, start: date | None = Query(None)) -> Board:
    ws = week_start(start or datetime.now(TZ).date())
    days = [ws + timedelta(days=i) for i in range(7)]
    lo, hi = local_midnight(ws), local_midnight(ws + timedelta(days=7))
    shifts = list(session.scalars(select(Shift).where(Shift.starts_at >= lo, Shift.starts_at < hi)
                                  .order_by(Shift.starts_at)).unique())
    # constraints that touch the week (incl. a night shift spilling into Sunday)
    constraints = _overlapping_constraints(session, lo, hi + timedelta(hours=24))
    handover_ids = _handover_shift_ids(session, [s.id for s in shifts])

    types = {s.shift_type.id: s.shift_type for s in shifts}
    columns = [BoardColumn(shift_type_id=t.id, name=t.name, scheme_name=t.scheme.name,
                           start_time=t.start_time, end_time=t.end_time)
               for t in sorted(types.values(), key=lambda t: (t.scheme.name, t.sort_order, t.start_time))]
    board_shifts = [_board_shift(s, constraints, handover_ids) for s in shifts]
    filled = {b.day for b in board_shifts}
    return Board(week_start=ws, days=days, columns=columns, shifts=board_shifts,
                 constraints=[constraint_out(c) for c in constraints if c.starts_at < hi],
                 missing_days=[d for d in days if d not in filled])


# --- generate shifts from a scheme ------------------------------------------
class GenerateIn(BaseModel):
    scheme_id: uuid.UUID
    date_from: date
    date_to: date

    @model_validator(mode="after")
    def _range(self):
        if self.date_to < self.date_from or (self.date_to - self.date_from).days > 62:
            raise ValueError("date range must be 1-63 days")
        return self


class GenerateOut(BaseModel):
    created: int
    skipped_existing: int
    conflict_days: list[date]  # overlap with shifts of another scheme -> not created


@router.post("/generate", response_model=GenerateOut)
def generate(body: GenerateIn, session: AuditedSession, _: CurrentUser) -> GenerateOut:
    scheme = get_or_404(session, ShiftScheme, body.scheme_id)
    if not scheme.is_active:
        raise api_error(status.HTTP_409_CONFLICT, "inactive_reference", "scheme_id")
    types = list(session.scalars(select(ShiftType).where(ShiftType.scheme_id == scheme.id, ShiftType.is_active)
                                 .order_by(ShiftType.sort_order)))
    if not types:
        raise api_error(status.HTTP_409_CONFLICT, "scheme_empty", "scheme_id")

    created = skipped = 0
    conflict_days: set[date] = set()
    day = body.date_from
    while day <= body.date_to:
        for t in types:
            starts_at, ends_at = shift_bounds(day, t.start_time, t.end_time)
            if session.scalar(select(exists().where(Shift.shift_type_id == t.id, Shift.starts_at == starts_at))):
                skipped += 1
                continue
            clash = session.scalar(select(exists().where(
                Shift.starts_at < ends_at, Shift.ends_at > starts_at,
                Shift.shift_type_id == ShiftType.id, ShiftType.scheme_id != scheme.id)))
            if clash:
                conflict_days.add(day)
                continue
            session.add(Shift(shift_type_id=t.id, starts_at=starts_at, ends_at=ends_at))
            session.flush()
            created += 1
        day += timedelta(days=1)
    session.commit()
    return GenerateOut(created=created, skipped_existing=skipped, conflict_days=sorted(conflict_days))


@router.delete("/{shift_id}", status_code=204)
def delete_shift(shift_id: uuid.UUID, session: AuditedSession, _: CurrentUser) -> None:
    """Only an empty shift (no operators, no handover) can be removed, e.g. generated by mistake."""
    shift = get_or_404(session, Shift, shift_id)
    if shift.assignments:
        raise api_error(status.HTTP_409_CONFLICT, "shift_has_operators")
    if _handover_shift_ids(session, [shift.id]):
        raise api_error(status.HTTP_409_CONFLICT, "shift_has_handover")
    session.delete(shift)
    session.commit()


# --- assignments -------------------------------------------------------------
class AssignIn(BaseModel):
    person_ids: list[uuid.UUID] = Field(max_length=20)


@router.put("/{shift_id}/assignments", response_model=BoardShift)
def set_assignments(shift_id: uuid.UUID, body: AssignIn, session: AuditedSession, _: CurrentUser) -> BoardShift:
    shift = get_or_404(session, Shift, shift_id)
    wanted = list(dict.fromkeys(body.person_ids))
    current = {a.person_id for a in shift.assignments}

    for pid in set(wanted) - current:  # only validate newly added people
        person = session.get(Person, pid)
        if person is None or not person.is_active:
            raise api_error(status.HTTP_409_CONFLICT, "inactive_reference", "person_ids")
        if person.category != "shift_operator":
            raise api_error(status.HTTP_409_CONFLICT, "category", "person_ids")
        busy = session.scalar(select(Shift).join(ShiftAssignment).where(
            ShiftAssignment.person_id == pid, Shift.id != shift.id,
            Shift.starts_at < shift.ends_at, Shift.ends_at > shift.starts_at).limit(1))
        if busy:
            raise api_error(status.HTTP_409_CONFLICT, "assignment_overlap", "person_ids",
                            name=person.full_name, shift=busy.shift_type.name,
                            date=busy.starts_at.astimezone(TZ).strftime("%d/%m/%Y"))

    session.execute(delete(ShiftAssignment).where(ShiftAssignment.shift_id == shift.id,
                                                  ShiftAssignment.person_id.not_in(wanted)))
    for pid in wanted:
        if pid not in current:
            session.add(ShiftAssignment(shift_id=shift.id, person_id=pid))
    session.commit()
    session.expire_all()
    shift = session.get(Shift, shift_id)
    constraints = _overlapping_constraints(session, shift.starts_at, shift.ends_at)
    return _board_shift(shift, constraints, _handover_shift_ids(session, [shift.id]))


# --- constraints -------------------------------------------------------------
Reason = Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)]


class ConstraintIn(BaseModel):
    person_id: uuid.UUID
    starts_at: datetime
    ends_at: datetime
    reason: Reason | None = None

    @model_validator(mode="after")
    def _check(self):
        # Times without an offset are Israel wall-clock time (what the UI sends).
        if self.starts_at.tzinfo is None:
            self.starts_at = self.starts_at.replace(tzinfo=TZ)
        if self.ends_at.tzinfo is None:
            self.ends_at = self.ends_at.replace(tzinfo=TZ)
        if self.ends_at <= self.starts_at:
            raise ValueError("ends_at must be after starts_at")
        return self


def _check_operator(session: Session, person_id: uuid.UUID) -> None:
    person = session.get(Person, person_id)
    if person is None or not person.is_active:
        raise api_error(status.HTTP_409_CONFLICT, "inactive_reference", "person_id")
    if person.category != "shift_operator":
        raise api_error(status.HTTP_409_CONFLICT, "category", "person_id")


@constraints_router.get("", response_model=list[ConstraintOut])
def list_constraints(session: DbSession, _: CurrentUser,
                     date_from: date | None = None, date_to: date | None = None,
                     person_id: uuid.UUID | None = None) -> list[ConstraintOut]:
    q = select(ShiftConstraint)
    if date_from:
        q = q.where(ShiftConstraint.ends_at > local_midnight(date_from))
    if date_to:
        q = q.where(ShiftConstraint.starts_at < local_midnight(date_to + timedelta(days=1)))
    if person_id:
        q = q.where(ShiftConstraint.person_id == person_id)
    return [constraint_out(c) for c in session.scalars(q.order_by(ShiftConstraint.starts_at))]


@constraints_router.post("", response_model=ConstraintOut, status_code=201)
def create_constraint(body: ConstraintIn, session: AuditedSession, _: CurrentUser) -> ConstraintOut:
    _check_operator(session, body.person_id)
    c = ShiftConstraint(**body.model_dump())
    session.add(c)
    session.commit()
    session.refresh(c)
    return constraint_out(c)


@constraints_router.put("/{constraint_id}", response_model=ConstraintOut)
def update_constraint(constraint_id: uuid.UUID, body: ConstraintIn, session: AuditedSession,
                      _: CurrentUser) -> ConstraintOut:
    c = get_or_404(session, ShiftConstraint, constraint_id)
    _check_operator(session, body.person_id)
    for k, v in body.model_dump().items():
        setattr(c, k, v)
    session.commit()
    session.refresh(c)
    return constraint_out(c)


@constraints_router.delete("/{constraint_id}", status_code=204)
def delete_constraint(constraint_id: uuid.UUID, session: AuditedSession, _: CurrentUser) -> None:
    session.delete(get_or_404(session, ShiftConstraint, constraint_id))
    session.commit()


