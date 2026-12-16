"""Shared input types and helpers for request bodies."""
import re
import uuid
from datetime import datetime
from typing import Annotated, Any

from fastapi import status
from pydantic import AfterValidator, BaseModel, BeforeValidator, StringConstraints, create_model
from sqlalchemy.orm import Session

from app.config import TZ
from app.errors import api_error

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
ShortText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
# נ.צ: Israeli Transverse Mercator (רשת ישראל החדשה), 6-digit easting / 6-digit northing in meters.
# Accepts "/", "," or spaces between them; stored as "EEEEEE/NNNNNN". The ranges are a loose box around the
# region (plain typos fail, real points pass). The map converts ITM to lat/lon (frontend, proj4, EPSG:2039).
_GRID_RE = re.compile(r"^(\d{6})\s*[/,\s]\s*(\d{6})$")
ITM_EASTING = (100_000, 350_000)
ITM_NORTHING = (350_000, 900_000)


def normalize_grid_ref(v: Any) -> Any:
    if not isinstance(v, str):
        return v
    m = _GRID_RE.match(v.strip())
    if not m or not (ITM_EASTING[0] <= int(m[1]) <= ITM_EASTING[1]
                     and ITM_NORTHING[0] <= int(m[2]) <= ITM_NORTHING[1]):
        raise ValueError("invalid_grid_ref")  # → he.ts errors.invalid_grid_ref
    return f"{m[1]}/{m[2]}"


GridRef = Annotated[str, BeforeValidator(normalize_grid_ref)]


def blank_to_none(v: Any) -> Any:
    return (v.strip() or None) if isinstance(v, str) else v


# An optional field where an empty input means "none".
OptText = Annotated[Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)] | None,
                    BeforeValidator(blank_to_none)]
OptGridRef = Annotated[GridRef | None, BeforeValidator(blank_to_none)]
# A naive datetime from the UI ("YYYY-MM-DDTHH:MM") is Israel time.
IsraelDateTime = Annotated[datetime, AfterValidator(lambda t: t if t.tzinfo else t.replace(tzinfo=TZ))]
# Shift-operator colors (board highlight). Mirrors frontend/src/colors.ts.
OPERATOR_COLORS = (
    "#e03131", "#1971c2", "#2f9e44", "#f08c00", "#9c36b5", "#0c8599", "#e64980",
    "#66a80f", "#5f3dc4", "#fab005", "#364fc7", "#099268", "#a0522d", "#495057",
)
Color = Annotated[str, StringConstraints(strip_whitespace=True, to_lower=True, pattern=r"^#[0-9a-fA-F]{6}$")]
Phone = Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^[0-9+\-\s]{3,20}$")]
OptPhone = Annotated[Phone | None, BeforeValidator(blank_to_none)]
PersonalNumber = Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^\d{5,9}$")]
Username = Annotated[str, StringConstraints(strip_whitespace=True, to_lower=True, pattern=r"^[A-Za-z][A-Za-z0-9._-]{1,31}$")]
Password = Annotated[str, StringConstraints(min_length=6, max_length=128)]


def partial(model: type[BaseModel], name: str, **extra: Any) -> type[BaseModel]:
    """PATCH body: every field of `model` optional, plus `is_active` and extras."""
    # keep each field's constraints (strip, length, pattern, validators): Annotated[type, *metadata]
    fields: dict[str, Any] = {k: (Annotated[(f.annotation, *f.metadata)] | None if f.metadata else f.annotation | None,
                                  None)
                              for k, f in model.model_fields.items()}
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
