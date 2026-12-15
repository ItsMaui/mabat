"""Shared input types and helpers for request bodies."""
import uuid
from typing import Annotated, Any

from fastapi import status
from pydantic import BaseModel, StringConstraints, create_model
from sqlalchemy.orm import Session

from app.errors import api_error

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
ShortText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
GridRef = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]  # format TBD
# Shift-operator colors (board highlight). Mirrors frontend/src/colors.ts.
OPERATOR_COLORS = (
    "#e03131", "#1971c2", "#2f9e44", "#f08c00", "#9c36b5", "#0c8599", "#e64980",
    "#66a80f", "#5f3dc4", "#fab005", "#364fc7", "#099268", "#a0522d", "#495057",
)
Color = Annotated[str, StringConstraints(strip_whitespace=True, to_lower=True, pattern=r"^#[0-9a-fA-F]{6}$")]
Phone = Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^[0-9+\-\s]{3,20}$")]
PersonalNumber = Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^\d{5,9}$")]
Username = Annotated[str, StringConstraints(strip_whitespace=True, to_lower=True, pattern=r"^[A-Za-z][A-Za-z0-9._-]{1,31}$")]
Password = Annotated[str, StringConstraints(min_length=6, max_length=128)]


def partial(model: type[BaseModel], name: str, **extra: Any) -> type[BaseModel]:
    """PATCH body: every field of `model` optional, plus `is_active` and extras."""
    fields: dict[str, Any] = {k: (f.annotation | None, None) for k, f in model.model_fields.items()}
    fields["is_active"] = (bool | None, None)
    fields.update(extra)
    return create_model(name, **fields)


def ensure_active(session: Session, model: type, obj_id: uuid.UUID | None, field: str) -> Any:
    """Reject references to missing or deactivated records."""
    if obj_id is None:
        return None
    obj = session.get(model, obj_id)
    if obj is None:
        raise api_error(status.HTTP_409_CONFLICT, "invalid_reference", field)
    if not getattr(obj, "is_active", True):
        raise api_error(status.HTTP_409_CONFLICT, "inactive_reference", field)
    return obj
