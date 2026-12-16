"""Automatic weekly shift schedule (spec 4.4, phase 2): OR-Tools CP-SAT.

Hard rules: only active shift operators; nobody on two overlapping shifts or with less than `min_rest_hours`
between shifts (also against the shifts just before and after the week); an operator's constraint (אילוץ)
blocks every shift it overlaps; per-week limits on shifts, nights and hours.
Soft goals, in order: fill every seat (`operators_per_shift`), then share the load fairly (hours, nights,
weekend shifts, number of shifts), then, when re-planning, change as little as possible.

Shifts that already started or have a handover are never touched; their operators count toward the limits.
"""
import uuid
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from typing import Literal

from ortools.sat.python import cp_model
from sqlalchemy import exists, or_, select
from sqlalchemy.orm import Session

from app.config import TZ
from app.models import Handover, Person, ScheduleRules, Shift, ShiftConstraint
from app.shifts import DayRules

Mode = Literal["fill", "replace"]
UNFILLED, SPREAD_HOURS, SPREAD_NIGHTS, SPREAD_WEEKEND, SPREAD_SHIFTS, CHANGE = 1000, 2, 10, 8, 6, 3
CONTEXT = timedelta(days=2)  # neighbouring shifts outside the week that the rest rule must see
TIME_LIMIT_S = 10.0


def is_night(s: Shift) -> bool:
    """A night shift covers 03:00 (Israel time)."""
    a, b = s.starts_at.astimezone(TZ), s.ends_at.astimezone(TZ)
    d = a.date()
    while d <= b.date():
        t = datetime.combine(d, time(3), TZ)
        if a <= t < b:
            return True
        d += timedelta(days=1)
    return False


def is_weekend(s: Shift) -> bool:
    """Starts on Friday from 14:00, or on Saturday (Israeli weekend)."""
    a = s.starts_at.astimezone(TZ)
    return a.weekday() == 5 or (a.weekday() == 4 and a.hour >= 14)


def hours(s: Shift) -> int:
    return round((s.ends_at - s.starts_at).total_seconds() / 3600)


def week_shifts(session: Session, ws: date) -> list[Shift]:
    """The shifts of the board week starting Sunday `ws` (by DayRules day), in time order."""
    lo = datetime.combine(ws, time(0), TZ)
    rules = DayRules(session)
    return [s for s in session.scalars(select(Shift).where(Shift.starts_at >= lo - CONTEXT,
                                                           Shift.starts_at < lo + timedelta(days=7) + CONTEXT)
                                       .order_by(Shift.starts_at)).unique()
            if ws <= rules.day(s) < ws + timedelta(days=7)]


def locked_shifts(session: Session, shifts: list[Shift], now: datetime | None = None) -> set[uuid.UUID]:
    """Shifts the schedule never changes: already started, or part of a handover."""
    now = now or datetime.now(TZ)
    ids = [s.id for s in shifts]
    with_handover = set(session.scalars(select(Shift.id).where(Shift.id.in_(ids), exists().where(or_(
        Handover.outgoing_shift_id == Shift.id, Handover.incoming_shift_id == Shift.id))))) if ids else set()
    return {s.id for s in shifts if s.starts_at <= now or s.id in with_handover}


def get_rules(session: Session) -> ScheduleRules:
    return session.get(ScheduleRules, 1)


@dataclass
class OperatorStats:
    person: Person
    shifts: int = 0
    hours: int = 0
    nights: int = 0
    weekend: int = 0


@dataclass
class Proposal:
    status: str                                   # optimal / feasible / infeasible
    week: list[Shift]                             # the week's shifts, in time order
    assignments: dict[uuid.UUID, list[Person]]    # shift id -> operators (proposed, for every week shift)
    locked: set[uuid.UUID]                        # started / with a handover: unchanged
    changed: set[uuid.UUID]                       # shifts whose operators differ from today's
    unfilled: dict[uuid.UUID, int]                # shift id -> seats left empty
    stats: list[OperatorStats] = field(default_factory=list)


def plan_week(session: Session, ws: date, mode: Mode, now: datetime | None = None) -> Proposal:
    now = now or datetime.now(TZ)
    rules = get_rules(session)
    day_rules = DayRules(session)
    lo = datetime.combine(ws, time(0), TZ)
    hi = lo + timedelta(days=7)

    around = list(session.scalars(select(Shift).where(Shift.starts_at >= lo - CONTEXT, Shift.starts_at < hi + CONTEXT)
                                  .order_by(Shift.starts_at)).unique())
    week = [s for s in around if ws <= day_rules.day(s) < ws + timedelta(days=7)]
    week_ids = {s.id for s in week}
    locked = locked_shifts(session, week, now)
    free = [s for s in week if s.id not in locked]

    ops = list(session.scalars(select(Person).where(Person.category == "shift_operator", Person.is_active)
                               .order_by(Person.full_name)))
    op_ids = {p.id for p in ops}
    blocked: dict[uuid.UUID, list[tuple[datetime, datetime]]] = {}
    for c in session.scalars(select(ShiftConstraint).where(ShiftConstraint.starts_at < hi + CONTEXT,
                                                           ShiftConstraint.ends_at > lo - CONTEXT)):
        blocked.setdefault(c.person_id, []).append((c.starts_at, c.ends_at))

    current = {s.id: {a.person_id for a in s.assignments} for s in around}
    # fixed = assignments the solver keeps: outside the week, locked shifts, and (fill mode) today's operators
    fixed = {s.id: (current[s.id] if s.id not in week_ids or s.id in locked or mode == "fill" else set())
             for s in around}

    m = cp_model.CpModel()
    x: dict[tuple[uuid.UUID, uuid.UUID], cp_model.IntVar] = {}
    for s in free:
        if len(fixed[s.id]) >= rules.operators_per_shift:
            continue
        for p in ops:
            if p.id in fixed[s.id]:
                continue
            if any(a < s.ends_at and b > s.starts_at for a, b in blocked.get(p.id, [])):
                continue
            x[p.id, s.id] = m.new_bool_var(f"x_{p.id}_{s.id}")

    def on(p: uuid.UUID, s: Shift):
        """1 if p works s: a constant for fixed assignments, the variable otherwise."""
        if p in fixed[s.id]:
            return 1
        return x.get((p, s.id), 0)

    # nobody on overlapping shifts or without the minimum rest between two shifts
    rest = timedelta(hours=rules.min_rest_hours)
    for i, a in enumerate(around):
        for b in around[i + 1:]:  # sorted by start: b starts no earlier than a
            if b.starts_at >= a.ends_at + rest:
                break  # far enough, and so is every later shift
            for p in op_ids:
                ta, tb = on(p, a), on(p, b)
                if isinstance(ta, int) and isinstance(tb, int):
                    continue  # nothing to decide (an existing clash stays the planner's call)
                m.add(ta + tb <= 1)

    # seats: filled, or counted as unfilled (heavily penalised)
    under = {}
    for s in free:
        need = rules.operators_per_shift - len(fixed[s.id])
        if need <= 0:
            continue
        u = m.new_int_var(0, need, f"under_{s.id}")
        under[s.id] = u
        m.add(sum(x[p.id, s.id] for p in ops if (p.id, s.id) in x) + u == need)

    # per-operator weekly totals and limits (fixed assignments count, but never make a model infeasible)
    totals = {}
    for p in ops:
        tot = {}
        for key, weight, cap in (("shifts", lambda s: 1, rules.max_shifts_per_week),
                                 ("hours", hours, rules.max_hours_per_week),
                                 ("nights", lambda s: int(is_night(s)), rules.max_nights_per_week),
                                 ("weekend", lambda s: int(is_weekend(s)), None)):
            const = sum(weight(s) for s in week if p.id in fixed[s.id])
            terms = [weight(s) * x[p.id, s.id] for s in week if (p.id, s.id) in x and weight(s)]
            expr = const + sum(terms)
            if cap is not None and terms:
                m.add(sum(terms) <= max(0, cap - const))
            tot[key] = expr
        totals[p.id] = tot

    # fairness among the operators who work, or could work, this week
    eligible = [p.id for p in ops if any((p.id, s.id) in x for s in week) or any(p.id in fixed[s.id] for s in week)]
    spread_terms = []
    for key, weight, ub in (("hours", SPREAD_HOURS, 168), ("nights", SPREAD_NIGHTS, 21),
                            ("weekend", SPREAD_WEEKEND, 21), ("shifts", SPREAD_SHIFTS, 21)):
        if len(eligible) < 2:
            break
        hi_v, lo_v = m.new_int_var(0, ub, f"max_{key}"), m.new_int_var(0, ub, f"min_{key}")
        for pid in eligible:
            m.add(hi_v >= totals[pid][key])
            m.add(lo_v <= totals[pid][key])
        spread_terms.append(weight * (hi_v - lo_v))

    changes = []
    if mode == "replace":
        for s in free:
            for p in ops:
                if (p.id, s.id) in x:
                    changes.append(1 - x[p.id, s.id] if p.id in current[s.id] else x[p.id, s.id])
                elif p.id in current[s.id]:
                    changes.append(1)  # today's operator can no longer stay (constraint): a change

    m.minimize(UNFILLED * sum(under.values()) + sum(spread_terms) + CHANGE * sum(changes))

    solver = cp_model.CpSolver()
    # one worker and a deterministic time budget: the same input always gives the same schedule
    # (parallel workers race and return different optimal schedules); a week solves in about a second
    solver.parameters.num_workers = 1
    solver.parameters.random_seed = 7
    solver.parameters.max_deterministic_time = TIME_LIMIT_S
    solver.parameters.max_time_in_seconds = 3 * TIME_LIMIT_S  # wall-clock safety net
    code = solver.solve(m)
    status = {cp_model.OPTIMAL: "optimal", cp_model.FEASIBLE: "feasible"}.get(code, "infeasible")

    people = {p.id: p for p in ops}
    assignments: dict[uuid.UUID, list[Person]] = {}
    unfilled: dict[uuid.UUID, int] = {}
    changed: set[uuid.UUID] = set()
    for s in week:
        if status == "infeasible" or s.id in locked:
            chosen = set(current[s.id])
        else:
            chosen = set(fixed[s.id]) | {p.id for p in ops if (p.id, s.id) in x and solver.value(x[p.id, s.id])}
            if s.id in under and solver.value(under[s.id]):
                unfilled[s.id] = solver.value(under[s.id])
        if chosen != current[s.id]:
            changed.add(s.id)
        assignments[s.id] = sorted((people.get(pid) or next(a.person for a in s.assignments if a.person_id == pid)
                                    for pid in chosen), key=lambda p: p.full_name)

    stats = {p.id: OperatorStats(p) for p in ops}
    for s in week:
        for p in assignments[s.id]:
            st = stats.setdefault(p.id, OperatorStats(p))
            st.shifts += 1
            st.hours += hours(s)
            st.nights += is_night(s)
            st.weekend += is_weekend(s)
    return Proposal(status=status, week=week, assignments=assignments, locked=locked, changed=changed,
                    unfilled=unfilled, stats=sorted(stats.values(), key=lambda t: (-t.hours, t.person.full_name)))
