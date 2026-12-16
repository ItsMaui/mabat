"""Backups (spec 4.16): create, restore (on the test's own transaction, rolled back after), checks."""
import json
import zipfile
from pathlib import Path

import pytest
from sqlalchemy import text

from app import backups
from app.config import settings
from tests.conftest import login


@pytest.fixture
def data_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "data_dir", str(tmp_path))
    monkeypatch.setattr(settings, "backup_dir", None)
    (tmp_path / "photos").mkdir()
    (tmp_path / "photos" / "p_1234abcd.png").write_bytes(b"\x89PNG\r\n\x1a\nfake")
    return tmp_path


def _count(conn, table: str) -> int:
    return conn.execute(text(f"SELECT count(*) FROM {table}")).scalar()


def test_create_and_restore(conn, data_dir):
    before = {t: _count(conn, t) for t in ("people", "incidents", "audit_log", "log_entries")}
    made = backups.create(conn, "manual")
    assert made.kind == "manual" and made.files == 1 and made.rows > 0
    assert [b.name for b in backups.list_backups()] == [made.name]
    with zipfile.ZipFile(backups.backup_dir() / made.name) as z:
        m = json.loads(z.read("manifest.json"))
        assert m["tables"]["people"] == before["people"] and "files/photos/p_1234abcd.png" in z.namelist()

    # change things, then go back
    conn.execute(text("INSERT INTO incidents (description, site_id) SELECT 'אחרי הגיבוי', id FROM sites LIMIT 1"))
    conn.execute(text("UPDATE people SET full_name = full_name || ' X'"))
    (data_dir / "photos" / "p_1234abcd.png").unlink()
    (data_dir / "photos" / "new_00000000.png").write_bytes(b"x")

    counts = backups.restore(conn, backups.backup_dir() / made.name, None)
    assert counts["people"] == before["people"]
    assert _count(conn, "incidents") == before["incidents"]
    assert not conn.execute(text("SELECT count(*) FROM people WHERE full_name LIKE '% X'")).scalar()
    # the restore itself is in the log, and the triggers work again
    assert _count(conn, "audit_log") == before["audit_log"] + 1
    assert conn.execute(text("SELECT message FROM audit_log ORDER BY id DESC LIMIT 1")).scalar() == "Backup restored"
    conn.execute(text("UPDATE units SET name = name || '!' WHERE id = (SELECT id FROM units LIMIT 1)"))
    assert _count(conn, "audit_log") == before["audit_log"] + 2

    assert backups.restore_files(backups.backup_dir() / made.name) == 1
    assert sorted(p.name for p in (data_dir / "photos").iterdir()) == ["p_1234abcd.png"]


def _rewrite(src: Path, dst: Path, manifest_change=None, drop_column=None):
    with zipfile.ZipFile(src) as zin, zipfile.ZipFile(dst, "w") as zout:
        for n in zin.namelist():
            data = zin.read(n)
            if n == "manifest.json" and manifest_change:
                m = json.loads(data)
                manifest_change(m)
                data = json.dumps(m).encode()
            if drop_column and n == f"db/{drop_column[0]}.csv":
                lines = data.decode().split("\n")
                header = lines[0].split(",")
                i = header.index(drop_column[1])
                # the test table has no quoted commas in these rows
                data = "\n".join(",".join(c for j, c in enumerate(l.split(",")) if j != i) if l else l
                                 for l in lines).encode()
            zout.writestr(n, data)


def test_older_and_newer_schema(conn, data_dir):
    made = backups.backup_dir() / backups.create(conn, "manual").name
    # an older backup without a column: restored, the column takes its default
    older = data_dir / "older.zip"
    _rewrite(made, older, lambda m: m.update(revision="0010"), ("units", "is_active"))
    backups.restore(conn, older, None)
    assert conn.execute(text("SELECT bool_and(is_active) FROM units")).scalar()
    # a newer one is refused
    newer = data_dir / "newer.zip"
    _rewrite(made, newer, lambda m: m.update(revision="9999"))
    with pytest.raises(backups.BackupError) as e:
        backups.restore(conn, newer, None)
    assert e.value.code == "backup_newer"


def test_invalid_files(data_dir):
    bad = data_dir / "bad.zip"
    bad.write_bytes(b"not a zip")
    with pytest.raises(backups.BackupError):
        backups.read_manifest(bad)
    with zipfile.ZipFile(bad, "w") as z:
        z.writestr("manifest.json", json.dumps({"app": "other", "tables": {}}))
    with pytest.raises(backups.BackupError):
        backups.read_manifest(bad)
    with pytest.raises(backups.BackupError):
        backups.path_of("../../etc/passwd")


def test_prune_and_due(data_dir):
    from datetime import datetime, timedelta
    from app.config import TZ
    d = backups.backup_dir()
    for i in range(backups.KEEP_AUTO + 3):
        (d / f"mabat-202601{i + 1:02d}-023000-auto.zip").write_bytes(b"")
    (d / "mabat-20250101-000000-manual.zip").write_bytes(b"")
    backups.prune()
    names = sorted(p.name for p in d.iterdir())
    assert len([n for n in names if n.endswith("-auto.zip")]) == backups.KEEP_AUTO
    assert "mabat-20260101-023000-auto.zip" not in names and "mabat-20250101-000000-manual.zip" in names
    now = datetime(2027, 1, 5, 3, 0, tzinfo=TZ)
    assert backups.due(now) and not backups.due(now.replace(hour=1))


def test_api_admin_only(client, data_dir):
    from tests.test_permissions import _user
    name = _user(client, "approver", 0)  # logs in as admin to create the user
    r = client.post("/api/backups")
    assert r.status_code == 201, r.text
    made = r.json()
    assert made["kind"] == "manual" and made["files"] == 1
    listing = client.get("/api/backups").json()
    assert [b["name"] for b in listing["backups"]] == [made["name"]] and listing["revision"]
    r = client.get(f"/api/backups/{made['name']}/download")
    assert r.status_code == 200 and r.content[:2] == b"PK"
    assert client.post(f"/api/backups/{made['name']}/restore", json={"confirm": False}).status_code == 422
    assert client.post("/api/backups/mabat-20200101-000000-manual.zip/restore",
                       json={"confirm": True}).status_code == 404
    r = client.post("/api/backups/upload", files={"file": ("x.zip", b"junk", "application/zip")})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "backup_invalid"
    r = client.post("/api/backups/upload", files={"file": ("copy.zip", client.get(
        f"/api/backups/{made['name']}/download").content, "application/zip")})
    assert r.status_code == 201 and r.json()["kind"] == "upload"
    assert client.delete(f"/api/backups/{r.json()['name']}").status_code == 204

    login(client, name, "secret1")
    assert client.get("/api/backups").status_code == 403
