"""Daily order (פקודת יום): GET /api/daily-order?day=YYYY-MM-DD → .pptx download. See app/daily_order.py."""
from datetime import date, datetime
from typing import Annotated
from urllib.parse import quote

from fastapi import APIRouter, Query, Response

from app.config import TZ
from app.daily_order import build
from app.deps import CurrentUser, DbSession

router = APIRouter(tags=["orders"])

PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation"


@router.get("/daily-order", response_class=Response)
def daily_order(user: CurrentUser, session: DbSession, day: date | None = None,
                classification: Annotated[str | None, Query(max_length=40)] = None) -> Response:
    day = day or datetime.now(TZ).date()
    content = build(session, day, (classification or "").strip() or None, user.person.full_name)
    name = f"פקודת יום {day.strftime('%d-%m-%Y')}.pptx"
    return Response(content, media_type=PPTX, headers={
        "Content-Disposition": f"attachment; filename=\"daily-order-{day}.pptx\"; filename*=UTF-8''{quote(name)}",
    })
