"""The first start of a new installation: the admin user and the definitions the system needs to work.

Used by the production entry point (app/serve.py) on an empty database, and by the dev seed
(`python -m app.seed --reset --admin-only`). No fake data here: it is safe on the real network.
"""
import json
from datetime import time

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.orders import GENERAL_TEMPLATE
from app.security import hash_password

# Spec 4.4: the three shift schemes (definitions, editable later in the settings).
SCHEMES = {
    "8-8-8": [("בוקר", time(8), time(16)), ("צהריים", time(16), time(0)), ("לילה", time(0), time(8))],
    "12-12": [("בוקר", time(8), time(20)), ("לילה", time(20), time(8))],
    "12-8-8": [("בוקר", time(9), time(17)), ("צהריים", time(13), time(21)), ("לילה", time(21), time(9))],
}
ADMIN_PERSONAL_NUMBER = "0000000"  # placeholder: the admin edits their own details after the first login


def has_users(session: Session) -> bool:
    return bool(session.execute(text("SELECT EXISTS (SELECT 1 FROM users)")).scalar())


def create_base(session: Session, admin_password: str, admin_username: str = "admin") -> None:
    """The admin (with its person), the shift schemes and the general order template, each only if missing."""
    pid = session.execute(text("""
        INSERT INTO people (category, full_name, rank, phone, personal_number, service)
        VALUES ('other', 'מנהל מערכת', '-', '000', :pn, 'regular') RETURNING id"""),
        {"pn": ADMIN_PERSONAL_NUMBER}).scalar_one()
    session.execute(text("INSERT INTO users (person_id, username, password_hash, role) VALUES (:p, :u, :h, 'admin')"),
                    {"p": pid, "u": admin_username, "h": hash_password(admin_password)})
    if not session.execute(text("SELECT EXISTS (SELECT 1 FROM shift_schemes)")).scalar():
        for scheme, types in SCHEMES.items():
            sid = session.execute(text("INSERT INTO shift_schemes (name) VALUES (:n) RETURNING id"),
                                  {"n": scheme}).scalar_one()
            for order, (name, start, end) in enumerate(types):
                session.execute(text("""INSERT INTO shift_types (scheme_id, name, start_time, end_time, sort_order)
                                        VALUES (:s, :n, :st, :en, :o)"""),
                                {"s": sid, "n": name, "st": start, "en": end, "o": order})
    if not session.execute(text("SELECT EXISTS (SELECT 1 FROM order_templates)")).scalar():
        session.execute(text("INSERT INTO order_templates (name, schema) VALUES (:n, CAST(:s AS jsonb))"),
                        {"n": "פקודה כללית", "s": json.dumps(GENERAL_TEMPLATE, ensure_ascii=False)})
