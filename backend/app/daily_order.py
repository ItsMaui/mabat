"""Daily order (פקודת יום, spec 4.8): the day's picture of the system as a PowerPoint deck, RTL Hebrew.

Slides, in a fixed design: a title slide (logos of the chosen order template, the day, headline figures), then one
section per subject, each continued on more slides when long: the day's shifts, works, outages, open
incidents and equipment that is down. Every slide carries the classification (top and bottom) when one is
chosen. Hebrew text of the document lives in `T` (server-generated documents; the UI's strings are in he.ts).

python-pptx has no RTL switch: paragraphs get `rtl="1"` + right alignment, runs get a Hebrew language and a
complex-script font, tables get `rtl="1"` so their first column is the rightmost.
"""
import io
import math
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from pathlib import Path

from lxml import etree
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.oxml.ns import qn
from pptx.util import Emu, Inches, Pt
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.config import TZ
from app.files import files_dir
from app.models import Equipment, Incident, LogEntry, OrderTemplate, Shift, Work, WorkOutage
from app.shifts import DayRules

FONT = "Arial"  # on every office machine, Hebrew included; nothing to bundle
W, H = Inches(13.333), Inches(7.5)  # 16:9

NIGHT, NIGHT_2, NIGHT_LINE = RGBColor(0x1C, 0x23, 0x50), RGBColor(0x23, 0x2B, 0x5E), RGBColor(0x32, 0x3B, 0x75)
SKY_INK, SKY_MUTED = RGBColor(0xEE, 0xF0, 0xFB), RGBColor(0xA9, 0xB0, 0xD8)
SUN, SUN_INK = RGBColor(0xEF, 0x9F, 0x2B), RGBColor(0xF6, 0xC5, 0x74)
INK, INK_2, MUTED = RGBColor(0x15, 0x1A, 0x33), RGBColor(0x3A, 0x41, 0x60), RGBColor(0x6A, 0x71, 0x92)
LINE, ROW_ALT, WHITE = RGBColor(0xE1, 0xE5, 0xEF), RGBColor(0xF4, 0xF6, 0xFB), RGBColor(0xFF, 0xFF, 0xFF)
WARN = RGBColor(0xA8, 0x5A, 0x00)

WEEKDAYS = ["שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת", "ראשון"]  # date.weekday() order

T = {
    "title": "פקודת יום",
    "org": "חמ\"ל תקשוב · מתקא\"פ צפון",
    "system": "מבט · בקרה, ניהול, ארגון",
    "generated": "הופק ב-{at} ע\"י {by}",
    "continued": "(המשך)",
    "page": "{n} / {total}",  # LTR
    "shifts": "משמרות",
    "works": "עבודות ופעילויות",
    "outages": "השבתות",
    "incidents": "תקלות פתוחות",
    "equipment": "כלים למטה",
    "log": "יומן מבצעי: רישומים חשובים",
    "none_shifts": "אין משמרות ליום זה",
    "none_works": "אין עבודות ליום זה",
    "none_outages": "אין השבתות ליום זה",
    "none_incidents": "אין תקלות פתוחות",
    "none_equipment": "כל הכלים למעלה",
    "none_log": "אין רישומים חשובים ביומן ליום זה",
    "kpi_operators": "סמב\"צים במשמרות",
    "kpi_works": "עבודות",
    "kpi_outages": "השבתות",
    "kpi_incidents": "תקלות פתוחות",
    "kpi_equipment": "כלים למטה",
    "col_shift": "משמרת", "col_hours": "שעות", "col_operators": "סמב\"צים",
    "col_work": "עבודה", "col_sites": "אתרים", "col_executor": "מבצע", "col_status": "סטטוס",
    "col_approvals": "אישורים", "col_type": "סוג השבתה", "col_from": "מ-", "col_to": "עד",
    "col_where": "אתר / כלי", "col_description": "תיאור", "col_opened": "נפתחה", "col_age": "פתוחה",
    "col_equipment": "כלי", "col_unit": "יחידה", "col_grid": "נ.צ", "col_since": "למטה מאז",
    "col_time": "שעה", "col_entry": "רישום", "col_author": "רשם",
    "unassigned": "לא שובץ",
    "climbing": "טיפוס {h} מ׳",
    "approvals": "{ok}/{n} אישרו",
    "rejected": ", {n} דחו",
    "no_approvers": "אין גורמים",
    "age_hours": "{h} ש׳",
    "age_days": "{d} ימים",
    "work_status": {"draft": "טיוטה", "pending_approval": "ממתינה לאישור", "approved": "מאושרת",
                    "in_progress": "בביצוע", "done": "הושלמה", "cancelled": "בוטלה"},
    "incident_status": {"open": "פתוחה", "in_progress": "בטיפול", "waiting_external": "ממתינה לגורם חיצוני",
                        "closed": "סגורה"},
}

LIVE_WORKS = ("draft", "pending_approval", "approved", "in_progress")


# ---------------------------------------------------------------- data

@dataclass
class Section:
    key: str                          # T key of the title (and none_<key>)
    columns: list[tuple[str, float]]  # header, width in inches (right to left)
    rows: list[list[str]]


@dataclass
class DayData:
    day: date
    shifts: Section
    works: Section
    outages: Section
    incidents: Section
    equipment: Section
    log: Section
    operators: int
    logos: dict[str, Path | None]


def _ltr(v: str) -> str:
    """Numbers, times and ranges read left to right inside the RTL text (LRE … PDF)."""
    return f"\u202a{v}\u202c"


def _d(v: date | datetime) -> str:
    return v.strftime("%d/%m/%Y")


def _t(v: datetime | time) -> str:
    return v.strftime("%H:%M")


def _local(v: datetime) -> datetime:
    return v.astimezone(TZ)


def _span(a: datetime, b: datetime, day: date) -> tuple[str, str]:
    """From / to, with the date only when it is not `day`."""
    a, b = _local(a), _local(b)
    fmt = lambda v: _ltr(_t(v) if v.date() == day else f"{_d(v)} {_t(v)}")  # noqa: E731
    return fmt(a), fmt(b)


def _logo_path(url: str | None) -> Path | None:
    if not url or not url.startswith("/api/files/logos/"):
        return None
    p = files_dir("logos") / url.rsplit("/", 1)[1]
    return p if p.is_file() else None


def collect(session: Session, day: date, now: datetime | None = None,
            template: OrderTemplate | None = None) -> DayData:
    now = now or datetime.now(TZ)
    lo = datetime.combine(day, time(0), TZ)
    hi = lo + timedelta(days=1)

    rules = DayRules(session)
    shifts = [s for s in session.scalars(select(Shift).where(Shift.starts_at >= lo - timedelta(days=1),
                                                            Shift.starts_at < hi + timedelta(days=1))
                                         .order_by(Shift.starts_at)).unique() if rules.day(s) == day]
    operators = {a.person_id for s in shifts for a in s.assignments}
    shift_rows = [[s.shift_type.name, _ltr(f"{_t(_local(s.starts_at))}–{_t(_local(s.ends_at))}"),
                   ", ".join(sorted(a.person.full_name for a in s.assignments)) or T["unassigned"]]
                  for s in shifts]

    works = session.scalars(select(Work).where(Work.status.in_(LIVE_WORKS), Work.date_from <= day,
                                               Work.date_to >= day)
                            .order_by(Work.time_from, Work.created_at)).unique().all()
    work_rows = []
    for w in works:
        sites = ", ".join(sorted(
            s.site.name + (f" ({T['climbing'].format(h=f'{float(s.climb_height_m):g}')})" if s.has_climbing else "")
            for s in w.sites))
        ok = sum(a.status == "approved" for a in w.approvals)
        bad = sum(a.status == "rejected" for a in w.approvals)
        appr = (T["approvals"].format(ok=ok, n=len(w.approvals)) + (T["rejected"].format(n=bad) if bad else "")
                if w.approvals else T["no_approvers"])
        work_rows.append([w.purpose, sites, _ltr(f"{_t(w.time_from)}–{_t(w.time_to)}"), w.executor.full_name,
                          T["work_status"][w.status], appr])

    outage_rows = []
    for o, w in session.execute(select(WorkOutage, Work).join(Work, Work.id == WorkOutage.work_id)
                                .where(Work.status.in_(LIVE_WORKS), WorkOutage.starts_at < hi,
                                       WorkOutage.ends_at > lo)
                                .order_by(WorkOutage.starts_at)).unique():
        a, b = _span(o.starts_at, o.ends_at, day)
        outage_rows.append([o.outage_type.name, w.purpose, ", ".join(sorted(s.site.name for s in w.sites)), a, b])

    incident_rows = []
    for i in session.scalars(select(Incident).where(Incident.status != "closed")
                             .order_by(Incident.opened_at)).unique():
        where = " · ".join(x for x in (i.site.name if i.site else None,
                                       f"{i.equipment.type.name} {i.equipment.serial_number}" if i.equipment else None)
                           if x)
        hours = max(0, int((now - i.opened_at).total_seconds() // 3600))
        age = T["age_hours"].format(h=hours) if hours < 48 else T["age_days"].format(d=hours // 24)
        incident_rows.append([where, i.description, _ltr(f"{_d(_local(i.opened_at))} {_t(_local(i.opened_at))}"), age,
                              T["incident_status"][i.status]])

    down_since = (select(func.max(text("a.created_at"))).select_from(text("audit_log a"))
                  .where(text("a.entity_type = 'equipment' AND a.entity_id = equipment.id::text "
                              "AND (a.action = 'insert' OR a.changes ? 'status')"))
                  .scalar_subquery())
    equipment_rows = [[f"{e.type.name} {e.serial_number}", e.unit.name, _ltr(e.grid_ref),
                       _ltr(f"{_d(_local(since))} {_t(_local(since))}") if since else "—"]
                      for e, since in session.execute(select(Equipment, down_since)
                                                      .where(Equipment.status == "down", Equipment.is_active)
                                                      .order_by(down_since.asc().nulls_last()))]

    log_rows = [[_ltr(_t(_local(e.occurred_at))), e.body, e.author.person.full_name if e.author else "—"]
                for e in session.scalars(select(LogEntry).where(LogEntry.is_important, LogEntry.occurred_at >= lo,
                                                                LogEntry.occurred_at < hi)
                                         .order_by(LogEntry.occurred_at)).unique()]

    # the fixed logos of the chosen order template, else of the first active template that has logos
    if template is None:
        template = next((t for t in session.scalars(select(OrderTemplate).where(OrderTemplate.is_active)
                                                    .order_by(OrderTemplate.name))
                         if any(((t.schema or {}).get("logos") or {}).values())), None)
    logos = ((template.schema or {}).get("logos") or {}) if template else {}

    return DayData(
        day=day,
        shifts=Section("shifts", [(T["col_shift"], 2.0), (T["col_hours"], 2.0), (T["col_operators"], 8.3)],
                       shift_rows),
        works=Section("works", [(T["col_work"], 3.4), (T["col_sites"], 2.9), (T["col_hours"], 1.4),
                                (T["col_executor"], 1.6), (T["col_status"], 1.7), (T["col_approvals"], 1.3)],
                      work_rows),
        outages=Section("outages", [(T["col_type"], 2.0), (T["col_work"], 3.6), (T["col_sites"], 3.1),
                                    (T["col_from"], 1.8), (T["col_to"], 1.8)], outage_rows),
        incidents=Section("incidents", [(T["col_where"], 2.9), (T["col_description"], 5.0),
                                        (T["col_opened"], 1.9), (T["col_age"], 1.0), (T["col_status"], 1.5)],
                          incident_rows),
        equipment=Section("equipment", [(T["col_equipment"], 3.6), (T["col_unit"], 3.0), (T["col_grid"], 2.7),
                                        (T["col_since"], 3.0)], equipment_rows),
        log=Section("log", [(T["col_time"], 1.2), (T["col_entry"], 8.6), (T["col_author"], 2.5)], log_rows),
        operators=len(operators),
        logos={k: _logo_path(logos.get(k)) for k in ("right", "left")},
    )


# ---------------------------------------------------------------- drawing helpers

def _rtl(paragraph, size: float, color: RGBColor, bold: bool = False, align=PP_ALIGN.RIGHT) -> None:
    paragraph.alignment = align
    paragraph._p.get_or_add_pPr().set("rtl", "1")
    for r in paragraph.runs:
        r.font.size, r.font.bold, r.font.name = Pt(size), bold, FONT
        r.font.color.rgb = color
        rpr = r._r.get_or_add_rPr()
        rpr.set("lang", "he-IL")
        cs = rpr.find(qn("a:cs"))
        if cs is None:
            cs = etree.SubElement(rpr, qn("a:cs"))
        cs.set("typeface", FONT)


def _text(slide, x, y, w, h, value: str, size: float, color: RGBColor, bold=False, align=PP_ALIGN.RIGHT,
          anchor=MSO_ANCHOR.MIDDLE):
    box = slide.shapes.add_textbox(x, y, w, h)
    tf = box.text_frame
    tf.word_wrap = True
    tf.vertical_anchor = anchor
    tf.margin_left = tf.margin_right = Inches(0.05)
    tf.margin_top = tf.margin_bottom = 0
    for i, line in enumerate(value.split("\n")):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.text = line
        _rtl(p, size, color, bold, align)
    return box


def _picture(path):
    """PowerPoint takes PNG / JPEG / GIF / BMP / TIFF; a WEBP logo (allowed by the upload) becomes PNG."""
    if Path(path).suffix.lower() != ".webp":
        return str(path)
    from PIL import Image

    buf = io.BytesIO()
    with Image.open(path) as im:
        im.save(buf, "PNG")
    buf.seek(0)
    return buf


def _rect(slide, x, y, w, h, fill: RGBColor, shape=MSO_SHAPE.RECTANGLE):
    r = slide.shapes.add_shape(shape, x, y, w, h)
    r.fill.solid()
    r.fill.fore_color.rgb = fill
    r.line.fill.background()
    r.shadow.inherit = False
    return r


MARGIN = Inches(0.5)
CONTENT_TOP = Inches(1.45)
CONTENT_BOTTOM = Inches(6.75)
HEADER_ROW = Inches(0.46)


def _row_height(row: list[str], widths: list[float], size: float = 14) -> int:
    """Estimated height of a wrapped table row (Hebrew at `size` pt: about 13 chars per inch at 12pt)."""
    per_inch = 13 * 12 / size
    lines = max(max(1, math.ceil(len(v) / max(1.0, (w - 0.2) * per_inch))) for v, w in zip(row, widths))
    return Inches(0.16 + 0.27 * lines)


def _pages(section: Section) -> list[list[list[str]]]:
    widths = [w for _, w in section.columns]
    room = CONTENT_BOTTOM - CONTENT_TOP - HEADER_ROW
    pages, page, used = [], [], 0
    for row in section.rows:
        h = _row_height(row, widths)
        if page and used + h > room:
            pages.append(page)
            page, used = [], 0
        page.append(row)
        used += h
    if page or not pages:
        pages.append(page)
    return pages


class Deck:
    def __init__(self, data: DayData, classification: str | None, generated_by: str, now: datetime) -> None:
        self.data, self.classification, self.by, self.now = data, classification, generated_by, now
        self.prs = Presentation()
        self.prs.slide_width, self.prs.slide_height = W, H
        self.blank = self.prs.slide_layouts[6]
        self.page_boxes = []
        self.day_label = f"יום {WEEKDAYS[data.day.weekday()]} {_d(data.day)}"

    # -- frame shared by the content slides
    def _frame(self, title: str):
        s = self.prs.slides.add_slide(self.blank)
        _rect(s, 0, 0, W, Inches(1.05), NIGHT)
        _rect(s, 0, Inches(1.05), W, Inches(0.05), SUN)
        if self.classification:
            _text(s, Inches(4.5), Inches(0.04), Inches(4.33), Inches(0.3), self.classification, 12, SUN_INK, True,
                  PP_ALIGN.CENTER)
        _text(s, Inches(6.0), Inches(0.3), W - Inches(6.0) - MARGIN, Inches(0.65), title, 26, SKY_INK, True)
        _text(s, MARGIN, Inches(0.3), Inches(5.0), Inches(0.65), f"{T['title']} · {self.day_label}", 14, SKY_MUTED,
              align=PP_ALIGN.LEFT)
        # footer
        _rect(s, MARGIN, Inches(6.98), W - 2 * MARGIN, Emu(9525), LINE)
        _text(s, W - MARGIN - Inches(5), Inches(7.03), Inches(5), Inches(0.3), T["system"], 10, MUTED)
        if self.classification:
            _text(s, Inches(4.5), Inches(7.03), Inches(4.33), Inches(0.3), self.classification, 11, WARN, True,
                  PP_ALIGN.CENTER)
        self.page_boxes.append(_text(s, MARGIN, Inches(7.03), Inches(2), Inches(0.3), "", 10, MUTED,
                                     align=PP_ALIGN.LEFT))
        return s

    def title_slide(self) -> None:
        d = self.data
        s = self.prs.slides.add_slide(self.blank)
        _rect(s, 0, 0, W, H, NIGHT)
        _rect(s, 0, Inches(4.55), W, Inches(0.06), SUN)
        if self.classification:
            _text(s, Inches(4), Inches(0.15), Inches(5.33), Inches(0.4), self.classification, 16, SUN_INK, True,
                  PP_ALIGN.CENTER)
            _text(s, Inches(4), Inches(7.0), Inches(5.33), Inches(0.4), self.classification, 16, SUN_INK, True,
                  PP_ALIGN.CENTER)
        for side, x in (("right", W - MARGIN - Inches(1.35)), ("left", MARGIN)):
            path = d.logos.get(side)
            if path:
                _rect(s, x, Inches(0.55), Inches(1.35), Inches(1.35), WHITE, MSO_SHAPE.ROUNDED_RECTANGLE)
                s.shapes.add_picture(_picture(path), x + Inches(0.12), Inches(0.67), Inches(1.11), Inches(1.11))
        _text(s, MARGIN, Inches(1.95), W - 2 * MARGIN, Inches(1.1), T["title"], 54, SKY_INK, True, PP_ALIGN.CENTER)
        _text(s, MARGIN, Inches(3.05), W - 2 * MARGIN, Inches(0.6), self.day_label, 26, SUN_INK, True,
              PP_ALIGN.CENTER)
        _text(s, MARGIN, Inches(3.65), W - 2 * MARGIN, Inches(0.45), T["org"], 16, SKY_MUTED, align=PP_ALIGN.CENTER)

        kpis = [("kpi_operators", d.operators), ("kpi_works", len(d.works.rows)),
                ("kpi_outages", len(d.outages.rows)), ("kpi_incidents", len(d.incidents.rows)),
                ("kpi_equipment", len(d.equipment.rows))]
        gap, tw = Inches(0.25), Inches(2.25)
        total = len(kpis) * tw + (len(kpis) - 1) * gap
        x = W - (W - total) // 2 - tw  # first tile on the right
        for key, value in kpis:
            _rect(s, x, Inches(5.0), tw, Inches(1.35), NIGHT_2, MSO_SHAPE.ROUNDED_RECTANGLE).adjustments[0] = 0.08
            _text(s, x, Inches(5.1), tw, Inches(0.75), str(value), 36, SKY_INK, True, PP_ALIGN.CENTER)
            _text(s, x, Inches(5.82), tw, Inches(0.4), T[key], 13, SKY_MUTED, align=PP_ALIGN.CENTER)
            x -= tw + gap
        _text(s, MARGIN, Inches(6.55), W - 2 * MARGIN, Inches(0.35),
              T["generated"].format(at=_ltr(f"{_d(self.now)} {_t(self.now)}"), by=self.by), 11, SKY_MUTED,
              align=PP_ALIGN.CENTER)

    def section(self, sec: Section) -> None:
        widths = [w for _, w in sec.columns]
        for n, rows in enumerate(_pages(sec)):
            s = self._frame(T[sec.key] + (f" {T['continued']}" if n else ""))
            if not rows:
                _text(s, MARGIN, CONTENT_TOP + Inches(0.3), W - 2 * MARGIN, Inches(0.6), T[f"none_{sec.key}"], 18,
                      MUTED)
                continue
            height = HEADER_ROW + sum(_row_height(r, widths) for r in rows)
            frame = s.shapes.add_table(len(rows) + 1, len(sec.columns), W - MARGIN - Inches(sum(widths)),
                                       CONTENT_TOP, Inches(sum(widths)), height)
            table = frame.table
            tbl_pr = table._tbl.tblPr
            tbl_pr.set("rtl", "1")
            tbl_pr.set("bandRow", "0")
            tbl_pr.set("firstRow", "0")
            for i, w in enumerate(widths):
                table.columns[i].width = Inches(w)
            table.rows[0].height = HEADER_ROW
            for r, row in enumerate(rows, start=1):
                table.rows[r].height = _row_height(row, widths)
            for r, row in enumerate([[h for h, _ in sec.columns], *rows]):
                for c, value in enumerate(row):
                    cell = table.cell(r, c)
                    cell.fill.solid()
                    cell.fill.fore_color.rgb = NIGHT_2 if r == 0 else (ROW_ALT if r % 2 == 0 else WHITE)
                    cell.margin_left = cell.margin_right = Inches(0.1)
                    cell.margin_top = cell.margin_bottom = Inches(0.05)
                    cell.vertical_anchor = MSO_ANCHOR.MIDDLE
                    cell.text = value
                    for p in cell.text_frame.paragraphs:
                        _rtl(p, 14, SKY_INK if r == 0 else (INK if c == 0 else INK_2), r == 0 or c == 0)

    def render(self) -> bytes:
        d = self.data
        self.title_slide()
        for sec in (d.shifts, d.works, d.outages, d.incidents, d.equipment, d.log):
            self.section(sec)
        total = len(self.prs.slides)
        for n, box in enumerate(self.page_boxes, start=2):
            p = box.text_frame.paragraphs[0]
            p.text = _ltr(T["page"].format(n=n, total=total))
            _rtl(p, 10, MUTED, align=PP_ALIGN.LEFT)
        self.prs.core_properties.title = f"{T['title']} {_d(d.day)}"
        self.prs.core_properties.author = "MABAT"
        buf = io.BytesIO()
        self.prs.save(buf)
        return buf.getvalue()


def build(session: Session, day: date, classification: str | None, generated_by: str,
          now: datetime | None = None, template: OrderTemplate | None = None) -> bytes:
    now = now or datetime.now(TZ)
    return Deck(collect(session, day, now, template), classification, generated_by, now).render()
