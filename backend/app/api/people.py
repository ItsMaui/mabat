"""People descriptor (מתאר אנשים) + operator photos."""
import re
import uuid
from datetime import datetime
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, File, UploadFile, status
from fastapi.responses import FileResponse
from pydantic import BaseModel
from sqlalchemy import exists, inspect, select
from sqlalchemy.orm import Session

from app.config import TZ, settings
from app.crud import get_or_404, register_crud
from app.deps import AuditedSession, current_user
from app.errors import api_error
from app.models import Approver, Person, Shift, ShiftAssignment, User
from app.validation import OPERATOR_COLORS, Color, Name, PersonalNumber, Phone, partial

router = APIRouter(tags=["people"])

MAX_PHOTO_BYTES = 2 * 1024 * 1024
PHOTO_TYPES = {  # magic bytes -> extension
    b"\xff\xd8\xff": "jpg",
    b"\x89PNG\r\n\x1a\n": "png",
    b"RIFF": "webp",
}
PHOTO_NAME = re.compile(r"^[0-9a-f-]{36}_[0-9a-f]{8}\.(jpg|png|webp)$")


def photos_dir() -> Path:
    d = Path(settings.data_dir) / "photos"
    d.mkdir(parents=True, exist_ok=True)
    return d


class PersonIn(BaseModel):
    category: Literal["shift_operator", "other"]
    full_name: Name
    rank: Name
    phone: Phone
    personal_number: PersonalNumber
    service: Literal["regular", "reserve"]
    red_phone: Phone | None = None
    color: Color | None = None  # shift_operator only; picked automatically when omitted


class PersonOut(PersonIn):
    id: uuid.UUID
    photo_url: str | None
    is_active: bool
    username: str | None
    updated_at: datetime


def person_out(p: Person, username: str | None = None) -> PersonOut:
    return PersonOut(id=p.id, category=p.category, full_name=p.full_name, rank=p.rank, phone=p.phone,
                     personal_number=p.personal_number, service=p.service, red_phone=p.red_phone, color=p.color,
                     photo_url=p.photo_url, is_active=p.is_active, username=username, updated_at=p.updated_at)


def next_operator_color(session: Session, exclude_id: uuid.UUID | None = None) -> str:
    """The palette color used by the fewest active operators (first in palette order on ties)."""
    q = select(Person.color).where(Person.category == "shift_operator", Person.is_active, Person.color.is_not(None))
    if exclude_id is not None:
        q = q.where(Person.id != exclude_id)
    used = list(session.scalars(q))
    return min(OPERATOR_COLORS, key=lambda c: (used.count(c), OPERATOR_COLORS.index(c)))


def _validate_person(session: Session, person: Person, data: dict) -> None:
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
def _delete_photo_file(url: str | None) -> None:
    if url:
        name = url.rsplit("/", 1)[-1]
        if PHOTO_NAME.match(name):
            (photos_dir() / name).unlink(missing_ok=True)


@router.post("/people/{person_id}/photo", response_model=PersonOut)
async def upload_photo(person_id: uuid.UUID, session: AuditedSession, file: UploadFile = File(...)):
    person = get_or_404(session, Person, person_id)
    if person.category != "shift_operator":
        raise api_error(status.HTTP_409_CONFLICT, "photo_operator_only", "photo")
    content = await file.read(MAX_PHOTO_BYTES + 1)
    if len(content) > MAX_PHOTO_BYTES:
        raise api_error(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "photo_too_large", "photo")
    ext = next((e for magic, e in PHOTO_TYPES.items() if content.startswith(magic)), None)
    if ext is None or (ext == "webp" and content[8:12] != b"WEBP"):
        raise api_error(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "photo_type", "photo")

    name = f"{person.id}_{uuid.uuid4().hex[:8]}.{ext}"
    (photos_dir() / name).write_bytes(content)
    old_url = person.photo_url
    person.photo_url = f"/api/files/photos/{name}"
    session.commit()
    _delete_photo_file(old_url)
    return _out_with_username(person)


@router.delete("/people/{person_id}/photo", response_model=PersonOut)
def delete_photo(person_id: uuid.UUID, session: AuditedSession):
    person = get_or_404(session, Person, person_id)
    old_url, person.photo_url = person.photo_url, None
    session.commit()
    _delete_photo_file(old_url)
    return _out_with_username(person)


@router.get("/files/photos/{name}", dependencies=[Depends(current_user)])
def get_photo(name: str):
    path = photos_dir() / name
    if not PHOTO_NAME.match(name) or not path.is_file():
        raise api_error(status.HTTP_404_NOT_FOUND, "not_found")
    return FileResponse(path, headers={"Cache-Control": "private, max-age=86400"})
