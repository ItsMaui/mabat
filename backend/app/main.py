from contextlib import asynccontextmanager

from fastapi import APIRouter, Depends, FastAPI
from sqlalchemy import text

from app import errors, scheduler
from app.api import alerts, audit, backups, log, phonebook, timeline, reports, search, auth, dashboard, descriptors, handovers, incidents, daily_order, orders, people, schedule, settings_api, shift_board, shifts, works
from app.api import map as map_api
from app.config import settings
from app.db import engine
from app.lock import enforce_lock
from app.permissions import enforce_role


@asynccontextmanager
async def lifespan(_: FastAPI):
    stop = scheduler.start() if settings.scheduler_enabled else None
    yield
    if stop:
        stop.set()


app = FastAPI(title="MABAT API", docs_url="/api/docs", openapi_url="/api/openapi.json", redoc_url=None,
              lifespan=lifespan)

api = APIRouter(prefix="/api", dependencies=[Depends(enforce_lock), Depends(enforce_role)])
api.include_router(auth.router)
api.include_router(shifts.router)
api.include_router(schedule.router)
api.include_router(daily_order.router)
api.include_router(shift_board.router)
api.include_router(shift_board.constraints_router)
api.include_router(people.router)
api.include_router(descriptors.router)
api.include_router(settings_api.router)
api.include_router(works.router)
api.include_router(incidents.router)
api.include_router(audit.router)
api.include_router(handovers.router)
api.include_router(dashboard.router)
api.include_router(alerts.router)
api.include_router(reports.router)
api.include_router(search.router)
api.include_router(log.router)
api.include_router(backups.router)
api.include_router(phonebook.router)
api.include_router(timeline.router)
api.include_router(orders.router)
api.include_router(map_api.router)


@api.get("/health", tags=["meta"])
def health() -> dict:
    with engine.connect() as conn:
        conn.execute(text("SELECT 1"))
    return {"status": "ok"}


app.include_router(api)
errors.install(app)

if settings.static_dir:  # no nginx (the Windows server): the API serves the built frontend too
    from app.static import mount_frontend

    mount_frontend(app, settings.static_dir)
