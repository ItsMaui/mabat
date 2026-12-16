from datetime import datetime

from app.config import TZ
from tests.conftest import login


def _first(client, path):
    return client.get(path).json()[0]


def test_grid_ref_validation(client):
    login(client)
    unit = _first(client, "/api/units")
    for bad in ["123/456", "abc", "212345/765432/1", "012345/765432", "212345/100000"]:
        r = client.post("/api/sites", json={"name": "אתר נ.צ", "unit_id": unit["id"], "grid_ref": bad})
        assert r.status_code == 422, bad
        err = r.json()["detail"][0]
        assert err["loc"][-1] == "grid_ref" and err["msg"].endswith("invalid_grid_ref")
    site = _first(client, "/api/sites")
    r = client.patch(f"/api/sites/{site['id']}", json={"grid_ref": "1/2"})  # PATCH validates too
    assert r.status_code == 422
    r = client.patch(f"/api/sites/{site['id']}", json={"grid_ref": " 222000,  777000 "})
    assert r.status_code == 200 and r.json()["grid_ref"] == "222000/777000"


def test_supernova_crud(client):
    login(client)
    unit, origin = client.get("/api/units").json()[:2]
    platform = client.post("/api/platforms", json={"name": "פלטפורמת בדיקה"}).json()
    body = {"package_code": " SN-T1 ", "serial_number": "X1", "platform_id": platform["id"], "kit_number": " ",
            "unit_id": unit["id"], "sub_unit": "פלוגה ב'", "origin_unit_id": origin["id"],
            "chazlash_at": "2026-12-20T14:30", "is_permanent": True, "is_on": True, "grid_ref": ""}
    r = client.post("/api/supernova-packages", json=body)
    assert r.status_code == 201, r.text
    p = r.json()
    assert p["package_code"] == "SN-T1" and p["kit_number"] is None and p["grid_ref"] is None
    assert p["platform_name"] == platform["name"] and p["origin_unit_name"] == origin["name"]
    assert datetime.fromisoformat(p["chazlash_at"]) == datetime(2026, 12, 20, 14, 30, tzinfo=TZ)  # naive = Israel

    dup = client.post("/api/supernova-packages", json={**body, "package_code": "SN-T1"})
    assert dup.status_code == 409 and dup.json()["detail"] == {"code": "unique", "field": "package_code"}

    r = client.patch(f"/api/supernova-packages/{p['id']}", json={"is_on": False, "grid_ref": "230000/770000",
                                                                 "origin_unit_id": None, "chazlash_at": None})
    q = r.json()
    assert r.status_code == 200, r.text
    assert q["is_on"] is False and q["grid_ref"] == "230000/770000"
    assert q["origin_unit_id"] is None and q["chazlash_at"] is None

    client.patch(f"/api/platforms/{platform['id']}", json={"is_active": False})
    r = client.post("/api/supernova-packages", json={**body, "package_code": "SN-T2"})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "inactive_reference"

    hist = client.get(f"/api/audit/supernova_packages/{p['id']}").json()["entries"]
    assert [e["action"] for e in hist] == ["update", "insert"]

    client.post("/api/auth/logout")
    login(client, "viewer")
    assert client.get("/api/supernova-packages").status_code == 200
    assert client.patch(f"/api/supernova-packages/{p['id']}", json={"is_on": True}).status_code == 403


def test_map_settings(client):
    login(client)
    assert client.get("/api/map-settings").json()["max_zoom"] >= 1
    url = "http://maps.local/tiles/{z}/{x}/{y}.png"
    r = client.put("/api/map-settings", json={"tile_url": url, "max_zoom": 16})
    assert r.status_code == 200 and r.json() == {"tile_url": url, "max_zoom": 16}
    r = client.put("/api/map-settings", json={"tile_url": "http://maps.local/tiles.png", "max_zoom": 16})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "invalid_tile_url"
    assert client.put("/api/map-settings", json={"tile_url": "ftp://x/{z}/{x}/{y}"}).status_code == 422
    assert client.put("/api/map-settings", json={"tile_url": " ", "max_zoom": 18}).json()["tile_url"] is None

    client.post("/api/auth/logout")
    login(client, "noa")
    assert client.get("/api/map-settings").status_code == 200
    assert client.put("/api/map-settings", json={"tile_url": None, "max_zoom": 18}).status_code == 403
