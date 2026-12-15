"""Generate FAKE development data. Never run against production; never add real data here.

Usage:
    python -m app.seed            # seed an empty database
    python -m app.seed --reset    # wipe all business data first (dev only!)
    python -m app.seed --if-empty # used by the dev container on start

All fake users share the password DEV_PASSWORD below.
"""
import argparse
import itertools
import random
import sys
from datetime import date, datetime, time, timedelta

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.config import TZ
from app.db import SessionLocal
from app.validation import OPERATOR_COLORS
from app.security import hash_password
from app.shifts import shift_bounds

DEV_PASSWORD = "mabat123"
rng = random.Random(42)  # deterministic

TABLES = [
    "handover_items", "handovers", "orders", "order_templates", "incident_updates", "incidents",
    "work_approvals", "work_outages", "work_sites", "works", "shift_constraints", "shift_assignments",
    "shifts", "shift_types", "shift_schemes", "approval_rules", "outage_types", "approvers",
    "equipment", "equipment_types", "sites", "units", "users", "people", "audit_log",
]

FIRST = ["נועה", "איתי", "מאיה", "יונתן", "שירה", "עומר", "תמר", "אורי", "ליאור", "רוני", "הילה", "דניאל",
         "גיל", "יעל", "עידו", "מיכל", "אביב", "נטע", "אלון", "שני", "רועי", "עדי", "טל", "ענבר", "בן", "קרן"]
LAST = ["לוי", "כהן", "מזרחי", "פרץ", "ביטון", "אברהם", "פרידמן", "אזולאי", "דהן", "שפירא", "גבאי", "בן דוד",
        "חדד", "קליין", "רוזן", "סויסה", "אדלר", "וקנין", "שטרן", "גולן"]
LATIN = {"נועה": "noa", "איתי": "itay", "מאיה": "maya", "יונתן": "yonatan", "שירה": "shira", "עומר": "omer",
         "תמר": "tamar", "אורי": "uri", "ליאור": "lior", "רוני": "roni", "הילה": "hila", "דניאל": "daniel"}
OPERATOR_RANKS = ["טוראי", "רב\"ט", "סמל", "סמ\"ר"]
OTHER_RANKS = ["סגן", "סרן", "רס\"ן", "סא\"ל", "רס\"ל", "רס\"ר"]

# Clearly fake names (trees / letters) — no resemblance to real sites or units.
UNITS = ["יחידת דמה א'", "יחידת דמה ב'", "יחידת דמה ג'", "יחידת דמה ד'", "יחידת דמה ה'"]
SITES = ["אתר אלון", "אתר ברוש", "אתר גפן", "אתר דקל", "אתר הדס", "אתר ורד", "אתר זית", "אתר חרוב",
         "אתר תאנה", "אתר יסמין", "אתר כליל", "אתר לוטם", "אתר מורן", "אתר נרקיס", "אתר סחלב"]
EQUIPMENT_TYPES = ["ממסר דמה", "מגבר דמה", "אנטנה דמה", "נתב דמה", "ספק כוח דמה"]
OUTAGE_TYPES = ["השבתת חשמל", "השבתת תמסורת", "השבתת קו", "השבתת אנטנה", "השבתת מיזוג"]
SCHEMES = {
    "8-8-8": [("בוקר", time(8), time(16)), ("צהריים", time(16), time(0)), ("לילה", time(0), time(8))],
    "12-12": [("בוקר", time(8), time(20)), ("לילה", time(20), time(8))],
    "12-8-8": [("בוקר", time(9), time(17)), ("צהריים", time(13), time(21)), ("לילה", time(21), time(9))],
}
ACTIVE_SCHEME = "8-8-8"  # the seeded weeks use this one; all schemes are available


def fake_grid_ref() -> str:
    return f"{rng.randint(200000, 260000)}/{rng.randint(740000, 800000)}"  # fake, format TBD


def fake_phone() -> str:
    return f"05{rng.randint(0, 9)}-{rng.randint(1000000, 9999999)}"


def ins(session: Session, sql: str, **params) -> str:
    return session.execute(text(sql + " RETURNING id"), params).scalar_one()


def seed(session: Session) -> None:
    names = iter(rng.sample([f"{f} {l}" for f, l in itertools.product(FIRST, LAST)], 60))
    pn = itertools.count(7000001)

    # --- people + users ---------------------------------------------------
    operators = []
    for i in range(12):
        full = next(names)
        while full.split()[0] not in LATIN or any(o[1].split()[0] == full.split()[0] for o in operators):
            full = next(names)
        pid = ins(session, """INSERT INTO people (category, full_name, rank, phone, personal_number, service, color)
                              VALUES ('shift_operator', :n, :r, :p, :pn, :s, :c)""",
                  n=full, r=rng.choice(OPERATOR_RANKS), p=fake_phone(), pn=str(next(pn)),
                  s="regular" if i < 9 else "reserve", c=OPERATOR_COLORS[i % len(OPERATOR_COLORS)])
        operators.append((pid, full))

    others = []
    for _ in range(14):
        pid = ins(session, """INSERT INTO people (category, full_name, rank, phone, personal_number, service, red_phone)
                              VALUES ('other', :n, :r, :p, :pn, :s, :red)""",
                  n=next(names), r=rng.choice(OTHER_RANKS), p=fake_phone(), pn=str(next(pn)),
                  s=rng.choice(["regular", "reserve"]), red=f"{rng.randint(1000, 9999)}")
        others.append(pid)

    admin_pid = ins(session, """INSERT INTO people (category, full_name, rank, phone, personal_number, service)
                                VALUES ('other', 'מנהל מערכת', 'רס"ן', '050-0000000', '7000000', 'regular')""")
    pw = hash_password(DEV_PASSWORD)
    session.execute(text("""INSERT INTO users (person_id, username, password_hash, is_admin)
                            VALUES (:p, 'admin', :h, true)"""), {"p": admin_pid, "h": pw})
    for pid, full in operators:
        first, last = full.split(" ", 1)
        username = LATIN[first]
        session.execute(text("INSERT INTO users (person_id, username, password_hash) VALUES (:p, :u, :h)"),
                        {"p": pid, "u": username, "h": pw})

    # --- units, sites, equipment -----------------------------------------
    units = [ins(session, "INSERT INTO units (name) VALUES (:n)", n=n) for n in UNITS]
    sites = [ins(session, "INSERT INTO sites (name, unit_id, grid_ref) VALUES (:n, :u, :g)",
                 n=n, u=rng.choice(units), g=fake_grid_ref()) for n in SITES]
    eq_types = [ins(session, "INSERT INTO equipment_types (name) VALUES (:n)", n=n) for n in EQUIPMENT_TYPES]
    for i in range(25):
        session.execute(text("""INSERT INTO equipment (type_id, serial_number, grid_ref, status, unit_id)
                                VALUES (:t, :s, :g, :st, :u)"""),
                        {"t": rng.choice(eq_types), "s": f"D-{1000 + i}", "g": fake_grid_ref(),
                         "st": "down" if i % 8 == 0 else "up", "u": rng.choice(units)})

    # --- approvers + rules -----------------------------------------------
    approvers = [ins(session, "INSERT INTO approvers (unit_id, contact_id) VALUES (:u, :c)", u=u, c=c)
                 for u, c in zip(units, others)]
    outages = [ins(session, "INSERT INTO outage_types (name) VALUES (:n)", n=n) for n in OUTAGE_TYPES]
    for site in sites[:8]:
        session.execute(text("INSERT INTO approval_rules (trigger, site_id, approver_id) VALUES ('site', :s, :a)"),
                        {"s": site, "a": rng.choice(approvers)})
    session.execute(text("INSERT INTO approval_rules (trigger, approver_id) VALUES ('climbing', :a)"),
                    {"a": approvers[0]})
    for o in outages:
        session.execute(text("INSERT INTO approval_rules (trigger, outage_type_id, approver_id) VALUES ('outage_type', :o, :a)"),
                        {"o": o, "a": rng.choice(approvers[1:])})

    # --- shift schemes / types -------------------------------------------
    active_types = []
    for scheme, types in SCHEMES.items():
        sid = ins(session, "INSERT INTO shift_schemes (name) VALUES (:n)", n=scheme)
        for order, (name, start, end) in enumerate(types):
            tid = ins(session, """INSERT INTO shift_types (scheme_id, name, start_time, end_time, sort_order)
                                  VALUES (:s, :n, :st, :en, :o)""", s=sid, n=name, st=start, en=end, o=order)
            if scheme == ACTIVE_SCHEME:
                active_types.append((tid, start, end))

    # --- shifts: last week + this week + next week (Sunday-based) ---------
    today = datetime.now(TZ).date()
    week_start = today - timedelta(days=(today.weekday() + 1) % 7) - timedelta(days=7)
    rotation = itertools.cycle([p for p, _ in operators])
    for d in range(21):
        day: date = week_start + timedelta(days=d)
        for tid, start, end in active_types:
            # the night that starts before the scheme's first shift ends this day (see DayRules)
            first_start = active_types[0][1]
            starts_at, ends_at = shift_bounds(day + timedelta(days=1 if start < first_start else 0), start, end)
            shift_id = ins(session, "INSERT INTO shifts (shift_type_id, starts_at, ends_at) VALUES (:t, :s, :e)",
                           t=tid, s=starts_at, e=ends_at)
            for _ in range(2):
                session.execute(text("INSERT INTO shift_assignments (shift_id, person_id) VALUES (:s, :p)"),
                                {"s": shift_id, "p": next(rotation)})

    # --- a few constraints -----------------------------------------------
    for pid, _ in operators[:4]:
        day = today + timedelta(days=rng.randint(1, 10))
        session.execute(text("""INSERT INTO shift_constraints (person_id, starts_at, ends_at, reason)
                                VALUES (:p, :s, :e, :r)"""),
                        {"p": pid, "s": datetime.combine(day, time(8), TZ), "e": datetime.combine(day, time(20), TZ),
                         "r": rng.choice(["תור לרופא", "אירוע משפחתי", "מבחן"])})


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--reset", action="store_true", help="truncate all tables first (DEV ONLY)")
    parser.add_argument("--if-empty", action="store_true", help="seed only if the DB is empty; otherwise exit quietly")
    args = parser.parse_args()
    with SessionLocal() as session, session.begin():
        if args.reset:
            session.execute(text(f"TRUNCATE {', '.join(TABLES)} RESTART IDENTITY CASCADE"))
        elif session.execute(text("SELECT EXISTS (SELECT 1 FROM people)")).scalar():
            if args.if_empty:
                print("Database already has data; skipping seed.")
                return
            sys.exit("Database already has data. Use --reset to wipe it (dev only).")
        seed(session)
    print(f"Seeded fake data. Login: admin / {DEV_PASSWORD}  (operators: noa, itay, maya, ... same password)")


if __name__ == "__main__":
    main()
