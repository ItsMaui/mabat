"""Generate FAKE development data. Never run against production; never add real data here.

Usage:
    python -m app.seed            # seed an empty database
    python -m app.seed --reset    # wipe all business data first (dev only!)
    python -m app.seed --if-empty # used by the dev container on start
    python -m app.seed --reset --admin-only  # wipe everything, keep only the admin user

All fake users share the password DEV_PASSWORD below.
"""
import argparse
import itertools
import json
import random
import sys
from datetime import date, datetime, time, timedelta

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.config import TZ
from app.db import SessionLocal
from app.models import User
from app.orders import GENERAL_TEMPLATE
from app.validation import OPERATOR_COLORS
from app.security import hash_password
from app.shifts import shift_bounds

DEV_PASSWORD = "mabat123"
rng = random.Random(42)  # deterministic

TABLES = [
    "log_entries", "handover_items", "handovers", "orders", "order_templates", "incident_updates", "incidents",
    "work_approvals", "work_outages", "work_sites", "works", "shift_constraints", "shift_assignments",
    "shifts", "shift_types", "shift_schemes", "approval_rules", "outage_types", "approvers",
    "luxury_items", "supernova_packages", "platforms", "contacts",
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
PLATFORMS = ["פלטפורמת דמה א'", "פלטפורמת דמה ב'", "פלטפורמת דמה ג'"]
HISTORY_WEEKS = 8   # past weeks of shifts
HISTORY_DAYS = 90   # past days of incidents, works and equipment status changes (reports)
LOCATIONS = ["מוצב דמה 1", "מוצב דמה 2", "מוצב דמה 3", "בסיס דמה צפון", "בסיס דמה מערב", "חפ\"ק דמה"]
POSITIONS = ["קצין תקשוב", "מפקד אתר", "קצין אג\"ם", "נגד תקשוב", "ראש מדור", "קצין מבצעים", "רכז אחזקה"]
# Phone book lines that are not people (spec 4.17): (name, unit index or None, has phone, has red phone, notes)
CONTACTS = [
    ("מוקד תקשוב דמה", None, True, True, "פעיל 24/7"),
    ("חמ\"ל דמה א'", 0, True, True, None),
    ("חמ\"ל דמה ב'", 1, True, True, None),
    ("תורן אחזקה דמה", 2, True, False, "בשעות הלילה דרך המוקד"),
    ("מוקד חשמל דמה", None, True, False, None),
    ("מוקד תמסורת דמה", 3, False, True, None),
    ("קו פנימי חמ\"ל", None, False, True, None),
]
OUTAGE_TYPES = ["השבתת חשמל", "השבתת תמסורת", "השבתת קו", "השבתת אנטנה", "השבתת מיזוג"]
SCHEMES = {
    "8-8-8": [("בוקר", time(8), time(16)), ("צהריים", time(16), time(0)), ("לילה", time(0), time(8))],
    "12-12": [("בוקר", time(8), time(20)), ("לילה", time(20), time(8))],
    "12-8-8": [("בוקר", time(9), time(17)), ("צהריים", time(13), time(21)), ("לילה", time(21), time(9))],
}
ACTIVE_SCHEME = "8-8-8"  # the seeded weeks use this one; all schemes are available


def fake_grid_ref() -> str:
    # fake points in ITM (רשת ישראל החדשה), somewhere in the north
    return f"{rng.randint(205000, 255000)}/{rng.randint(745000, 790000)}"


def fake_phone() -> str:
    return f"05{rng.randint(0, 9)}-{rng.randint(1000000, 9999999)}"


def ins(session: Session, sql: str, **params) -> str:
    return session.execute(text(sql + " RETURNING id"), params).scalar_one()


def seed_phonebook(session: Session, units: list, operators: list, others: list) -> None:
    """Units and positions of people, and the general lines (own generator: the rest of the seed stays the same)."""
    r = random.Random(17)
    for i, pid in enumerate(operators):
        session.execute(text("UPDATE people SET unit_id = :u, position = :p WHERE id = :id"),
                        {"u": units[0], "p": "אחראי משמרת" if i < 2 else "סמב\"צ", "id": pid})
    for pid in others:
        session.execute(text("UPDATE people SET unit_id = :u, position = :p WHERE id = :id"),
                        {"u": r.choice(units), "p": r.choice(POSITIONS), "id": pid})
    for name, unit, phone, red, notes in CONTACTS:
        session.execute(text("""INSERT INTO contacts (name, unit_id, phone, red_phone, notes)
                                VALUES (:n, :u, :p, :r, :notes)"""),
                        {"n": name, "u": units[unit] if unit is not None else None,
                         "p": f"0{r.randint(2, 9)}-{r.randint(1000000, 9999999)}" if phone else None,
                         "r": f"{r.randint(1000, 9999)}" if red else None, "notes": notes})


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
    session.execute(text("""INSERT INTO users (person_id, username, password_hash, role)
                            VALUES (:p, 'admin', :h, 'admin')"""), {"p": admin_pid, "h": pw})
    # roles (spec 4.9): two shift leads approve, the other operators edit; one commander only views
    for pid, full in operators:
        first, last = full.split(" ", 1)
        username = LATIN[first]
        role = "approver" if username in ("noa", "itay") else "editor"
        session.execute(text("INSERT INTO users (person_id, username, password_hash, role) VALUES (:p, :u, :h, :r)"),
                        {"p": pid, "u": username, "h": pw, "r": role})
    session.execute(text("""INSERT INTO users (person_id, username, password_hash, role)
                            VALUES (:p, 'viewer', :h, 'viewer')"""), {"p": others[0], "h": pw})

    # --- units, sites, equipment -----------------------------------------
    units = [ins(session, "INSERT INTO units (name) VALUES (:n)", n=n) for n in UNITS]
    sites = [ins(session, "INSERT INTO sites (name, unit_id, grid_ref) VALUES (:n, :u, :g)",
                 n=n, u=rng.choice(units), g=fake_grid_ref()) for n in SITES]
    seed_phonebook(session, units, [pid for pid, _ in operators], [*others, admin_pid])
    eq_types = [ins(session, "INSERT INTO equipment_types (name) VALUES (:n)", n=n) for n in EQUIPMENT_TYPES]
    for i in range(25):
        session.execute(text("""INSERT INTO equipment (type_id, serial_number, grid_ref, status, unit_id)
                                VALUES (:t, :s, :g, :st, :u)"""),
                        {"t": rng.choice(eq_types), "s": f"D-{1000 + i}", "g": fake_grid_ref(),
                         "st": "down" if i % 8 == 0 else "up", "u": rng.choice(units)})

    # --- supernova packages (phase 2): one חזל"ש already passed, one within the week (alerts) ----
    platforms = [ins(session, "INSERT INTO platforms (name) VALUES (:n)", n=n) for n in PLATFORMS]
    for i in range(12):
        unit = rng.choice(units)
        session.execute(text("""INSERT INTO supernova_packages (package_code, serial_number, platform_id, kit_number,
                                    unit_id, sub_unit, origin_unit_id, chazlash_at, is_permanent, is_on, grid_ref)
                                VALUES (:c, :s, :p, :k, :u, :su, :o, :ch, :perm, :on, :g)"""),
                        {"c": f"SN-{100 + i}", "s": f"X{rng.randint(100000, 999999)}", "p": rng.choice(platforms),
                         "k": f"{rng.randint(1, 40)}" if i % 3 else None, "u": unit,
                         "su": f"פלוגה {rng.choice('אבגד')}'" if i % 2 else None,
                         "o": rng.choice(units) if i % 4 == 0 else unit,
                         "ch": (datetime.now(TZ) + timedelta(days={0: -2, 3: 3}.get(i) or rng.randint(10, 30),
                                                             hours=rng.randint(0, 23))).replace(
                             minute=0, second=0, microsecond=0) if i % 3 == 0 else None,
                         "perm": i % 2 == 0, "on": i % 5 != 0, "g": fake_grid_ref() if i % 6 else None})

    # --- luxury items (phase 2): some linked to a supernova package (its antenna) -----------
    packages = list(session.scalars(text("SELECT id FROM supernova_packages ORDER BY package_code")))
    for i in range(18):
        session.execute(text("""INSERT INTO luxury_items (platform_id, location, unit_id, sub_unit, supernova_package_id)
                                VALUES (:p, :l, :u, :su, :sn)"""),
                        {"p": platforms[i % 3 if i < 9 else rng.randrange(3)], "l": rng.choice(LOCATIONS) if i % 5 else None,
                         "u": rng.choice(units), "su": f"פלוגה {rng.choice('אבגד')}'" if i % 3 == 1 else None,
                         "sn": packages[i // 3] if i % 3 == 0 else None})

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
    # history for the reports: 8 weeks back, this week, next week (Sunday-based)
    week_start = today - timedelta(days=(today.weekday() + 1) % 7) - timedelta(days=7 * HISTORY_WEEKS)
    rotation = itertools.cycle([p for p, _ in operators])
    for d in range(7 * (HISTORY_WEEKS + 2)):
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


    # --- works ------------------------------------------------------------
    executors = [pid for pid, _ in operators[:3]] + others[5:8]
    WORKS = [  # (purpose, day offset, days, from, to, [(site idx, climb m)], [(outage idx, day, from, to)], status)
        ("החלפת אנטנה בתורן", 0, 2, time(9), time(15), [(0, 18.0)], [(3, 0, time(10), time(13))], "pending_approval"),
        ("תחזוקת ספק כוח", 0, 1, time(8), time(14), [(9, None)], [(0, 0, time(9), time(11))], "in_progress"),
        ("שדרוג נתב ראשי", 3, 1, time(10), time(16), [(2, None), (10, None)], [], "draft"),
        ("בדיקת קו תמסורת", -2, 1, time(8), time(12), [(4, None)], [(1, 0, time(8), time(10))], "done"),
        ("פריסת סיב חדש", 6, 3, time(7), time(17), [(1, 12.5), (11, None)], [(2, 1, time(8), time(16))],
         "pending_approval"),
        ("החלפת מזגן בחדר ציוד", 1, 1, time(22), time(2), [(12, None)], [(4, 0, time(22), time(23))], "approved"),
    ]
    for i, (purpose, off, days, t_from, t_to, w_sites, w_outages, w_status) in enumerate(WORKS):
        d_from = today + timedelta(days=off)
        wid = ins(session, """INSERT INTO works (purpose, date_from, date_to, time_from, time_to, executor_id, status)
                              VALUES (:p, :df, :dt, :tf, :tt, :e, :st)""",
                  p=purpose, df=d_from, dt=d_from + timedelta(days=days - 1), tf=t_from, tt=t_to,
                  e=executors[i % len(executors)], st=w_status)
        for idx, climb in w_sites:
            session.execute(text("""INSERT INTO work_sites (work_id, site_id, has_climbing, climb_height_m)
                                    VALUES (:w, :s, :c, :h)"""),
                            {"w": wid, "s": sites[idx], "c": climb is not None, "h": climb})
        for idx, d, o_from, o_to in w_outages:
            start = datetime.combine(d_from + timedelta(days=d), o_from, TZ)
            session.execute(text("""INSERT INTO work_outages (work_id, outage_type_id, starts_at, ends_at)
                                    VALUES (:w, :o, :s, :e)"""),
                            {"w": wid, "o": outages[idx], "s": start,
                             "e": datetime.combine(start.date(), o_to, TZ)})
        session.execute(text("""INSERT INTO work_approvals (work_id, approver_id)
                                SELECT work_id, approver_id FROM work_required_approvers WHERE work_id = :w"""),
                        {"w": wid})
        if w_status in ("approved", "in_progress", "done"):
            session.execute(text("UPDATE work_approvals SET status = 'approved', updated_at = now() WHERE work_id = :w"),
                            {"w": wid})
        elif w_status == "pending_approval":
            # first approver answered: approved on one work, rejected (with a note) on the other
            verdict, note = ("approved", None) if i == 0 else ("rejected", "חופף לתרגיל, לתאם מועד אחר")
            session.execute(text("""UPDATE work_approvals SET status = :v, note = :n, updated_at = now()
                                    WHERE work_id = :w AND approver_id = (
                                        SELECT min(approver_id::text)::uuid FROM work_approvals WHERE work_id = :w)"""),
                            {"w": wid, "v": verdict, "n": note})

    # a work running right now, so the dashboard has an active and an upcoming outage at any hour
    hour = datetime.now(TZ).replace(minute=0, second=0, microsecond=0)
    wid = ins(session, """INSERT INTO works (purpose, date_from, date_to, time_from, time_to, executor_id, status)
                          VALUES (:p, :df, :dt, '00:00', '23:59', :e, 'in_progress')""",
              p="עבודות חשמל במתחם", df=today, dt=today + timedelta(days=1), e=executors[1])
    session.execute(text("INSERT INTO work_sites (work_id, site_id) VALUES (:w, :s)"), {"w": wid, "s": sites[6]})
    for idx, h_from, h_to in [(0, -1, 2), (1, 5, 7)]:
        session.execute(text("""INSERT INTO work_outages (work_id, outage_type_id, starts_at, ends_at)
                                VALUES (:w, :o, :s, :e)"""),
                        {"w": wid, "o": outages[idx], "s": hour + timedelta(hours=h_from),
                         "e": hour + timedelta(hours=h_to)})
    session.execute(text("""INSERT INTO work_approvals (work_id, approver_id, status, updated_at)
                            SELECT work_id, approver_id, 'approved', now() FROM work_required_approvers
                            WHERE work_id = :w"""), {"w": wid})

    # --- incidents ----------------------------------------------------------
    equipment = session.scalars(text("SELECT id FROM equipment ORDER BY serial_number")).all()
    users = session.scalars(text("SELECT id FROM users ORDER BY username")).all()
    now = datetime.now(TZ)
    INCIDENTS = [  # (site idx, equipment idx, description, hours ago, status, [(hours ago, text)])
        (3, None, "אין קליטה בממסר, האתר לא עונה לפינג", 3, "open", []),
        (None, 0, "הכלי מדווח תקלת הספק, נורית אדומה", 20, "in_progress",
         [(18, "בוצע אתחול, התקלה חזרה"), (6, "הוזמן טכנאי לבדיקה במקום")]),
        (7, 8, "ניתוק סיב בין האתר לצומת, נפילת קווים", 30, "waiting_external",
         [(28, "פנינו לספק התשתית, מספר קריאה 4471"), (10, "הספק עדכן: צוות יגיע מחר בבוקר")]),
        (5, None, "רעש בקו הרדיו בשעות הלילה", 52, "closed", [(50, "הוחלף מחבר אנטנה, הקו תקין")]),
        (None, 16, "מאוורר הקירור לא מסתובב", 1, "open", []),
    ]
    for site_i, eq_i, desc, ago, st, notes in INCIDENTS:
        opened = now - timedelta(hours=ago)
        iid = ins(session, """INSERT INTO incidents (site_id, equipment_id, description, status, opened_at, closed_at,
                                                    opened_by)
                              VALUES (:s, :e, :d, :st, :o, :c, :u)""",
                  s=sites[site_i] if site_i is not None else None,
                  e=equipment[eq_i] if eq_i is not None else None, d=desc, st=st, o=opened,
                  c=now - timedelta(hours=ago - 4) if st == "closed" else None, u=rng.choice(users))
        for n_ago, body in notes:
            session.execute(text("""INSERT INTO incident_updates (incident_id, body, created_by, created_at)
                                    VALUES (:i, :b, :u, :t)"""),
                            {"i": iid, "b": body, "u": rng.choice(users), "t": now - timedelta(hours=n_ago)})

    seed_history(session, sites, equipment, outages, executors, users)
    seed_log(session, sites, equipment, users)


HISTORY_INCIDENTS = ["אין קליטה בממסר", "נפילת קו תמסורת", "תקלת הספק בכלי", "רעש בקו הרדיו", "ניתוק סיב",
                     "התחממות בחדר הציוד", "נורית תקלה בנתב", "קליטה חלשה באתר", "הפסקת חשמל באתר"]


def seed_history(session: Session, sites, equipment, outages, executors, users) -> None:
    """Fake past activity for the reports: closed incidents, finished works with outages, equipment that went
    down and came back (status changes written into the audit log at past times)."""
    now = datetime.now(TZ)
    hot = sites[:4]  # a few sites with more trouble, so the ranking says something

    for _ in range(70):
        opened = now - timedelta(days=rng.uniform(1, HISTORY_DAYS))
        hours = min(rng.lognormvariate(2.3, 1.0), 200)  # median ~10 h, a long tail
        closed = opened + timedelta(hours=hours)
        if closed > now - timedelta(hours=1):
            closed = now - timedelta(hours=1)
        on_site = rng.random() < 0.8
        session.execute(text("""INSERT INTO incidents (site_id, equipment_id, description, status, opened_at,
                                                       closed_at, opened_by)
                                VALUES (:s, :e, :d, 'closed', :o, :c, :u)"""),
                        {"s": (rng.choice(hot) if rng.random() < 0.5 else rng.choice(sites)) if on_site else None,
                         "e": None if on_site and rng.random() < 0.6 else rng.choice(equipment),
                         "d": rng.choice(HISTORY_INCIDENTS), "o": opened, "c": closed, "u": rng.choice(users)})

    today = now.date()
    for i in range(28):
        d_from = today - timedelta(days=rng.randint(2, HISTORY_DAYS))
        days = rng.choice([1, 1, 1, 2])
        status = "cancelled" if i % 9 == 4 else "done"
        wid = ins(session, """INSERT INTO works (purpose, date_from, date_to, time_from, time_to, executor_id, status)
                              VALUES (:p, :df, :dt, '08:00', '16:00', :e, :st)""",
                  p=rng.choice(["תחזוקה שוטפת", "החלפת רכיב", "בדיקת קו", "שדרוג תוכנה", "החלפת מצברים"]),
                  df=d_from, dt=d_from + timedelta(days=days - 1), e=rng.choice(executors), st=status)
        session.execute(text("INSERT INTO work_sites (work_id, site_id) VALUES (:w, :s)"),
                        {"w": wid, "s": rng.choice(sites)})
        for _ in range(rng.choice([1, 1, 2])):
            start = datetime.combine(d_from, time(rng.randint(8, 12)), TZ)
            session.execute(text("""INSERT INTO work_outages (work_id, outage_type_id, starts_at, ends_at)
                                    VALUES (:w, :o, :s, :e)"""),
                            {"w": wid, "o": rng.choice(outages), "s": start,
                             "e": start + timedelta(hours=rng.choice([1, 2, 2, 3, 4]))})
        session.execute(text("""INSERT INTO work_approvals (work_id, approver_id, status, updated_at)
                                SELECT work_id, approver_id, 'approved', now() FROM work_required_approvers
                                WHERE work_id = :w"""), {"w": wid})

    # equipment: created before the history window, then down / up periods; the ones down now went down last
    session.execute(text("""UPDATE audit_log SET created_at = :t, changes = jsonb_set(changes, '{status}', '"up"')
                            WHERE entity_type = 'equipment' AND action = 'insert'"""),
                    {"t": now - timedelta(days=HISTORY_DAYS + 30)})
    for eid, st in session.execute(text("SELECT id::text, status::text FROM equipment ORDER BY serial_number")).all():
        events, t = [], now - timedelta(days=HISTORY_DAYS)
        for _ in range(rng.choice([0, 1, 1, 2, 3])):
            t += timedelta(days=rng.uniform(3, 25))
            back = t + timedelta(hours=rng.uniform(1, 60))
            if back > now - timedelta(days=4):
                break
            events += [(t, "up", "down"), (back, "down", "up")]
            t = back
        if st == "down":
            events.append((now - timedelta(hours=rng.uniform(2, 80)), "up", "down"))
        for at, old, new in events:
            session.execute(text("""INSERT INTO audit_log (entity_type, entity_id, action, changes, created_at)
                                    VALUES ('equipment', :e, 'update', CAST(:c AS jsonb), :t)"""),
                            {"e": eid, "t": at, "c": json.dumps({"status": {"old": old, "new": new}})})


LOG_ENTRIES = [  # (kind, text, important, link: None / "site" / "equipment")
    ("call", "שיחה עם קצין התקשוב החטיבתי: ביקש עדכון על מצב הקשר באתר", False, "site"),
    ("report", "דיווח מהשטח: הכלי חזר לשדר אחרי איפוס", False, "equipment"),
    ("event", "הפסקת חשמל קצרה במתחם, הגנרטור נכנס לפעולה", True, "site"),
    ("instruction", "הנחיית רמ\"ח: לא לבצע עבודות טיפוס עד להודעה חדשה בגלל רוחות", True, None),
    ("note", "בדיקת קשר שגרתית עם כל האתרים, ללא חריגים", False, None),
    ("call", "גורם מאשר עדכן שהאישור לעבודה יגיע מחר בבוקר", False, None),
    ("event", "התראת עומס בנתב, נבדק ונמצא תקין", False, "equipment"),
    ("report", "צוות טכני יצא לאתר לבדיקת האנטנה", False, "site"),
    ("instruction", "להעביר דיווח מצב כלים לקצין המבצעים עד 07:00", True, None),
    ("note", "הוחלף מצבר בעמדת הגיבוי", False, None),
]


def seed_log(session: Session, sites, equipment, users) -> None:
    """Operations log entries for the last three days (several per shift)."""
    now = datetime.now(TZ)
    t = now - timedelta(days=3)
    while True:
        t += timedelta(hours=rng.uniform(1.5, 5))
        if t > now - timedelta(minutes=20):
            break
        kind, body, important, link = rng.choice(LOG_ENTRIES)
        session.execute(text("""
            INSERT INTO log_entries (occurred_at, kind, body, is_important, site_id, equipment_id, shift_id,
                                     created_by, created_at, updated_at)
            VALUES (:t, :k, :b, :imp, :s, :e,
                    (SELECT id FROM shifts WHERE starts_at <= :t AND ends_at > :t ORDER BY starts_at DESC LIMIT 1),
                    :u, :t, :t)"""),
            {"t": t, "k": kind, "b": body, "imp": important, "u": rng.choice(users),
             "s": rng.choice(sites) if link == "site" else None,
             "e": rng.choice(equipment) if link == "equipment" else None})


def seed_handovers(session: Session) -> None:
    """Finished handovers for the shifts that ended in the last day (the newest completed, one skipped),
    so the handover history is not empty. The scheduler takes over from now on."""
    from app.handovers import generate, skip
    from app.models import Shift

    now = datetime.now(TZ)
    users = session.scalars(select(User).order_by(User.username)).all()
    ended = session.scalars(select(Shift).where(Shift.ends_at <= now, Shift.ends_at > now - timedelta(hours=24))
                            .order_by(Shift.ends_at.desc())).all()
    notes = ["הספק עדכן שצוות יגיע בבוקר לאתר חרוב", "לבדוק שוב את המאוורר בממסר D-1016", None]
    for n, shift in enumerate(ended):
        h = generate(session, shift, shift.ends_at - timedelta(minutes=5))
        if h is None:
            continue
        h.outgoing_notes = notes[n % len(notes)]
        if n == 2:
            skip(session, h)
            continue
        signer = rng.choice(users)
        signed = min(now, shift.ends_at + timedelta(minutes=12))
        for item in h.items:
            item.acknowledged, item.acknowledged_by, item.acknowledged_at = True, signer.id, signed
        h.status, h.completed_by, h.completed_at = "completed", signer.id, signed
    session.flush()


def seed_orders(session: Session) -> None:
    """The general template (also created by migration 0005) and two example orders. Fake content only."""
    tid = session.scalar(text("SELECT id FROM order_templates ORDER BY name LIMIT 1"))
    if tid is None:
        tid = ins(session, "INSERT INTO order_templates (name, schema) VALUES (:n, CAST(:s AS jsonb))",
                  n="פקודה כללית", s=json.dumps(GENERAL_TEMPLATE, ensure_ascii=False))
    admin = session.scalar(text("SELECT id FROM users WHERE username = 'admin'"))
    today = datetime.now(TZ).date()
    ORDERS = [
        ("פקודת היערכות לתרגיל תקשוב", 1, {
            "classification": "שמור", "reference": "תק-0001", "issuer": "חמ\"ל תקשוב, דמה",
            "situation": "בשבוע הבא יתקיים תרגיל תקשוב פיקודי (נתוני דמה).",
            "mission": "להבטיח רציפות תקשוב בכל אתרי הדמה לאורך התרגיל.",
            "execution": "1. בדיקת גיבויי חשמל באתרי הדמה עד יום ה'.\n2. תגבור משמרת לילה בסמב\"צ נוסף.\n"
                         "3. דיווח שעתי לחמ\"ל על מצב הקווים.",
            "logistics": "ציוד גיבוי יינופק ממחסן הדמה.",
            "command": "מפקד התרגיל: קצין תקשוב דמה. קשר: רשת חמ\"ל ראשית.",
            "distribution": "יחידת דמה א'\nיחידת דמה ב'\nחמ\"ל תקשוב",
            "signer": "ישראל ישראלי", "signer_role": "ראש חמ\"ל (דמה)"}),
        ("נוהל עבודות לילה באתרים", 4, {
            "classification": "בלמ\"ס", "issuer": "חמ\"ל תקשוב, דמה",
            "mission": "להסדיר תיאום מראש של עבודות לילה באתרי הדמה.",
            "execution": "כל עבודת לילה תוזן במערכת עד 12:00 באותו יום ותאושר על ידי הגורמים המאשרים.",
            "signer": "ישראל ישראלי", "signer_role": "ראש חמ\"ל (דמה)"}),
    ]
    for title, ago, content in ORDERS:
        content = {"date": (today - timedelta(days=ago)).isoformat(), **content}
        session.execute(text("""INSERT INTO orders (template_id, title, content, created_by, created_at, updated_at)
                                VALUES (:t, :ti, CAST(:c AS jsonb), :u, :at, :at)"""),
                        {"t": tid, "ti": title, "c": json.dumps(content, ensure_ascii=False), "u": admin,
                         "at": datetime.now(TZ) - timedelta(days=ago)})


def seed_admin_only(session: Session) -> None:
    """An empty system: only the admin user (and its person), plus the definitions the system needs to work:
    the three shift schemes (spec 4.4) and the general order template. No units, sites, people or history."""
    admin_pid = ins(session, """INSERT INTO people (category, full_name, rank, phone, personal_number, service)
                                VALUES ('other', 'מנהל מערכת', 'רס"ן', '050-0000000', '7000000', 'regular')""")
    session.execute(text("""INSERT INTO users (person_id, username, password_hash, role)
                            VALUES (:p, 'admin', :h, 'admin')"""), {"p": admin_pid, "h": hash_password(DEV_PASSWORD)})
    for scheme, types in SCHEMES.items():
        sid = ins(session, "INSERT INTO shift_schemes (name) VALUES (:n)", n=scheme)
        for order, (name, start, end) in enumerate(types):
            session.execute(text("""INSERT INTO shift_types (scheme_id, name, start_time, end_time, sort_order)
                                    VALUES (:s, :n, :st, :en, :o)"""),
                            {"s": sid, "n": name, "st": start, "en": end, "o": order})
    session.execute(text("INSERT INTO order_templates (name, schema) VALUES (:n, CAST(:s AS jsonb))"),
                    {"n": "פקודה כללית", "s": json.dumps(GENERAL_TEMPLATE, ensure_ascii=False)})


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--reset", action="store_true", help="truncate all tables first (DEV ONLY)")
    parser.add_argument("--admin-only", action="store_true",
                        help="only the admin user (+ shift schemes and the general order template), no demo data")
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
        if args.admin_only:
            seed_admin_only(session)
            print(f"Empty system. Login: admin / {DEV_PASSWORD}")
            return
        seed(session)
        seed_handovers(session)
        seed_orders(session)
    print(f"Seeded fake data. Login: admin / {DEV_PASSWORD}  (operators: noa, itay = approvers; maya, ... = editors; viewer = read only; same password)")


if __name__ == "__main__":
    main()
