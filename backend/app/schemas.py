import uuid
from datetime import datetime

from pydantic import BaseModel

from app.models import Person, Shift, User


class PersonBrief(BaseModel):
    id: uuid.UUID
    full_name: str
    rank: str
    photo_url: str | None
    color: str | None


class UserOut(BaseModel):
    id: uuid.UUID
    username: str
    role: str
    is_admin: bool
    person: PersonBrief


class ShiftOut(BaseModel):
    id: uuid.UUID
    type_name: str
    scheme_name: str
    starts_at: datetime
    ends_at: datetime
    operators: list[PersonBrief]


def person_brief(p: Person) -> PersonBrief:
    return PersonBrief(id=p.id, full_name=p.full_name, rank=p.rank, photo_url=p.photo_url, color=p.color)


def user_out(u: User) -> UserOut:
    return UserOut(id=u.id, username=u.username, role=u.role, is_admin=u.is_admin, person=person_brief(u.person))


def shift_out(s: Shift) -> ShiftOut:
    return ShiftOut(
        id=s.id,
        type_name=s.shift_type.name,
        scheme_name=s.shift_type.scheme.name,
        starts_at=s.starts_at,
        ends_at=s.ends_at,
        operators=[person_brief(a.person) for a in s.assignments],
    )
