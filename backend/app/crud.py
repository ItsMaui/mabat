"""Generic CRUD routes for descriptor tables.

Descriptors are never hard-deleted: deactivate with PATCH {"is_active": false}.
Lists are small (hundreds of rows), so they return everything and the UI
filters client-side.
"""
import uuid
from collections.abc import Callable
from typing import Any

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.deps import AuditedSession, DbSession, current_user, require_admin
from app.errors import api_error

Validator = Callable[[Session, Any, dict], None]


def get_or_404(session: Session, model: type, obj_id: uuid.UUID) -> Any:
    obj = session.get(model, obj_id)
    if obj is None:
        raise api_error(status.HTTP_404_NOT_FOUND, "not_found")
    return obj


def register_crud(
    router: APIRouter,
    *,
    path: str,
    model: type,
    create: type[BaseModel],
    update: type[BaseModel],
    out: Callable[[Any], BaseModel],
    out_model: type[BaseModel],
    order_by: Any,
    admin_write: bool = False,
    validate: Validator | None = None,
) -> None:
    write_guard = [Depends(require_admin)] if admin_write else [Depends(current_user)]
    name = model.__tablename__
    order = order_by if isinstance(order_by, tuple) else (order_by,)

    @router.get(path, response_model=list[out_model], name=f"list_{name}")
    def list_items(session: DbSession, _=Depends(current_user)):
        return [out(o) for o in session.scalars(select(model).order_by(*order)).unique()]

    @router.get(path + "/{obj_id}", response_model=out_model, name=f"get_{name}")
    def get_item(obj_id: uuid.UUID, session: DbSession, _=Depends(current_user)):
        return out(get_or_404(session, model, obj_id))

    @router.post(path, response_model=out_model, status_code=status.HTTP_201_CREATED, dependencies=write_guard,
                 name=f"create_{name}")
    def create_item(body: create, session: AuditedSession):  # type: ignore[valid-type]
        data = body.model_dump()
        obj = model(**data)
        if validate:
            validate(session, obj, data)
        session.add(obj)
        session.commit()
        session.refresh(obj)
        return out(obj)

    @router.patch(path + "/{obj_id}", response_model=out_model, dependencies=write_guard, name=f"update_{name}")
    def update_item(obj_id: uuid.UUID, body: update, session: AuditedSession):  # type: ignore[valid-type]
        obj = get_or_404(session, model, obj_id)
        data = body.model_dump(exclude_unset=True)
        for key, value in data.items():
            if value is None and not model.__table__.c[key].nullable:
                raise api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "required", key)
        for key, value in data.items():
            setattr(obj, key, value)
        if validate:
            validate(session, obj, data)
        session.commit()
        session.refresh(obj)
        return out(obj)
