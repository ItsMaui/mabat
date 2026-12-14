"""Descriptors (מתארים): units, sites, equipment types, equipment, approvers, outage types.
Editable by every authenticated user (MVP, spec 4.9). People live in people.py."""
import uuid
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, status
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.crud import register_crud
from app.errors import api_error
from app.models import Approver, Equipment, EquipmentType, OutageType, Person, Site, Unit
from app.validation import GridRef, Name, ensure_active, partial

router = APIRouter(tags=["descriptors"])


def _check_refs(refs: dict[str, type]):
    """Validator: every FK field present in the request must point to an active row."""
    def validate(session: Session, obj, data: dict) -> None:
        for field, model in refs.items():
            if field in data:
                ensure_active(session, model, data[field], field)
    return validate


# --- units -------------------------------------------------------------------
class UnitIn(BaseModel):
    name: Name


class UnitOut(BaseModel):
    id: uuid.UUID
    name: str
    is_active: bool


register_crud(router, path="/units", model=Unit, create=UnitIn, update=partial(UnitIn, "UnitPatch"),
              out=lambda u: UnitOut(id=u.id, name=u.name, is_active=u.is_active), out_model=UnitOut,
              order_by=Unit.name)


# --- sites -------------------------------------------------------------------
class SiteIn(BaseModel):
    name: Name
    unit_id: uuid.UUID
    grid_ref: GridRef


class SiteOut(SiteIn):
    id: uuid.UUID
    unit_name: str
    is_active: bool


register_crud(router, path="/sites", model=Site, create=SiteIn, update=partial(SiteIn, "SitePatch"),
              out=lambda s: SiteOut(id=s.id, name=s.name, unit_id=s.unit_id, unit_name=s.unit.name,
                                    grid_ref=s.grid_ref, is_active=s.is_active),
              out_model=SiteOut, order_by=Site.name, validate=_check_refs({"unit_id": Unit}))


# --- equipment types ---------------------------------------------------------
class EquipmentTypeIn(BaseModel):
    name: Name


class EquipmentTypeOut(BaseModel):
    id: uuid.UUID
    name: str
    is_active: bool


register_crud(router, path="/equipment-types", model=EquipmentType, create=EquipmentTypeIn,
              update=partial(EquipmentTypeIn, "EquipmentTypePatch"),
              out=lambda t: EquipmentTypeOut(id=t.id, name=t.name, is_active=t.is_active),
              out_model=EquipmentTypeOut, order_by=EquipmentType.name)


# --- equipment ---------------------------------------------------------------
class EquipmentIn(BaseModel):
    type_id: uuid.UUID
    serial_number: Name
    grid_ref: GridRef
    status: Literal["up", "down"] = "up"
    unit_id: uuid.UUID


class EquipmentOut(EquipmentIn):
    id: uuid.UUID
    type_name: str
    unit_name: str
    is_active: bool
    updated_at: datetime


register_crud(router, path="/equipment", model=Equipment, create=EquipmentIn,
              update=partial(EquipmentIn, "EquipmentPatch"),
              out=lambda e: EquipmentOut(id=e.id, type_id=e.type_id, type_name=e.type.name,
                                         serial_number=e.serial_number, grid_ref=e.grid_ref, status=e.status,
                                         unit_id=e.unit_id, unit_name=e.unit.name, is_active=e.is_active,
                                         updated_at=e.updated_at),
              out_model=EquipmentOut, order_by=(Equipment.serial_number),
              validate=_check_refs({"type_id": EquipmentType, "unit_id": Unit}))


# --- approvers ---------------------------------------------------------------
class ApproverIn(BaseModel):
    unit_id: uuid.UUID
    contact_id: uuid.UUID


class ApproverOut(ApproverIn):
    id: uuid.UUID
    unit_name: str
    contact_name: str
    contact_rank: str
    contact_phone: str
    contact_red_phone: str | None
    is_active: bool


def _validate_approver(session: Session, obj, data: dict) -> None:
    _check_refs({"unit_id": Unit})(session, obj, data)
    if "contact_id" in data:
        contact = ensure_active(session, Person, data["contact_id"], "contact_id")
        if contact.category != "other":
            raise api_error(status.HTTP_409_CONFLICT, "category", "contact_id")


register_crud(router, path="/approvers", model=Approver, create=ApproverIn,
              update=partial(ApproverIn, "ApproverPatch"),
              out=lambda a: ApproverOut(id=a.id, unit_id=a.unit_id, unit_name=a.unit.name, contact_id=a.contact_id,
                                        contact_name=a.contact.full_name, contact_rank=a.contact.rank,
                                        contact_phone=a.contact.phone, contact_red_phone=a.contact.red_phone,
                                        is_active=a.is_active),
              out_model=ApproverOut, order_by=Approver.created_at, validate=_validate_approver)


# --- outage types ------------------------------------------------------------
class OutageTypeIn(BaseModel):
    name: Name


class OutageTypeOut(BaseModel):
    id: uuid.UUID
    name: str
    is_active: bool


register_crud(router, path="/outage-types", model=OutageType, create=OutageTypeIn,
              update=partial(OutageTypeIn, "OutageTypePatch"),
              out=lambda t: OutageTypeOut(id=t.id, name=t.name, is_active=t.is_active),
              out_model=OutageTypeOut, order_by=OutageType.name)
