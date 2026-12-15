from fastapi import APIRouter, FastAPI
from sqlalchemy import text

from app import errors
from app.api import audit, auth, descriptors, incidents, people, settings_api, shift_board, shifts, works
from app.db import engine

app = FastAPI(title="MABAT API", docs_url="/api/docs", openapi_url="/api/openapi.json", redoc_url=None)

api = APIRouter(prefix="/api")
api.include_router(auth.router)
api.include_router(shifts.router)
api.include_router(shift_board.router)
api.include_router(shift_board.constraints_router)
api.include_router(people.router)
api.include_router(descriptors.router)
api.include_router(settings_api.router)
api.include_router(works.router)
api.include_router(incidents.router)
api.include_router(audit.router)


@api.get("/health", tags=["meta"])
def health() -> dict:
    with engine.connect() as conn:
        conn.execute(text("SELECT 1"))
    return {"status": "ok"}


app.include_router(api)
errors.install(app)
