"""Phone book (ספר טלפונים, spec 4.17): every active person and general contact with their numbers,
who is on shift now, and which approving units a person is the contact for. Read-only; the records are
edited in the descriptors (people, contacts)."""
import uuid
from collections import defaultdict
from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel
from sqlalchemy import select

from app.deps import CurrentUser, DbSession
from app.models import Approver, Contact, Person
from app.shifts import active_shifts

router = APIRouter(prefix="/phonebook", tags=["phonebook"])


class Entry(BaseModel):
    kind: Literal["person", "contact"]
    id: uuid.UUID
    name: str
    rank: str | None
    position: str | None
    category: str | None        # people only: shift_operator / other
    service: str | None
    unit_id: uuid.UUID | None
    unit_name: str | None
    phone: str | None
    red_phone: str | None
    notes: str | None
    photo_url: str | None
    color: str | None
    approver_units: list[str]   # the approving units this person is the contact for
    on_shift: list[str]         # names of the shifts this person is on right now


class PhonebookOut(BaseModel):
    entries: list[Entry]


@router.get("", response_model=PhonebookOut)
def phonebook(_: CurrentUser, session: DbSession) -> PhonebookOut:
    approver_units: dict[uuid.UUID, list[str]] = defaultdict(list)
    for a in session.scalars(select(Approver).where(Approver.is_active)):
        if a.unit.is_active:
            approver_units[a.contact_id].append(a.unit.name)

    on_shift: dict[uuid.UUID, list[str]] = defaultdict(list)
    for s in active_shifts(session):
        for a in s.assignments:
            on_shift[a.person_id].append(s.shift_type.name)

    entries = [
        Entry(kind="person", id=p.id, name=p.full_name, rank=p.rank, position=p.position, category=p.category,
              service=p.service, unit_id=p.unit_id, unit_name=p.unit.name if p.unit else None, phone=p.phone,
              red_phone=p.red_phone, notes=None, photo_url=p.photo_url, color=p.color,
              approver_units=sorted(approver_units.get(p.id, [])), on_shift=on_shift.get(p.id, []))
        for p in session.scalars(select(Person).where(Person.is_active).order_by(Person.full_name))
    ]
    entries += [
        Entry(kind="contact", id=c.id, name=c.name, rank=None, position=None, category=None, service=None,
              unit_id=c.unit_id, unit_name=c.unit.name if c.unit else None, phone=c.phone, red_phone=c.red_phone,
              notes=c.notes, photo_url=None, color=None, approver_units=[], on_shift=[])
        for c in session.scalars(select(Contact).where(Contact.is_active).order_by(Contact.name))
    ]
    return PhonebookOut(entries=entries)
