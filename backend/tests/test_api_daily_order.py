import io
from datetime import datetime, timedelta

from pptx import Presentation

from tests.conftest import login


def _slides(content: bytes) -> list[str]:
    prs = Presentation(io.BytesIO(content))
    out = []
    for slide in prs.slides:
        parts = []
        for sh in slide.shapes:
            if sh.has_text_frame:
                parts.append(sh.text_frame.text)
            if sh.has_table:
                parts += [c.text for row in sh.table.rows for c in row.cells]
        out.append("\n".join(parts))
    return out


def test_daily_order_pptx(client):
    login(client, "noa")
    today = datetime.now().date()
    r = client.get(f"/api/daily-order?day={today}&classification=שמור")
    assert r.status_code == 200, r.text
    assert r.headers["content-type"].startswith("application/vnd.openxmlformats-officedocument.presentationml")
    assert f"daily-order-{today}.pptx" in r.headers["content-disposition"]
    slides = _slides(r.content)
    # title + shifts, works, outages, incidents, equipment (at least one slide each)
    assert len(slides) >= 6
    assert "פקודת יום" in slides[0] and today.strftime("%d/%m/%Y") in slides[0]
    assert all("שמור" in s for s in slides)
    assert "משמרות" in slides[1] and "בוקר" in slides[1]
    # the seeded open incident and down equipment are listed
    incident = client.get("/api/incidents").json()[0]
    assert any(incident["description"] in s for s in slides)
    # RTL paragraphs and tables
    prs = Presentation(io.BytesIO(r.content))
    xml = prs.slides[1].shapes._spTree.xml
    assert 'rtl="1"' in xml and 'lang="he-IL"' in xml


def test_daily_order_paginates_and_empty_day(client):
    login(client, "noa")
    sites = client.get("/api/sites").json()
    for i in range(30):
        r = client.post("/api/incidents", json={"site_id": sites[0]["id"], "description": f"תקלת בדיקה {i} " + "א" * 80})
        assert r.status_code == 201, r.text
    far = (datetime.now() + timedelta(days=400)).date()
    slides = _slides(client.get(f"/api/daily-order?day={far}").content)
    inc = [s for s in slides[1:] if "תקלות פתוחות" in s]  # [0] = title slide (its figures)
    assert len(inc) >= 3 and "(המשך)" in inc[1]
    assert sum(s.count("תקלת בדיקה") for s in inc) == 30
    assert any("אין משמרות ליום זה" in s for s in slides)
    assert client.get("/api/daily-order?classification=" + "x" * 41).status_code == 422
