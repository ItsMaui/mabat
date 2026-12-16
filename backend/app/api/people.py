"""People descriptor (מתאר אנשים) + operator photos."""
import uuid
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, File, UploadFile, status
from pydantic import BaseModel
from sqlalchemy import exists, inspect, select
from sqlalchemy.orm import Session

from app.config import TZ
from app.crud import get_or_404, register_crud
from app.deps import AuditedSession, current_user
from app.errors import api_error
from app.files import delete_image, save_image, serve_image
from app.models import Approver, Person, Shift, ShiftAssignment, Unit, User
from app.validation import OPERATOR_COLORS, Color, Name, OptText, PersonalNumber, Phone, ensure_active, partial

router = APIRouter(tags=["people"])

class PersonIn(BaseModel):
    category: Literal["shift_operator", "other"]
    full_name: Name
    rank: Name
    phone: Phone
    personal_number: PersonalNumber
    service: Literal["regular", "reserve"]
    red_phone: Phone | None = None
    color: Color | None = None  # shift_operator only; picked automatically when omitted
    unit_id: uuid.UUID | None = None  # phone book
    position: OptText = None  # תפקיד (phone book)


class PersonOut(PersonIn):
    id: uuid.UUID
    unit_name: str | None
    photo_url: str | None
    is_active: bool
    username: str | None
    updated_at: datetime


def person_out(p: Person, username: str | None = None) -> PersonOut:
    return PersonOut(id=p.id, category=p.category, full_name=p.full_name, rank=p.rank, phone=p.phone,
                     personal_number=p.personal_number, service=p.service, red_phone=p.red_phone, color=p.color,
                     unit_id=p.unit_id, unit_name=p.unit.name if p.unit else None, position=p.position,
                     photo_url=p.photo_url, is_active=p.is_active, username=username, updated_at=p.updated_at)


def next_operator_color(session: Session, exclude_id: uuid.UUID | None = None) -> str:
    """The palette color used by the fewest active operators (first in palette order on ties)."""
    q = select(Person.color).where(Person.category == "shift_operator", Person.is_active, Person.color.is_not(None))
    if exclude_id is not None:
        q = q.where(Person.id != exclude_id)
    used = list(session.scalars(q))
    return min(OPERATOR_COLORS, key=lambda c: (used.count(c), OPERATOR_COLORS.index(c)))


def _validate_person(session: Session, person: Person, data: dict) -> None:
    if data.get("unit_id"):
        ensure_active(session, Unit, data["unit_id"], "unit_id")
    # Fields that only exist for one category are cleared for the other (spec 3.1).
    if person.category == "shift_operator":
        person.red_phone = None
        if person.color is None:
            person.color = next_operator_color(session, person.id)
    else:
        person.photo_url = None
        person.color = None

    old = inspect(person).attrs.category.history.deleted
    if person.id is None or not old or old[0] == person.category:
        return
    if old[0] == "shift_operator":
        future = session.scalar(select(exists().where(
            ShiftAssignment.person_id == person.id, ShiftAssignment.shift_id == Shift.id,
            Shift.ends_at > datetime.now(TZ))))
        if future:
            raise api_error(status.HTTP_409_CONFLICT, "in_use_shifts", "category")
    else:
        if session.scalar(select(exists().where(Approver.contact_id == person.id))):
            raise api_error(status.HTTP_409_CONFLICT, "in_use_approver", "category")


def _out_with_username(p: Person) -> PersonOut:
    session = Session.object_session(p)
    username = session.scalar(select(User.username).where(User.person_id == p.id)) if session else None
    return person_out(p, username)


register_crud(router, path="/people", model=Person, create=PersonIn, update=partial(PersonIn, "PersonPatch"),
              out=_out_with_username, out_model=PersonOut, order_by=Person.full_name, validate=_validate_person)


# --- photos ------------------------------------------------------------------
@router.post("/people/{person_id}/photo", response_model=PersonOut)
async def upload_photo(person_id: uuid.UUID, session: AuditedSession, file: UploadFile = File(...)):
    person = get_or_404(session, Person, person_id)
    if person.category != "shift_operator":
        raise api_error(status.HTTP_409_CONFLICT, "photo_operator_only", "photo")
    url = await save_image(file, "photos", str(person.id), "photo")
    old_url, person.photo_url = person.photo_url, url
    session.commit()
    delete_image(old_url, "photos")
    return _out_with_username(person)


@router.delete("/people/{person_id}/photo", response_model=PersonOut)
def delete_photo(person_id: uuid.UUID, session: AuditedSession):
    person = get_or_404(session, Person, person_id)
    old_url, person.photo_url = person.photo_url, None
    session.commit()
    delete_image(old_url, "photos")
    return _out_with_username(person)


@router.get("/files/photos/{name}", dependencies=[Depends(current_user)])
def get_photo(name: str):
    return serve_image("photos", name)
