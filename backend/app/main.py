from fastapi import APIRouter, FastAPI
from sqlalchemy import text

from app.api import auth, shifts
from app.db import engine

app = FastAPI(title="MABAT API", docs_url="/api/docs", openapi_url="/api/openapi.json", redoc_url=None)

api = APIRouter(prefix="/api")
api.include_router(auth.router)
api.include_router(shifts.router)


@api.get("/health", tags=["meta"])
def health() -> dict:
    with engine.connect() as conn:
        conn.execute(text("SELECT 1"))
    return {"status": "ok"}


app.include_router(api)
