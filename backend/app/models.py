"""ORM mappings. The DDL source of truth is db/schema.sql (applied by Alembic);
these classes only map existing tables. Add mappings as modules are built."""
import uuid
from datetime import date, datetime, time
from decimal import Decimal

from sqlalchemy import BigInteger, Boolean, Date, DateTime, ForeignKey, Numeric, SmallInteger, Text, Time, text
from sqlalchemy.dialects.postgresql import ENUM, JSONB, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(DeclarativeBase):
    pass


PersonCategory = ENUM("shift_operator", "other", name="person_category", create_type=False)
ServiceType = ENUM("regular", "reserve", name="service_type", create_type=False)
UserRole = ENUM("viewer", "editor", "approver", "admin", name="user_role", create_type=False)


class Person(Base):
    __tablename__ = "people"
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    category: Mapped[str] = mapped_column(PersonCategory)
    full_name: Mapped[str] = mapped_column(Text)
    rank: Mapped[str] = mapped_column(Text)
    phone: Mapped[str] = mapped_column(Text)
    personal_number: Mapped[str] = mapped_column(Text, unique=True)
    service: Mapped[str] = mapped_column(ServiceType)
    photo_url: Mapped[str | None] = mapped_column(Text)
    red_phone: Mapped[str | None] = mapped_column(Text)
    color: Mapped[str | None] = mapped_column(Text)
    unit_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("units.id"))
    position: Mapped[str | None] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(Boolean, server_default="true")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))

    unit: Mapped["Unit | None"] = relationship(lazy="joined")


class User(Base):
    __tablename__ = "users"
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    person_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("people.id"), unique=True)
    username: Mapped[str] = mapped_column(Text, unique=True)
    password_hash: Mapped[str] = mapped_column(Text)
    role: Mapped[str] = mapped_column(UserRole, server_default="editor")
    is_active: Mapped[bool] = mapped_column(Boolean, server_default="true")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))

    person: Mapped[Person] = relationship(lazy="joined")

    @property
    def is_admin(self) -> bool:
        return self.role == "admin"


class ShiftScheme(Base):
    __tablename__ = "shift_schemes"
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    name: Mapped[str] = mapped_column(Text, unique=True)
    is_active: Mapped[bool] = mapped_column(Boolean, server_default="true")


class ShiftType(Base):
    __tablename__ = "shift_types"
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    scheme_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("shift_schemes.id"))
    name: Mapped[str] = mapped_column(Text)
    start_time: Mapped[time] = mapped_column(Time)
    end_time: Mapped[time] = mapped_column(Time)
    sort_order: Mapped[int] = mapped_column(SmallInteger, server_default="0")
    is_active: Mapped[bool] = mapped_column(Boolean, server_default="true")

    scheme: Mapped[ShiftScheme] = relationship(lazy="joined")


class ShiftAssignment(Base):
    __tablename__ = "shift_assignments"
    shift_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("shifts.id", ondelete="CASCADE"), primary_key=True)
    person_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("people.id"), primary_key=True)

    person: Mapped[Person] = relationship(lazy="joined")


class Shift(Base):
    __tablename__ = "shifts"
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    shift_type_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("shift_types.id"))
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    ends_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))

    shift_type: Mapped[ShiftType] = relationship(lazy="joined")
    assignments: Mapped[list[ShiftAssignment]] = relationship(lazy="selectin", cascade="all, delete-orphan")


# ---------------------------------------------------------------------------
# Descriptors
# ---------------------------------------------------------------------------
EquipmentStatus = ENUM("up", "down", name="equipment_status", create_type=False)
ApprovalTrigger = ENUM("site", "climbing", "outage_type", name="approval_trigger", create_type=False)


def _pk() -> Mapped[uuid.UUID]:
    return mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))


class Unit(Base):
    __tablename__ = "units"
    id: Mapped[uuid.UUID] = _pk()
    name: Mapped[str] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(Boolean, server_default="true")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))


class Site(Base):
    __tablename__ = "sites"
    id: Mapped[uuid.UUID] = _pk()
    name: Mapped[str] = mapped_column(Text)
    unit_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("units.id"))
    grid_ref: Mapped[str] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(Boolean, server_default="true")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))

    unit: Mapped[Unit] = relationship(lazy="joined")


class EquipmentType(Base):
    __tablename__ = "equipment_types"
    id: Mapped[uuid.UUID] = _pk()
    name: Mapped[str] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(Boolean, server_default="true")


class Equipment(Base):
    __tablename__ = "equipment"
    id: Mapped[uuid.UUID] = _pk()
    type_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("equipment_types.id"))
    serial_number: Mapped[str] = mapped_column(Text)
    grid_ref: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(EquipmentStatus, server_default="up")
    unit_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("units.id"))
    is_active: Mapped[bool] = mapped_column(Boolean, server_default="true")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))

    type: Mapped[EquipmentType] = relationship(lazy="joined")
    unit: Mapped[Unit] = relationship(lazy="joined")


class Platform(Base):
    __tablename__ = "platforms"
    id: Mapped[uuid.UUID] = _pk()
    name: Mapped[str] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(Boolean, server_default="true")


class SupernovaPackage(Base):
    __tablename__ = "supernova_packages"
    id: Mapped[uuid.UUID] = _pk()
    package_code: Mapped[str] = mapped_column(Text)
    serial_number: Mapped[str] = mapped_column(Text)
    platform_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("platforms.id"))
    kit_number: Mapped[str | None] = mapped_column(Text)
    unit_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("units.id"))
    sub_unit: Mapped[str | None] = mapped_column(Text)
    origin_unit_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("units.id"))
    chazlash_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    is_permanent: Mapped[bool] = mapped_column(Boolean, server_default="false")
    is_on: Mapped[bool] = mapped_column(Boolean, server_default="false")
    grid_ref: Mapped[str | None] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(Boolean, server_default="true")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))

    platform: Mapped[Platform] = relationship(lazy="joined")
    unit: Mapped[Unit] = relationship(lazy="joined", foreign_keys=[unit_id])
    origin_unit: Mapped[Unit | None] = relationship(lazy="joined", foreign_keys=[origin_unit_id])



class LuxuryItem(Base):
    __tablename__ = "luxury_items"
    id: Mapped[uuid.UUID] = _pk()
    platform_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("platforms.id"))
    location: Mapped[str | None] = mapped_column(Text)
    unit_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("units.id"))
    sub_unit: Mapped[str | None] = mapped_column(Text)
    supernova_package_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("supernova_packages.id"))
    is_active: Mapped[bool] = mapped_column(Boolean, server_default="true")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))

    platform: Mapped[Platform] = relationship(lazy="joined")
    unit: Mapped[Unit] = relationship(lazy="joined")
    supernova_package: Mapped[SupernovaPackage | None] = relationship(lazy="joined")

class Approver(Base):
    __tablename__ = "approvers"
    id: Mapped[uuid.UUID] = _pk()
    unit_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("units.id"))
    contact_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("people.id"))
    is_active: Mapped[bool] = mapped_column(Boolean, server_default="true")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))

    unit: Mapped[Unit] = relationship(lazy="joined")
    contact: Mapped[Person] = relationship(lazy="joined")


class OutageType(Base):
    __tablename__ = "outage_types"
    id: Mapped[uuid.UUID] = _pk()
    name: Mapped[str] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(Boolean, server_default="true")


class ApprovalRule(Base):
    __tablename__ = "approval_rules"
    id: Mapped[uuid.UUID] = _pk()
    trigger: Mapped[str] = mapped_column(ApprovalTrigger)
    site_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("sites.id"))
    outage_type_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("outage_types.id"))
    approver_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("approvers.id"))
    is_active: Mapped[bool] = mapped_column(Boolean, server_default="true")

    site: Mapped[Site | None] = relationship(lazy="joined")
    outage_type: Mapped[OutageType | None] = relationship(lazy="joined")
    approver: Mapped[Approver] = relationship(lazy="joined")


AuditAction = ENUM("insert", "update", "delete", "system", name="audit_action", create_type=False)


class AuditLog(Base):
    __tablename__ = "audit_log"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    entity_type: Mapped[str] = mapped_column(Text)
    entity_id: Mapped[str | None] = mapped_column(Text)
    action: Mapped[str] = mapped_column(AuditAction)
    changes: Mapped[dict | None] = mapped_column(JSONB)
    message: Mapped[str | None] = mapped_column(Text)
    user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    shift_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class ShiftConstraint(Base):
    __tablename__ = "shift_constraints"
    id: Mapped[uuid.UUID] = _pk()
    person_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("people.id"))
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    ends_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    reason: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))

    person: Mapped[Person] = relationship(lazy="joined")


class HandoverItem(Base):
    __tablename__ = "handover_items"
    id: Mapped[uuid.UUID] = _pk()
    handover_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("handovers.id", ondelete="CASCADE"))
    entity_type: Mapped[str] = mapped_column(Text)
    entity_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    kind: Mapped[str] = mapped_column(Text)
    summary: Mapped[str] = mapped_column(Text)
    is_open: Mapped[bool] = mapped_column(Boolean)
    acknowledged: Mapped[bool] = mapped_column(Boolean, server_default="false")
    acknowledged_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    acknowledged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    acknowledger: Mapped[User | None] = relationship(lazy="joined")


class Handover(Base):
    __tablename__ = "handovers"
    id: Mapped[uuid.UUID] = _pk()
    outgoing_shift_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("shifts.id"))
    incoming_shift_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("shifts.id"))
    status: Mapped[str] = mapped_column(ENUM("pending", "completed", "skipped", name="handover_status",
                                             create_type=False), server_default="pending")
    outgoing_notes: Mapped[str | None] = mapped_column(Text)
    completed_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    generated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))

    outgoing: Mapped[Shift] = relationship(foreign_keys=[outgoing_shift_id], lazy="joined")
    incoming: Mapped[Shift] = relationship(foreign_keys=[incoming_shift_id], lazy="joined")
    completer: Mapped[User | None] = relationship(lazy="joined")
    items: Mapped[list[HandoverItem]] = relationship(lazy="selectin", cascade="all, delete-orphan")


WorkStatus = ENUM("draft", "pending_approval", "approved", "in_progress", "done", "cancelled",
                  name="work_status", create_type=False)
ApprovalStatus = ENUM("pending", "approved", "rejected", name="approval_status", create_type=False)


class WorkSite(Base):
    __tablename__ = "work_sites"
    work_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("works.id", ondelete="CASCADE"), primary_key=True)
    site_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sites.id"), primary_key=True)
    has_climbing: Mapped[bool] = mapped_column(Boolean, server_default="false")
    climb_height_m: Mapped[Decimal | None] = mapped_column(Numeric(6, 1))

    site: Mapped[Site] = relationship(lazy="joined")


class WorkOutage(Base):
    __tablename__ = "work_outages"
    id: Mapped[uuid.UUID] = _pk()
    work_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("works.id", ondelete="CASCADE"))
    outage_type_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("outage_types.id"))
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    ends_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))

    outage_type: Mapped[OutageType] = relationship(lazy="joined")


class WorkApproval(Base):
    __tablename__ = "work_approvals"
    work_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("works.id", ondelete="CASCADE"), primary_key=True)
    approver_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("approvers.id"), primary_key=True)
    status: Mapped[str] = mapped_column(ApprovalStatus, server_default="pending")
    updated_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    note: Mapped[str | None] = mapped_column(Text)

    approver: Mapped[Approver] = relationship(lazy="joined")
    updater: Mapped[User | None] = relationship(lazy="joined")


class Work(Base):
    __tablename__ = "works"
    id: Mapped[uuid.UUID] = _pk()
    purpose: Mapped[str] = mapped_column(Text)
    date_from: Mapped[date] = mapped_column(Date)
    date_to: Mapped[date] = mapped_column(Date)
    time_from: Mapped[time] = mapped_column(Time)
    time_to: Mapped[time] = mapped_column(Time)
    executor_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("people.id"))
    status: Mapped[str] = mapped_column(WorkStatus, server_default="draft")
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))

    executor: Mapped[Person] = relationship(lazy="joined")
    sites: Mapped[list[WorkSite]] = relationship(lazy="selectin", cascade="all, delete-orphan",
                                                 order_by=WorkSite.site_id)
    outages: Mapped[list[WorkOutage]] = relationship(lazy="selectin", cascade="all, delete-orphan",
                                                     order_by=WorkOutage.starts_at)
    approvals: Mapped[list[WorkApproval]] = relationship(lazy="selectin", cascade="all, delete-orphan")


IncidentStatus = ENUM("open", "in_progress", "waiting_external", "closed", name="incident_status", create_type=False)


class IncidentUpdate(Base):
    __tablename__ = "incident_updates"
    id: Mapped[uuid.UUID] = _pk()
    incident_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("incidents.id", ondelete="CASCADE"))
    body: Mapped[str] = mapped_column(Text)
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))

    author: Mapped[User | None] = relationship(lazy="joined")


class Incident(Base):
    __tablename__ = "incidents"
    id: Mapped[uuid.UUID] = _pk()
    site_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("sites.id"))
    equipment_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("equipment.id"))
    description: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(IncidentStatus, server_default="open")
    opened_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    opened_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))

    site: Mapped[Site | None] = relationship(lazy="joined")
    equipment: Mapped[Equipment | None] = relationship(lazy="joined")
    opener: Mapped[User | None] = relationship(lazy="joined")
    updates: Mapped[list[IncidentUpdate]] = relationship(lazy="selectin", cascade="all, delete-orphan",
                                                         order_by=IncidentUpdate.created_at)


class OrderTemplate(Base):
    __tablename__ = "order_templates"
    id: Mapped[uuid.UUID] = _pk()
    name: Mapped[str] = mapped_column(Text, unique=True)
    schema: Mapped[dict] = mapped_column(JSONB)
    is_active: Mapped[bool] = mapped_column(Boolean, server_default="true")


class Order(Base):
    __tablename__ = "orders"
    id: Mapped[uuid.UUID] = _pk()
    template_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("order_templates.id"))
    title: Mapped[str] = mapped_column(Text)
    content: Mapped[dict] = mapped_column(JSONB)
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))

    template: Mapped[OrderTemplate] = relationship(lazy="joined")
    creator: Mapped[User | None] = relationship(lazy="joined")


class ScheduleRules(Base):
    __tablename__ = "schedule_rules"
    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, server_default="1")
    operators_per_shift: Mapped[int] = mapped_column(SmallInteger)
    min_rest_hours: Mapped[int] = mapped_column(SmallInteger)
    max_shifts_per_week: Mapped[int] = mapped_column(SmallInteger)
    max_nights_per_week: Mapped[int] = mapped_column(SmallInteger)
    max_hours_per_week: Mapped[int] = mapped_column(SmallInteger)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))


class MapSettings(Base):
    __tablename__ = "map_settings"
    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, server_default="1")
    tile_url: Mapped[str | None] = mapped_column(Text)
    max_zoom: Mapped[int] = mapped_column(SmallInteger)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))


class LogEntry(Base):
    """יומן מבצעי: a timestamped entry of the shift, optionally linked to a record."""
    __tablename__ = "log_entries"
    id: Mapped[uuid.UUID] = _pk()
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))
    kind: Mapped[str] = mapped_column(Text, server_default="event")
    body: Mapped[str] = mapped_column(Text)
    is_important: Mapped[bool] = mapped_column(Boolean, server_default="false")
    site_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("sites.id"))
    equipment_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("equipment.id"))
    incident_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("incidents.id"))
    work_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("works.id"))
    shift_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("shifts.id", ondelete="SET NULL"))
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))

    site: Mapped[Site | None] = relationship(lazy="joined")
    equipment: Mapped[Equipment | None] = relationship(lazy="joined")
    incident: Mapped[Incident | None] = relationship(lazy="joined")
    work: Mapped[Work | None] = relationship(lazy="joined")
    shift: Mapped[Shift | None] = relationship(lazy="joined")
    author: Mapped[User | None] = relationship(lazy="joined")


class Contact(Base):
    """Phone book entry that is not a person: a call center, duty desk or general line (spec 4.17)."""
    __tablename__ = "contacts"
    id: Mapped[uuid.UUID] = _pk()
    name: Mapped[str] = mapped_column(Text)
    unit_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("units.id"))
    phone: Mapped[str | None] = mapped_column(Text)
    red_phone: Mapped[str | None] = mapped_column(Text)
    notes: Mapped[str | None] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(Boolean, server_default="true")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))

    unit: Mapped[Unit | None] = relationship(lazy="joined")
