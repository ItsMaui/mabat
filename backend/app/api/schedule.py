"""Automatic weekly shift schedule: rule set (admin), preview a proposal, apply it. See app/scheduling.py."""
import uuid
from datetime import date

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.api.shift_board import week_start
from app.config import TZ
from app.deps import AuditedSession, CurrentUser, DbSession, require_admin
from app.errors import api_error
from app.models import Person, ScheduleRules, Shift, ShiftAssignment
from app.schemas import PersonBrief, person_brief
from app.scheduling import Mode, get_rules, locked_shifts, plan_week, week_shifts

router = APIRouter(tags=["shifts"])


class RulesIn(BaseModel):
    operators_per_shift: int = Field(ge=1, le=10)
    min_rest_hours: int = Field(ge=0, le=48)
    max_shifts_per_week: int = Field(ge=1, le=21)
    max_nights_per_week: int = Field(ge=0, le=7)
    max_hours_per_week: int = Field(ge=8, le=168)


def rules_out(r: ScheduleRules) -> RulesIn:
    return RulesIn(**{k: getattr(r, k) for k in RulesIn.model_fields})


@router.get("/schedule-rules", response_model=RulesIn)
def read_rules(session: DbSession, _: CurrentUser):
    return rules_out(get_rules(session))


@router.put("/schedule-rules", response_model=RulesIn, dependencies=[Depends(require_admin)])
def update_rules(body: RulesIn, session: AuditedSession):
    r = get_rules(session)
    for k, v in body.model_dump().items():
        setattr(r, k, v)
    session.commit()
    return rules_out(r)


class PlanIn(BaseModel):
    week_start: date
    mode: Mode = "fill"


class PlannedShift(BaseModel):
    shift_id: uuid.UUID
    operators: list[PersonBrief]
    changed: bool
    locked: bool
    unfilled: int


class LoadOut(BaseModel):
    person: PersonBrief
    shifts: int
    hours: int
    nights: int
    weekend: int


class PlanOut(BaseModel):
    status: str
    week_start: date
    rules: RulesIn
    shifts: list[PlannedShift]
    load: list[LoadOut]


@router.post("/shifts/auto/preview", response_model=PlanOut)
def preview(body: PlanIn, session: DbSession, _: CurrentUser) -> PlanOut:
    ws = week_start(body.week_start)
    p = plan_week(session, ws, body.mode)
    return PlanOut(
        status=p.status, week_start=ws, rules=rules_out(get_rules(session)),
        shifts=[PlannedShift(shift_id=s.id, operators=[person_brief(o) for o in p.assignments[s.id]],
                             changed=s.id in p.changed, locked=s.id in p.locked, unfilled=p.unfilled.get(s.id, 0))
                for s in p.week],
        load=[LoadOut(person=person_brief(t.person), shifts=t.shifts, hours=t.hours, nights=t.nights,
                      weekend=t.weekend) for t in p.stats])


class ApplyItem(BaseModel):
    shift_id: uuid.UUID
    person_ids: list[uuid.UUID] = Field(max_length=20)


class ApplyIn(BaseModel):
    week_start: date
    assignments: list[ApplyItem] = Field(max_length=200)


class ApplyOut(BaseModel):
    changed: int


def _check_overlaps(session: Session, shift_ids: list[uuid.UUID]) -> None:
    """Nobody on two overlapping shifts (the same rule as manual assignment)."""
    a1, a2 = ShiftAssignment.__table__.alias(), ShiftAssignment.__table__.alias()
    s1, s2 = Shift.__table__.alias(), Shift.__table__.alias()
    row = session.execute(
        select(a1.c.person_id, s2.c.id).select_from(a1.join(s1, s1.c.id == a1.c.shift_id))
        .join(a2, (a2.c.person_id == a1.c.person_id) & (a2.c.shift_id != a1.c.shift_id))
        .join(s2, s2.c.id == a2.c.shift_id)
        .where(a1.c.shift_id.in_(shift_ids), s1.c.starts_at < s2.c.ends_at, s1.c.ends_at > s2.c.starts_at)
        .limit(1)).first()
    if row:
        person, busy = session.get(Person, row[0]), session.get(Shift, row[1])
        raise api_error(status.HTTP_409_CONFLICT, "assignment_overlap", "assignments", name=person.full_name,
                        shift=busy.shift_type.name, date=busy.starts_at.astimezone(TZ).strftime("%d/%m/%Y"))


@router.post("/shifts/auto/apply", response_model=ApplyOut)
def apply(body: ApplyIn, session: AuditedSession, _: CurrentUser) -> ApplyOut:
    """Write a previewed proposal. Started shifts and shifts with a handover are refused (409 shift_locked)."""
    ws = week_start(body.week_start)
    week = {s.id: s for s in week_shifts(session, ws)}
    locked = locked_shifts(session, list(week.values()))
    ops = {p.id for p in session.scalars(select(Person).where(Person.category == "shift_operator", Person.is_active))}
    changed = 0
    for item in body.assignments:
        s = week.get(item.shift_id)
        if s is None:
            raise api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "not_found", "assignments")
        wanted = set(item.person_ids)
        have = {a.person_id for a in s.assignments}
        if wanted == have:
            continue
        if s.id in locked:
            raise api_error(status.HTTP_409_CONFLICT, "shift_locked", "assignments")
        if not wanted <= ops | have:
            raise api_error(status.HTTP_409_CONFLICT, "category", "assignments")
        session.execute(delete(ShiftAssignment).where(ShiftAssignment.shift_id == s.id,
                                                      ShiftAssignment.person_id.not_in(wanted)))
        for pid in wanted - have:
            session.add(ShiftAssignment(shift_id=s.id, person_id=pid))
        changed += 1
    session.flush()
    _check_overlaps(session, list(week))
    session.commit()
    return ApplyOut(changed=changed)
