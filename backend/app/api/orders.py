"""Orders (פקודות): created from a template, values in `orders.content`; printed to PDF by the browser."""
import uuid
from datetime import datetime

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel
from sqlalchemy import select

from app.crud import get_or_404
from app.deps import AuditedSession, CurrentUser, DbSession, require_admin
from app.errors import api_error
from app.models import Order, OrderTemplate
from app.orders import TemplateSchema, clean_content
from app.validation import Name, ShortText

router = APIRouter(tags=["orders"])


class TemplateIn(TemplateSchema):
    """`order_templates.schema` is {"fields": [...]}; the API sends the fields beside the name."""
    name: Name


class TemplateOut(TemplateIn):
    id: uuid.UUID
    orders_count: int


class OrderIn(BaseModel):
    template_id: uuid.UUID
    title: ShortText
    content: dict[str, str | None] = {}


class OrderOut(BaseModel):
    id: uuid.UUID
    template_id: uuid.UUID
    template_name: str
    title: str
    content: dict[str, str]
    created_by_name: str | None
    created_at: datetime
    updated_at: datetime


def template_out(session, t: OrderTemplate) -> TemplateOut:
    n = len(session.scalars(select(Order.id).where(Order.template_id == t.id)).all())
    return TemplateOut(id=t.id, name=t.name, fields=TemplateSchema.model_validate(t.schema).fields, orders_count=n)


def order_out(o: Order) -> OrderOut:
    return OrderOut(id=o.id, template_id=o.template_id, template_name=o.template.name, title=o.title,
                    content=o.content or {}, created_by_name=o.creator.person.full_name if o.creator else None,
                    created_at=o.created_at, updated_at=o.updated_at)


# ---------------------------------------------------------------- templates

@router.get("/order-templates", response_model=list[TemplateOut])
def list_templates(session: DbSession, _: CurrentUser):
    return [template_out(session, t) for t in session.scalars(select(OrderTemplate).order_by(OrderTemplate.name))]


@router.get("/order-templates/{template_id}", response_model=TemplateOut)
def get_template(template_id: uuid.UUID, session: DbSession, _: CurrentUser):
    return template_out(session, get_or_404(session, OrderTemplate, template_id))


@router.put("/order-templates/{template_id}", response_model=TemplateOut,
            dependencies=[Depends(require_admin)])
def update_template(template_id: uuid.UUID, body: TemplateIn, session: AuditedSession):
    t = get_or_404(session, OrderTemplate, template_id)
    t.name = body.name
    t.schema = TemplateSchema(fields=body.fields).model_dump()
    session.commit()
    return template_out(session, t)


# ---------------------------------------------------------------- orders

def _template(session, template_id: uuid.UUID) -> OrderTemplate:
    t = session.get(OrderTemplate, template_id)
    if t is None:
        raise api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "not_found", "template_id")
    return t


@router.get("/orders", response_model=list[OrderOut])
def list_orders(session: DbSession, _: CurrentUser):
    return [order_out(o) for o in session.scalars(select(Order).order_by(Order.created_at.desc()))]


@router.get("/orders/{order_id}", response_model=OrderOut)
def get_order(order_id: uuid.UUID, session: DbSession, _: CurrentUser):
    return order_out(get_or_404(session, Order, order_id))


@router.post("/orders", response_model=OrderOut, status_code=201)
def create_order(body: OrderIn, session: AuditedSession, user: CurrentUser):
    t = _template(session, body.template_id)
    o = Order(template_id=t.id, title=body.title, content=clean_content(t.schema, body.content), created_by=user.id)
    session.add(o)
    session.commit()
    session.refresh(o)
    return order_out(o)


@router.put("/orders/{order_id}", response_model=OrderOut)
def update_order(order_id: uuid.UUID, body: OrderIn, session: AuditedSession, _: CurrentUser):
    o = get_or_404(session, Order, order_id)
    if body.template_id != o.template_id:
        raise api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "template_fixed", "template_id")
    o.title = body.title
    o.content = clean_content(o.template.schema, body.content)
    session.commit()
    session.refresh(o)
    return order_out(o)


@router.delete("/orders/{order_id}", status_code=204)
def delete_order(order_id: uuid.UUID, session: AuditedSession, _: CurrentUser) -> None:
    session.delete(get_or_404(session, Order, order_id))
    session.commit()
