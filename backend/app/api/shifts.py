from fastapi import APIRouter
from pydantic import BaseModel

from app.deps import CurrentUser, DbSession
from app.schemas import ShiftOut, shift_out
from app.shifts import active_shifts, next_shifts

router = APIRouter(prefix="/shifts", tags=["shifts"])


class CurrentShiftsOut(BaseModel):
    current: list[ShiftOut]
    next: list[ShiftOut]


@router.get("/current", response_model=CurrentShiftsOut)
def current(_: CurrentUser, session: DbSession) -> CurrentShiftsOut:
    return CurrentShiftsOut(
        current=[shift_out(s) for s in active_shifts(session)],
        next=[shift_out(s) for s in next_shifts(session)],
    )
