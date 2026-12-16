"""Global search (spec 4.13)."""
from tests.conftest import login


def _search(client, q: str) -> dict:
    r = client.get("/api/search", params={"q": q})
    assert r.status_code == 200, r.text
    return {g["kind"]: g for g in r.json()["groups"]}


def test_finds_records_by_kind(client):
    login(client)
    site = client.get("/api/sites").json()[0]
    unit = client.get("/api/units").json()[0]
    r = client.post("/api/incidents", json={"site_id": site["id"], "description": "זברה_חיפוש תקלה ייחודית"})
    assert r.status_code == 201, r.text
    got = _search(client, "זברה_חיפוש")
    assert list(got) == ["incidents"]
    hit = got["incidents"]["hits"][0]
    assert hit["id"] == r.json()["id"] and hit["subtitle"] == site["name"] and hit["status"] == "open"
    # a site matches by name, and a work through its site
    got = _search(client, site["name"])
    assert any(h["id"] == site["id"] for h in got["sites"]["hits"])
    # people by personal number
    person = client.get("/api/people").json()[0]
    assert any(h["id"] == person["id"] for h in _search(client, person["personal_number"])["people"]["hits"])
    assert any(h["id"] == unit["id"] for h in _search(client, unit["name"])["units"]["hits"])


def test_short_and_wildcards(client):
    login(client)
    assert _search(client, " a ") == {}
    assert _search(client, "%%") == {}          # % is literal, not a wildcard
    big = _search(client, "אתר")
    assert len(big["sites"]["hits"]) == 6 and big["sites"]["more"]


def test_viewer_can_search(client):
    from tests.test_permissions import _user
    login(client, _user(client, "viewer", 0), "secret1")
    assert client.get("/api/search", params={"q": "אתר"}).status_code == 200


def test_refresh_token(client):
    """The wall display renews its session (spec 4.14)."""
    assert client.post("/api/auth/refresh").status_code == 401
    login(client)
    r = client.post("/api/auth/refresh")
    assert r.status_code == 200 and r.json()["username"] == "admin"
    assert "set-cookie" in r.headers
