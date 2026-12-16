"""API error format: {"detail": {"code": <code>, "field": <field or null>}}.
The frontend maps codes to Hebrew messages (he.ts → errors)."""
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from sqlalchemy.exc import DBAPIError, IntegrityError

# DB constraint name -> form field it belongs to
CONSTRAINT_FIELDS = {
    "people_personal_number_key": "personal_number",
    "units_name_key": "name",
    "sites_name_key": "name",
    "equipment_types_name_key": "name",
    "equipment_type_id_serial_number_key": "serial_number",
    "approvers_unit_id_contact_id_key": "contact_id",
    "outage_types_name_key": "name",
    "users_username_key": "username",
    "users_person_id_key": "person_id",
    "shift_schemes_name_key": "name",
    "shift_types_scheme_id_name_key": "name",
    "order_templates_name_key": "name",
    "platforms_name_key": "name",
    "supernova_packages_package_code_key": "package_code",
    "luxury_items_supernova_package_id_key": "supernova_package_id",
    "chk_contact_has_number": "phone",
}


def api_error(status: int, code: str, field: str | None = None, **params: str) -> HTTPException:
    """`params` are interpolated into the Hebrew message by the frontend ({name} etc.)."""
    detail: dict = {"code": code, "field": field}
    if params:
        detail["params"] = params
    return HTTPException(status, detail)


def _diag(exc: DBAPIError) -> tuple[str | None, str | None]:
    diag = getattr(exc.orig, "diag", None)
    return getattr(exc.orig, "sqlstate", None), getattr(diag, "constraint_name", None)


def install(app: FastAPI) -> None:
    @app.exception_handler(IntegrityError)
    async def integrity(_: Request, exc: IntegrityError) -> JSONResponse:
        sqlstate, constraint = _diag(exc)
        code = {"23505": "unique", "23503": "invalid_reference", "23514": "check"}.get(sqlstate or "", "integrity")
        return JSONResponse({"detail": {"code": code, "field": CONSTRAINT_FIELDS.get(constraint or "")}}, 409)

    @app.exception_handler(DBAPIError)
    async def dbapi(_: Request, exc: DBAPIError) -> JSONResponse:
        sqlstate, _c = _diag(exc)
        if sqlstate == "23514":  # raised by our category-check triggers
            return JSONResponse({"detail": {"code": "category", "field": None}}, 409)
        raise exc
