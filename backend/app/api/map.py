"""Map (spec 3.8): the tile server setting. The points come from the descriptor lists (sites, equipment,
supernova packages); the browser converts their ITM grid references to lat/lon."""
from typing import Annotated

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, BeforeValidator, Field, StringConstraints

from app.errors import api_error
from app.deps import AuditedSession, CurrentUser, DbSession, require_admin
from app.models import MapSettings
from app.validation import blank_to_none

router = APIRouter(tags=["map"])

# an http(s) URL template with {z}, {x} and {y}, e.g. http://maps.example/tiles/{z}/{x}/{y}.png
TileUrl = Annotated[Annotated[str, StringConstraints(max_length=500, pattern=r"^https?://\S+$")] | None,
                    BeforeValidator(blank_to_none)]


class MapSettingsIn(BaseModel):
    tile_url: TileUrl = None
    max_zoom: int = Field(18, ge=1, le=22)


def _get(session) -> MapSettings:
    m = session.get(MapSettings, 1)
    if m is None:
        m = MapSettings(id=1, max_zoom=18)
        session.add(m)
        session.flush()
    return m


def _out(m: MapSettings) -> MapSettingsIn:
    return MapSettingsIn(tile_url=m.tile_url, max_zoom=m.max_zoom)


@router.get("/map-settings", response_model=MapSettingsIn)
def read_map_settings(session: DbSession, _: CurrentUser):
    return _out(_get(session))


@router.put("/map-settings", response_model=MapSettingsIn, dependencies=[Depends(require_admin)])
def update_map_settings(body: MapSettingsIn, session: AuditedSession):
    if body.tile_url and not all(k in body.tile_url for k in ("{z}", "{x}", "{y}")):
        raise api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "invalid_tile_url", "tile_url")
    m = _get(session)
    m.tile_url, m.max_zoom = body.tile_url, body.max_zoom
    session.commit()
    return _out(m)
