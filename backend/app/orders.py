"""Order templates: the field definitions stored in `order_templates.schema`, and checking an order's values
against them. A template is a list of fields; the order form and the printed document are built from it."""
import re
from datetime import date
from typing import Annotated, Literal

from fastapi import status
from pydantic import BaseModel, Field, StringConstraints, model_validator

from app.errors import api_error

FieldType = Literal["text", "date", "select", "textarea", "section"]
Label = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
Option = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
MAX_LEN = {"text": 300, "date": 10, "select": 80, "textarea": 20_000, "section": 20_000}


class FieldDef(BaseModel):
    key: str = Field(pattern=r"^[a-z][a-z0-9_]{0,39}$")
    label: Label
    type: FieldType
    required: bool = False
    options: list[Option] = Field(default=[], max_length=30)  # select only
    banner: bool = False  # select only: printed at the top and bottom of every page (classification)

    @model_validator(mode="after")
    def _shape(self) -> "FieldDef":
        if self.type == "select":
            if not self.options:
                raise ValueError("select needs options")
            if len(set(self.options)) != len(self.options):
                raise ValueError("duplicate options")
        else:
            self.options, self.banner = [], False
        return self


class Logos(BaseModel):
    """Fixed images at the top of every order (uploaded by an admin, /api/files/logos/...)."""
    right: str | None = None
    left: str | None = None


class TemplateFields(BaseModel):
    fields: list[FieldDef] = Field(min_length=1, max_length=60)

    @model_validator(mode="after")
    def _unique(self) -> "TemplateSchema":
        keys = [f.key for f in self.fields]
        if len(set(keys)) != len(keys):
            raise ValueError("duplicate field keys")
        if sum(f.banner for f in self.fields) > 1:
            raise ValueError("one banner field at most")
        return self


class TemplateSchema(TemplateFields):
    """What `order_templates.schema` holds."""
    logos: Logos = Logos()


def clean_content(schema: dict, content: dict[str, str | None]) -> dict[str, str]:
    """Values of the template's fields only, trimmed; 422 on a missing required or invalid value."""
    bad = lambda code, key, **p: api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, code, f"content.{key}", **p)  # noqa: E731
    out: dict[str, str] = {}
    for f in TemplateSchema.model_validate(schema).fields:
        raw = content.get(f.key)
        value = raw.strip() if isinstance(raw, str) else ""
        if not value:
            if f.required:
                raise bad("required", f.key, name=f.label)
            continue
        if len(value) > MAX_LEN[f.type]:
            raise bad("too_long", f.key, name=f.label)
        if f.type == "date":
            if not re.fullmatch(r"\d{4}-\d\d-\d\d", value):
                raise bad("invalid_date", f.key, name=f.label)
            try:
                date.fromisoformat(value)
            except ValueError:
                raise bad("invalid_date", f.key, name=f.label) from None
        if f.type == "select" and value not in f.options:
            raise bad("invalid_option", f.key, name=f.label)
        out[f.key] = value
    return out


# The general template (seeded; admins edit it in settings). Fake/neutral wording only.
GENERAL_TEMPLATE = {
    "fields": [
        {"key": "classification", "label": "סיווג", "type": "select", "required": True, "banner": True,
         "options": ["בלמ\"ס", "שמור", "סודי", "סודי ביותר"]},
        {"key": "date", "label": "תאריך", "type": "date", "required": True},
        {"key": "reference", "label": "סימוכין", "type": "text"},
        {"key": "issuer", "label": "גורם מוציא", "type": "text", "required": True},
        {"key": "situation", "label": "מצב", "type": "section"},
        {"key": "mission", "label": "משימה", "type": "section", "required": True},
        {"key": "execution", "label": "ביצוע", "type": "section"},
        {"key": "logistics", "label": "מנהלה", "type": "section"},
        {"key": "command", "label": "פיקוד וקשר", "type": "section"},
        {"key": "distribution", "label": "תפוצה", "type": "textarea"},
        {"key": "signer", "label": "שם החותם", "type": "text"},
        {"key": "signer_role", "label": "תפקיד החותם", "type": "text"},
    ]
}
