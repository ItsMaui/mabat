"""Background job: every 30 s run the handover tick (generate drafts, skip overdue ones).
A plain thread, no extra dependency; several workers are safe (the tick takes an advisory lock)."""
import logging
import threading
from datetime import datetime

from app.config import TZ
from app.db import SessionLocal
from app.handovers import tick

log = logging.getLogger("mabat.scheduler")
INTERVAL_S = 30


def run_once() -> None:
    with SessionLocal() as session, session.begin():
        tick(session, datetime.now(TZ))


def start() -> threading.Event:
    stop = threading.Event()

    def loop() -> None:
        while not stop.is_set():
            try:
                run_once()
            except Exception:  # keep the loop alive (e.g. DB restarting)
                log.exception("handover tick failed")
            stop.wait(INTERVAL_S)

    threading.Thread(target=loop, name="handover-scheduler", daemon=True).start()
    return stop
