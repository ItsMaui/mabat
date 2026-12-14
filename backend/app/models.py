"""ORM mappings. The DDL source of truth is db/schema.sql (applied by Alembic);
these classes only map existing tables. Add mappings as modules are built."""
import uuid
from datetime import datetime, time

from sqlalchemy import Boolean, DateTime, ForeignKey, SmallInteger, Text, Time
from sqlalchemy.dialects.postgresql import ENUM, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(DeclarativeBase):
    pass


PersonCategory = ENUM("shift_operator", "other", name="person_category", create_type=False)
ServiceType = ENUM("regular", "reserve", name="service_type", create_type=False)


class Person(Base):
    __tablename__ = "people"
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default="gen_random_uuid()")
    category: Mapped[str] = mapped_column(PersonCategory)
    full_name: Mapped[str] = mapped_column(Text)
    rank: Mapped[str] = mapped_column(Text)
    phone: Mapped[str] = mapped_column(Text)
    personal_number: Mapped[str] = mapped_column(Text, unique=True)
    service: Mapped[str] = mapped_column(ServiceType)
    photo_url: Mapped[str | None] = mapped_column(Text)
    red_phone: Mapped[str | None] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(Boolean, server_default="true")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default="now()")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default="now()")


class User(Base):
    __tablename__ = "users"
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default="gen_random_uuid()")
    person_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("people.id"), unique=True)
    username: Mapped[str] = mapped_column(Text, unique=True)
    password_hash: Mapped[str] = mapped_column(Text)
    is_admin: Mapped[bool] = mapped_column(Boolean, server_default="false")
    is_active: Mapped[bool] = mapped_column(Boolean, server_default="true")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default="now()")

    person: Mapped[Person] = relationship(lazy="joined")


class ShiftScheme(Base):
    __tablename__ = "shift_schemes"
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default="gen_random_uuid()")
    name: Mapped[str] = mapped_column(Text, unique=True)
    is_active: Mapped[bool] = mapped_column(Boolean, server_default="true")


class ShiftType(Base):
    __tablename__ = "shift_types"
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default="gen_random_uuid()")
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
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default="gen_random_uuid()")
    shift_type_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("shift_types.id"))
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    ends_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))

    shift_type: Mapped[ShiftType] = relationship(lazy="joined")
    assignments: Mapped[list[ShiftAssignment]] = relationship(lazy="selectin", cascade="all, delete-orphan")
