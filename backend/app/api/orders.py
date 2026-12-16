"""Orders (פקודות): created from a template, values in `orders.content`; printed to PDF by the browser."""
import uuid
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, File, UploadFile, status
from pydantic import BaseModel
from sqlalchemy import select

from app.crud import get_or_404
from app.deps import AuditedSession, CurrentUser, DbSession, current_user, require_admin
from app.errors import api_error
from app.models import Order, OrderTemplate
from app.files import copy_image, delete_image, save_image, serve_image
from app.orders import Logos, TemplateFields, TemplateSchema, clean_content
from app.validation import Name, ShortText

router = APIRouter(tags=["orders"])


class TemplateIn(TemplateFields):
    """`order_templates.schema` holds the fields and the logos; the API sends them beside the name.
    Logos change only through their upload endpoints."""
    name: Name


class TemplateUpdate(TemplateIn):
    is_active: bool | None = None  # None: unchanged


class TemplateCreate(TemplateIn):
    copy_from: uuid.UUID | None = None  # duplicate: also copies that template's logos


class TemplateOut(TemplateIn):
    id: uuid.UUID
    is_active: bool
    logos: Logos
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
    sc = TemplateSchema.model_validate(t.schema)
    return TemplateOut(id=t.id, name=t.name, is_active=t.is_active, fields=sc.fields, logos=sc.logos,
                       orders_count=n)


def order_out(o: Order) -> OrderOut:
    return OrderOut(id=o.id, template_id=o.template_id, template_name=o.template.name, title=o.title,
                    content=o.content or {}, created_by_name=o.creator.person.full_name if o.creator else None,
                    created_at=o.created_at, updated_at=o.updated_at)


# ---------------------------------------------------------------- templates

@router.get("/order-templates", response_model=list[TemplateOut])  # active first
def list_templates(session: DbSession, _: CurrentUser):
    return [template_out(session, t) for t in session.scalars(
        select(OrderTemplate).order_by(OrderTemplate.is_active.desc(), OrderTemplate.name))]


@router.get("/order-templates/{template_id}", response_model=TemplateOut)
def get_template(template_id: uuid.UUID, session: DbSession, _: CurrentUser):
    return template_out(session, get_or_404(session, OrderTemplate, template_id))


def _keep_one_active(session, t: OrderTemplate) -> None:
    """Orders need a template: the last active one cannot be deactivated or deleted."""
    others = session.scalars(select(OrderTemplate.id).where(OrderTemplate.is_active, OrderTemplate.id != t.id)).first()
    if t.is_active and others is None:
        raise api_error(status.HTTP_409_CONFLICT, "last_active_template")


@router.post("/order-templates", response_model=TemplateOut, status_code=201,
             dependencies=[Depends(require_admin)])
def create_template(body: TemplateCreate, session: AuditedSession):
    logos = Logos()
    if body.copy_from:
        src = TemplateSchema.model_validate(get_or_404(session, OrderTemplate, body.copy_from).schema).logos
        logos = Logos(right=copy_image(src.right, "logos", "right"), left=copy_image(src.left, "logos", "left"))
    t = OrderTemplate(name=body.name, schema=TemplateSchema(fields=body.fields, logos=logos).model_dump())
    session.add(t)
    try:
        session.commit()
    except Exception:
        for url in (logos.right, logos.left):
            delete_image(url, "logos")
        raise
    session.refresh(t)
    return template_out(session, t)


@router.put("/order-templates/{template_id}", response_model=TemplateOut,
            dependencies=[Depends(require_admin)])
def update_template(template_id: uuid.UUID, body: TemplateUpdate, session: AuditedSession):
    t = get_or_404(session, OrderTemplate, template_id)
    if body.is_active is False:
        _keep_one_active(session, t)
    t.name = body.name
    t.schema = TemplateSchema(fields=body.fields, logos=TemplateSchema.model_validate(t.schema).logos).model_dump()
    if body.is_active is not None:
        t.is_active = body.is_active
    session.commit()
    return template_out(session, t)


@router.delete("/order-templates/{template_id}", status_code=204, dependencies=[Depends(require_admin)])
def delete_template(template_id: uuid.UUID, session: AuditedSession) -> None:
    """Only a template no order was made from; otherwise deactivate it."""
    t = get_or_404(session, OrderTemplate, template_id)
    if session.scalars(select(Order.id).where(Order.template_id == t.id)).first() is not None:
        raise api_error(status.HTTP_409_CONFLICT, "template_in_use")
    _keep_one_active(session, t)
    logos = TemplateSchema.model_validate(t.schema).logos
    session.delete(t)
    session.commit()
    for url in (logos.right, logos.left):
        delete_image(url, "logos")


Side = Literal["right", "left"]


def _set_logo(session, t: OrderTemplate, side: str, url: str | None) -> str | None:
    sc = TemplateSchema.model_validate(t.schema)
    old = getattr(sc.logos, side)
    setattr(sc.logos, side, url)
    t.schema = sc.model_dump()
    session.commit()
    return old


@router.post("/order-templates/{template_id}/logos/{side}", response_model=TemplateOut,
             dependencies=[Depends(require_admin)])
async def upload_logo(template_id: uuid.UUID, side: Side, session: AuditedSession, file: UploadFile = File(...)):
    t = get_or_404(session, OrderTemplate, template_id)
    url = await save_image(file, "logos", side, "logo")
    delete_image(_set_logo(session, t, side, url), "logos")
    return template_out(session, t)


@router.delete("/order-templates/{template_id}/logos/{side}", response_model=TemplateOut,
               dependencies=[Depends(require_admin)])
def delete_logo(template_id: uuid.UUID, side: Side, session: AuditedSession):
    t = get_or_404(session, OrderTemplate, template_id)
    delete_image(_set_logo(session, t, side, None), "logos")
    return template_out(session, t)


@router.get("/files/logos/{name}", dependencies=[Depends(current_user)])
def get_logo(name: str):
    return serve_image("logos", name)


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
    if not t.is_active:
        raise api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "inactive_reference", "template_id")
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
