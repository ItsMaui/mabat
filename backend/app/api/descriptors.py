"""Descriptors (מתארים): units, sites, equipment types, equipment, approvers, outage types,
platforms and supernova packages (phase 2, spec 3.8).
Editable by every authenticated user (MVP, spec 4.9). People live in people.py."""
import uuid
from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, status
from pydantic import BaseModel, BeforeValidator
from sqlalchemy.orm import Session

from app.crud import register_crud
from app.errors import api_error
from app.models import (Approver, Contact, Equipment, EquipmentType, LuxuryItem, OutageType, Person, Platform, Site,
                        SupernovaPackage, Unit)
from app.validation import (GridRef, IsraelDateTime, Name, OptGridRef, OptPhone, OptText, ShortText, ensure_active,
                            blank_to_none, partial)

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


# --- platforms (פלטפורמות) ------------------------------------------------------
class PlatformIn(BaseModel):
    name: Name


class PlatformOut(BaseModel):
    id: uuid.UUID
    name: str
    is_active: bool


register_crud(router, path="/platforms", model=Platform, create=PlatformIn,
              update=partial(PlatformIn, "PlatformPatch"),
              out=lambda t: PlatformOut(id=t.id, name=t.name, is_active=t.is_active),
              out_model=PlatformOut, order_by=Platform.name)


# --- supernova packages (חבילות סופרנובה) ---------------------------------------
class SupernovaIn(BaseModel):
    package_code: Name                          # חבילה / ID (unique)
    serial_number: Name
    platform_id: uuid.UUID
    kit_number: OptText = None                  # מספר ערכה
    unit_id: uuid.UUID                          # מסגרת נוכחית
    sub_unit: OptText = None                    # תת מסגרת
    origin_unit_id: uuid.UUID | None = None     # מסגרת מקורית
    chazlash_at: IsraelDateTime | None = None   # חזל"ש
    is_permanent: bool = False                  # קבוע / לא קבוע
    is_on: bool = False                         # דלוק / כבוי
    grid_ref: OptGridRef = None


class SupernovaOut(SupernovaIn):
    id: uuid.UUID
    platform_name: str
    unit_name: str
    origin_unit_name: str | None
    is_active: bool
    updated_at: datetime


def _supernova_out(p: SupernovaPackage) -> SupernovaOut:
    return SupernovaOut(
        id=p.id, package_code=p.package_code, serial_number=p.serial_number, platform_id=p.platform_id,
        platform_name=p.platform.name, kit_number=p.kit_number, unit_id=p.unit_id, unit_name=p.unit.name,
        sub_unit=p.sub_unit, origin_unit_id=p.origin_unit_id,
        origin_unit_name=p.origin_unit.name if p.origin_unit else None, chazlash_at=p.chazlash_at,
        is_permanent=p.is_permanent, is_on=p.is_on, grid_ref=p.grid_ref, is_active=p.is_active,
        updated_at=p.updated_at)


register_crud(router, path="/supernova-packages", model=SupernovaPackage, create=SupernovaIn,
              update=partial(SupernovaIn, "SupernovaPatch"), out=_supernova_out, out_model=SupernovaOut,
              order_by=SupernovaPackage.package_code,
              validate=_check_refs({"platform_id": Platform, "unit_id": Unit, "origin_unit_id": Unit}))


# --- luxury items (אמצעי יוקרה) ------------------------------------------------
class LuxuryIn(BaseModel):
    platform_id: uuid.UUID
    location: OptText = None                        # מיקום
    unit_id: uuid.UUID                              # אחריות
    sub_unit: OptText = None                        # תת יחידה
    supernova_package_id: uuid.UUID | None = None   # אנטנת סופרנובה (one item per package)


class LuxuryOut(LuxuryIn):
    id: uuid.UUID
    platform_name: str
    unit_name: str
    supernova_package_code: str | None
    is_active: bool
    updated_at: datetime


def _luxury_out(x: LuxuryItem) -> LuxuryOut:
    return LuxuryOut(
        id=x.id, platform_id=x.platform_id, platform_name=x.platform.name, location=x.location, unit_id=x.unit_id,
        unit_name=x.unit.name, sub_unit=x.sub_unit, supernova_package_id=x.supernova_package_id,
        supernova_package_code=x.supernova_package.package_code if x.supernova_package else None,
        is_active=x.is_active, updated_at=x.updated_at)


register_crud(router, path="/luxury-items", model=LuxuryItem, create=LuxuryIn,
              update=partial(LuxuryIn, "LuxuryPatch"), out=_luxury_out, out_model=LuxuryOut,
              order_by=LuxuryItem.created_at,
              validate=_check_refs({"platform_id": Platform, "unit_id": Unit,
                                    "supernova_package_id": SupernovaPackage}))


# --- contacts (phone book entries that are not people, spec 4.17) -------------
class ContactIn(BaseModel):
    name: Name
    unit_id: uuid.UUID | None = None
    phone: OptPhone = None
    red_phone: OptPhone = None
    notes: Annotated[ShortText | None, BeforeValidator(blank_to_none)] = None


class ContactOut(ContactIn):
    id: uuid.UUID
    unit_name: str | None
    is_active: bool
    updated_at: datetime


def _contact_out(c: Contact) -> ContactOut:
    return ContactOut(id=c.id, name=c.name, unit_id=c.unit_id, unit_name=c.unit.name if c.unit else None,
                      phone=c.phone, red_phone=c.red_phone, notes=c.notes, is_active=c.is_active,
                      updated_at=c.updated_at)


def _validate_contact(session: Session, c: Contact, data: dict) -> None:
    _check_refs({"unit_id": Unit})(session, c, data)
    if c.phone is None and c.red_phone is None:
        raise api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "contact_number_required", "phone")


register_crud(router, path="/contacts", model=Contact, create=ContactIn, update=partial(ContactIn, "ContactPatch"),
              out=_contact_out, out_model=ContactOut, order_by=Contact.name, validate=_validate_contact)
