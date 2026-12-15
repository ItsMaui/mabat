"""Weekly shift board (spec 4.4): generate shifts from a scheme, assign operators,
operator constraints (אילוצים). Editable by every user (MVP)."""
import uuid
from datetime import date, datetime, time, timedelta

from fastapi import APIRouter, Query, status
from pydantic import BaseModel, Field, StringConstraints, model_validator
from sqlalchemy import delete, exists, or_, select
from sqlalchemy.orm import Session
from typing import Annotated, Literal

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
from app.shifts import DayRules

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
    day: date  # board day (see DayRules: an 8-8-8 night at 00:00 belongs to the previous day)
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


def _board_shift(s: Shift, constraints: list[ShiftConstraint], handover_ids: set[uuid.UUID],
                 rules: DayRules) -> BoardShift:
    assigned = {a.person_id for a in s.assignments}
    conflicts = [constraint_out(c) for c in constraints
                 if c.person_id in assigned and c.starts_at < s.ends_at and c.ends_at > s.starts_at]
    ops = sorted((a.person for a in s.assignments), key=lambda p: p.full_name)
    return BoardShift(id=s.id, day=rules.day(s), shift_type_id=s.shift_type_id,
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
    rules = DayRules(session)
    # a day's last shift may start after midnight (8-8-8 night): look one day further, then filter
    shifts = [s for s in session.scalars(select(Shift).where(
        Shift.starts_at >= lo, Shift.starts_at < hi + timedelta(days=1)).order_by(Shift.starts_at)).unique()
        if ws <= rules.day(s) < ws + timedelta(days=7)]
    # constraints that touch the week (incl. a night shift spilling into Sunday)
    constraints = _overlapping_constraints(session, lo, hi + timedelta(hours=48))
    handover_ids = _handover_shift_ids(session, [s.id for s in shifts])

    types = {s.shift_type.id: s.shift_type for s in shifts}
    columns = [BoardColumn(shift_type_id=t.id, name=t.name, scheme_name=t.scheme.name,
                           start_time=t.start_time, end_time=t.end_time)
               for t in sorted(types.values(), key=lambda t: (t.scheme.name, t.sort_order, t.start_time))]
    board_shifts = [_board_shift(s, constraints, handover_ids, rules) for s in shifts]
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

    rules = DayRules(session)
    created = skipped = 0
    conflict_days: set[date] = set()
    day = body.date_from
    while day <= body.date_to:
        for t in types:
            starts_at, ends_at = rules.bounds(day, t)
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


class DaySchemeIn(BaseModel):
    day: date
    scheme_id: uuid.UUID


Resolution = Literal["keep", "replace", "move"]


class DaySchemeApply(DaySchemeIn):
    # per conflicting adjacent shift: keep it (the overlapping new shift is not created), replace it
    # (delete it with its assignments) or move its operators onto the new shift
    resolutions: dict[uuid.UUID, Resolution] = {}


class DayConflict(BaseModel):
    shift_id: uuid.UUID
    type_name: str
    day: date
    starts_at: datetime
    ends_at: datetime
    operators: list[PersonBrief]
    new_type_names: list[str]  # the new shifts it overlaps
    can_replace: bool  # false once it started or has a handover: only "keep"


class Adjustment(BaseModel):
    type_name: str
    day: date
    old_start: datetime
    new_start: datetime


class DaySchemePlan(BaseModel):
    to_create: list[str]
    adjusted: list[Adjustment]  # start times fitted to the adjacent day (no gap, no overlap)
    skipped_covered: list[str]  # already covered by an adjacent day's shift
    removed_shifts: int  # the day's current shifts
    removed_assignments: int
    auto_removed: int  # adjacent empty shifts fully covered by a new one
    conflicts: list[DayConflict]


class DaySchemeOut(BaseModel):
    created: int
    removed_shifts: int
    removed_assignments: int
    removed_neighbors: int
    moved_operators: int


class _Plan:
    def __init__(self) -> None:
        self.old: list[Shift] = []
        self.new: list[list] = []  # [ShiftType, starts_at, ends_at], times may be fitted to neighbours
        self.moves: dict[uuid.UUID, tuple[Shift, datetime]] = {}  # next day's first shift -> new start
        self.covered: list[ShiftType] = []
        self.auto: dict[uuid.UUID, Shift] = {}
        self.conflicts: dict[uuid.UUID, tuple[Shift, list[ShiftType], bool]] = {}
        self.rules: DayRules
        self.day: date


MIN_SHIFT = timedelta(hours=1)
MAX_GAP = timedelta(hours=4)


def _fit(session: Session, plan: _Plan, day: date, t: ShiftType, starts_at: datetime, ends_at: datetime,
         exclude_ids: list[uuid.UUID], now: datetime, same_scheme_ok: bool = False) -> None:
    """Place a new shift of `day` among the existing ones. At the boundary between days the next day's
    first shift starts when the previous day's last one ends (12-8-8 night until 09:00 -> the next 8-8-8
    morning starts 09:00): a previous-day shift running into the new one moves the new start, a new shift
    running into the next day's first shift moves that shift's start. Anything else is a conflict."""
    others = list(session.scalars(select(Shift).where(
        Shift.starts_at < ends_at, Shift.ends_at > starts_at, Shift.id.not_in(exclude_ids))
        .order_by(Shift.starts_at)).unique())
    if same_scheme_ok:  # a scheme may overlap itself on its own day (12-8-8 morning/noon)
        others = [o for o in others if not (o.shift_type.scheme_id == t.scheme_id and plan.rules.day(o) == day
                                            and o.shift_type_id != t.id)]
    if any(o.starts_at <= starts_at and o.ends_at >= ends_at for o in others):
        plan.covered.append(t)  # e.g. a night already covered by the previous day's longer night
        return
    item = [t, starts_at, ends_at]
    plan.new.append(item)
    for o in others:
        free = o.starts_at > now and not _handover_shift_ids(session, [o.id])
        if free and not o.assignments and item[1] <= o.starts_at and o.ends_at <= item[2]:
            plan.auto[o.id] = o  # redundant empty shift under the new one
            continue
        o_day = plan.rules.day(o)
        if o_day < day and o.starts_at < item[1] and o.ends_at <= item[2] - MIN_SHIFT:
            item[1] = max(item[1], o.ends_at)  # previous day's night runs into it: start when it ends
            continue
        if o_day > day and o.starts_at > item[1] and free and item[2] <= o.ends_at - MIN_SHIFT:
            prev = plan.moves.get(o.id)
            plan.moves[o.id] = (o, max(item[2], prev[1]) if prev else item[2])  # next day starts when it ends
            continue
        if o.id in plan.conflicts:
            plan.conflicts[o.id][1].append(t)
        else:
            plan.conflicts[o.id] = (o, [t], free)


def _close_gaps(session: Session, plan: _Plan, day: date, exclude_ids: list[uuid.UUID], now: datetime) -> None:
    """A short gap at the day boundary (8-8-8 night until 08:00, then a 12-8-8 day from 09:00) is closed the
    same way: the later day's first shift starts when the earlier day's last shift ends."""
    if not plan.new:
        return
    first = min(plan.new, key=lambda i: i[1])
    last = max(plan.new, key=lambda i: i[2])
    prev = [o for o in session.scalars(select(Shift).where(
        Shift.ends_at <= first[1], Shift.ends_at > first[1] - MAX_GAP, Shift.id.not_in(exclude_ids))).unique()
        if plan.rules.day(o) == day - timedelta(days=1) and o.id not in plan.conflicts]
    if prev:
        first[1] = max(o.ends_at for o in prev)
    nxt = [o for o in session.scalars(select(Shift).where(
        Shift.starts_at >= last[2], Shift.starts_at < last[2] + MAX_GAP, Shift.id.not_in(exclude_ids))).unique()
        if plan.rules.day(o) == day + timedelta(days=1) and o.starts_at > now and o.id not in plan.moves
        and not _handover_shift_ids(session, [o.id])]
    if nxt:
        o = min(nxt, key=lambda x: x.starts_at)
        if o.starts_at > last[2]:
            plan.moves[o.id] = (o, last[2])


def _plan_day(session: Session, day: date, scheme_id: uuid.UUID) -> _Plan:
    """What rebuilding `day` from a scheme would do. Read-only."""
    scheme = get_or_404(session, ShiftScheme, scheme_id)
    if not scheme.is_active:
        raise api_error(status.HTTP_409_CONFLICT, "inactive_reference", "scheme_id")
    types = list(session.scalars(select(ShiftType).where(ShiftType.scheme_id == scheme.id, ShiftType.is_active)
                                 .order_by(ShiftType.sort_order)))
    if not types:
        raise api_error(status.HTTP_409_CONFLICT, "scheme_empty", "scheme_id")

    plan = _Plan()
    plan.rules = rules = DayRules(session)
    plan.day = day
    now = datetime.now(TZ)
    lo, hi = local_midnight(day), local_midnight(day + timedelta(days=1))
    plan.old = [s for s in session.scalars(select(Shift).where(
        Shift.starts_at >= lo, Shift.starts_at < hi + timedelta(days=1)).order_by(Shift.starts_at)).unique()
        if rules.day(s) == day]
    if any(s.starts_at <= now for s in plan.old) or (not plan.old and hi <= now):
        raise api_error(status.HTTP_409_CONFLICT, "day_started", "day")
    if _handover_shift_ids(session, [s.id for s in plan.old]):
        raise api_error(status.HTTP_409_CONFLICT, "shift_has_handover", "day")
    old_ids = [s.id for s in plan.old]

    for t in types:
        starts_at, ends_at = rules.bounds(day, t)
        if starts_at <= now:
            raise api_error(status.HTTP_409_CONFLICT, "day_started", "day")
        _fit(session, plan, day, t, starts_at, ends_at, old_ids, now)
    _close_gaps(session, plan, day, old_ids, now)
    return plan


def _plan_out(plan: _Plan) -> DaySchemePlan:
    conflicts = [
        DayConflict(shift_id=o.id, type_name=o.shift_type.name, day=plan.rules.day(o),
                    starts_at=o.starts_at, ends_at=o.ends_at,
                    operators=[person_brief(a.person) for a in o.assignments],
                    new_type_names=[t.name for t in ts], can_replace=free)
        for o, ts, free in sorted(plan.conflicts.values(), key=lambda c: c[0].starts_at)
    ]
    adjusted = [Adjustment(type_name=t.name, day=day, old_start=plan.rules.bounds(day, t)[0], new_start=st)
                for t, st, _ in plan.new if (day := plan.day) and st != plan.rules.bounds(day, t)[0]]
    adjusted += [Adjustment(type_name=o.shift_type.name, day=plan.rules.day(o), old_start=o.starts_at, new_start=ns)
                 for o, ns in plan.moves.values() if o.id not in plan.conflicts]
    return DaySchemePlan(to_create=[t.name for t, _, _ in plan.new], adjusted=adjusted, skipped_covered=[t.name for t in plan.covered],
                         removed_shifts=len(plan.old), removed_assignments=sum(len(s.assignments) for s in plan.old),
                         auto_removed=len(plan.auto), conflicts=conflicts)


@router.post("/day-scheme/preview", response_model=DaySchemePlan)
def preview_day_scheme(body: DaySchemeIn, session: DbSession, _: CurrentUser) -> DaySchemePlan:
    return _plan_out(_plan_day(session, body.day, body.scheme_id))


@router.put("/day-scheme", response_model=DaySchemeOut)
def set_day_scheme(body: DaySchemeApply, session: AuditedSession, _: CurrentUser) -> DaySchemeOut:
    """Rebuild one day's shifts from a scheme, so each day can use its own scheme (e.g. Monday 8-8-8,
    Tuesday 12-12). Only for a day whose shifts have not started; its assignments are removed.
    Every overlap with an adjacent day's shift needs a resolution, otherwise nothing changes."""
    plan = _plan_day(session, body.day, body.scheme_id)

    skip: set[uuid.UUID] = set()  # new shift types not created
    drop: list[Shift] = list(plan.old) + list(plan.auto.values())
    moves: list[tuple[Shift, list[ShiftType]]] = []
    for sid, (o, ts, free) in plan.conflicts.items():
        res = body.resolutions.get(sid)
        if res is None:
            raise api_error(status.HTTP_409_CONFLICT, "day_scheme_unresolved", "resolutions")
        if res == "keep":
            skip.update(t.id for t in ts)
            continue
        if not free:
            raise api_error(status.HTTP_409_CONFLICT, "day_scheme_cannot_replace", "resolutions",
                            shift=o.shift_type.name, date=o.starts_at.astimezone(TZ).strftime("%d/%m/%Y"))
        drop.append(o)
        if res == "move":
            moves.append((o, ts))

    moved_people = [(a.person, ts) for o, ts in moves for a in o.assignments]
    removed_assignments = sum(len(s.assignments) for s in drop)
    for s in drop:
        session.delete(s)  # assignments cascade (audited by the DB trigger)
    session.flush()

    dropped = {s.id for s in drop}
    for o, new_start in plan.moves.values():
        if o.id not in dropped:
            o.starts_at = new_start  # next day's first shift starts when this day ends
    session.flush()

    created: dict[uuid.UUID, Shift] = {}
    for t, starts_at, ends_at in plan.new:
        if t.id in skip:
            continue
        new = Shift(shift_type_id=t.id, starts_at=starts_at, ends_at=ends_at)
        session.add(new)
        created[t.id] = new
    session.flush()

    moved = 0
    for person, ts in moved_people:
        target = next((created[t.id] for t in ts if t.id in created), None)
        if target is None:  # every new shift it overlapped was kept out by another choice
            session.rollback()
            raise api_error(status.HTTP_409_CONFLICT, "day_scheme_unresolved", "resolutions")
        if any(a.person_id == person.id for a in target.assignments):
            continue
        busy = session.scalar(select(Shift).join(ShiftAssignment).where(
            ShiftAssignment.person_id == person.id, Shift.id != target.id,
            Shift.starts_at < target.ends_at, Shift.ends_at > target.starts_at).limit(1))
        if busy:
            params = {"name": person.full_name, "shift": busy.shift_type.name,
                      "date": busy.starts_at.astimezone(TZ).strftime("%d/%m/%Y")}
            session.rollback()
            raise api_error(status.HTTP_409_CONFLICT, "assignment_overlap", "resolutions", **params)
        session.add(ShiftAssignment(shift_id=target.id, person_id=person.id))
        session.flush()
        session.refresh(target)
        moved += 1
    session.commit()
    return DaySchemeOut(created=len(created), removed_shifts=len(plan.old), removed_assignments=removed_assignments,
                        removed_neighbors=len(drop) - len(plan.old), moved_operators=moved)


class SingleShiftIn(BaseModel):
    day: date
    shift_type_id: uuid.UUID


@router.post("/single", response_model=BoardShift, status_code=201)
def create_single_shift(body: SingleShiftIn, session: AuditedSession, _: CurrentUser) -> BoardShift:
    """Add one missing shift to a day (e.g. a night removed earlier). Refused if it overlaps a shift
    of another type or already started."""
    t = get_or_404(session, ShiftType, body.shift_type_id)
    if not t.is_active or not t.scheme.is_active:
        raise api_error(status.HTTP_409_CONFLICT, "inactive_reference", "shift_type_id")
    rules = DayRules(session)
    starts_at, ends_at = rules.bounds(body.day, t)
    if starts_at <= datetime.now(TZ):
        raise api_error(status.HTTP_409_CONFLICT, "day_started", "day")
    plan = _Plan()
    plan.rules, plan.day = rules, body.day
    _fit(session, plan, body.day, t, starts_at, ends_at, [], datetime.now(TZ), same_scheme_ok=True)
    clash = next(iter([o for o, _, _ in plan.conflicts.values()] + list(plan.auto.values())), None)
    if plan.covered or clash:
        clash = clash or session.scalar(select(Shift).where(Shift.starts_at <= starts_at, Shift.ends_at >= ends_at))
        raise api_error(status.HTTP_409_CONFLICT, "shift_overlap", "day", shift=clash.shift_type.name,
                        date=clash.starts_at.astimezone(TZ).strftime("%d/%m/%Y"))
    for o, new_start in plan.moves.values():
        o.starts_at = new_start
    _, starts_at, ends_at = plan.new[0]
    shift = Shift(shift_type_id=t.id, starts_at=starts_at, ends_at=ends_at)
    session.add(shift)
    session.commit()
    session.refresh(shift)
    return _board_shift(shift, _overlapping_constraints(session, starts_at, ends_at), set(), rules)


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
    return _board_shift(shift, constraints, _handover_shift_ids(session, [shift.id]), DayRules(session))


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


