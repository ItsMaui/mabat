"""Backups (גיבויים, spec 4.16): the whole database and the uploaded files in one zip, and back.

A backup is `mabat-YYYYMMDD-HHMMSS-<kind>.zip` in BACKUP_DIR (default DATA_DIR/backups):
  manifest.json   app, format, created_at, schema revision (alembic), row counts per table, file list
  db/<table>.csv  every table (COPY ... CSV HEADER), the audit log included
  files/...       DATA_DIR content (operator photos, order logos), without the backups

Written with plain COPY (no pg_dump: the API image carries no PostgreSQL client), so a backup is portable
between machines and Postgres versions. Restoring replaces every table in one transaction (all or nothing):
user triggers are off while loading, so the rows come back as they were (audit log, timestamps); the
foreign keys are still checked (tables load parents first). A backup from an older schema restores into
the columns both have; one from a newer schema is refused.
"""
import csv
import io
import json
import logging
import re
import shutil
import tempfile
import zipfile
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path

from sqlalchemy import text
from sqlalchemy.engine import Connection

from app.config import TZ, settings

log = logging.getLogger("mabat.backups")

FORMAT = 1
NAME_RE = re.compile(r"^mabat-(\d{8})-(\d{6})-(auto|manual|upload|before-restore)\.zip$")
AUTO_AT = (2, 30)          # daily automatic backup, Israel time
KEEP_AUTO = 14             # automatic backups kept (older ones are deleted)
KEEP_SAFETY = 5            # "before restore" backups kept
SKIP_TABLES = {"alembic_version"}
RESTORED_MESSAGE = "Backup restored"
_ADVISORY_KEY = 7_407_002


class BackupError(Exception):
    """A backup that cannot be read or restored; `code` maps to a Hebrew message."""

    def __init__(self, code: str, **params) -> None:
        super().__init__(code)
        self.code, self.params = code, params


@dataclass
class BackupInfo:
    name: str
    kind: str
    created_at: datetime
    size: int
    revision: str | None
    rows: int
    files: int


# ------------------------------------------------------------------ places

def backup_dir() -> Path:
    d = Path(settings.backup_dir or Path(settings.data_dir) / "backups")
    d.mkdir(parents=True, exist_ok=True)
    return d


def path_of(name: str) -> Path:
    if not NAME_RE.match(name):
        raise BackupError("backup_not_found")
    p = backup_dir() / name
    if not p.is_file():
        raise BackupError("backup_not_found")
    return p


def _data_files() -> list[Path]:
    """Files under DATA_DIR worth keeping (not the backups themselves)."""
    root = Path(settings.data_dir)
    if not root.is_dir():
        return []
    skip = backup_dir().resolve()
    return sorted(p for p in root.rglob("*")
                  if p.is_file() and skip not in p.resolve().parents and not p.name.startswith("."))


# ------------------------------------------------------------------ schema helpers

def tables_in_order(conn: Connection) -> list[str]:
    """Public tables, parents before children (by foreign key)."""
    tables = [r[0] for r in conn.execute(text(
        "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename"))
        if r[0] not in SKIP_TABLES]
    deps: dict[str, set[str]] = {t: set() for t in tables}
    for child, parent in conn.execute(text("""
            SELECT c.conrelid::regclass::text, c.confrelid::regclass::text FROM pg_constraint c
            JOIN pg_namespace n ON n.oid = c.connamespace
            WHERE c.contype = 'f' AND n.nspname = 'public'""")):
        if child in deps and parent in deps and child != parent:
            deps[child].add(parent)
    out: list[str] = []
    while deps:
        ready = sorted(t for t, ps in deps.items() if not ps - set(out))
        if not ready:  # a cycle (none today): keep the rest in name order
            ready = sorted(deps)
        for t in ready:
            out.append(t)
            del deps[t]
    return out


def _columns(conn: Connection, table: str) -> list[str]:
    return [r[0] for r in conn.execute(text("""
        SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = :t ORDER BY ordinal_position"""), {"t": table})]


def _revision(conn: Connection) -> str | None:
    try:
        return conn.execute(text("SELECT version_num FROM alembic_version")).scalar()
    except Exception:  # no alembic table (tests on a bare schema)
        return None


def _rev_number(rev: str | None) -> int:
    return int(rev) if rev and rev.isdigit() else 0


def _q(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


# ------------------------------------------------------------------ create

def create(conn: Connection, kind: str, now: datetime | None = None) -> BackupInfo:
    """Write a backup of the current state. `conn` should be in a REPEATABLE READ transaction for a
    consistent snapshot (see `snapshot`)."""
    now = (now or datetime.now(TZ)).astimezone(TZ)
    name = f"mabat-{now:%Y%m%d-%H%M%S}-{kind}.zip"
    target = backup_dir() / name
    n = 1
    while target.exists():  # two in the same second
        now += timedelta(seconds=n)
        name = f"mabat-{now:%Y%m%d-%H%M%S}-{kind}.zip"
        target = backup_dir() / name
    tmp = target.with_suffix(".part")
    counts: dict[str, int] = {}
    raw = conn.connection.dbapi_connection
    files = _data_files()
    root = Path(settings.data_dir)
    try:
        with zipfile.ZipFile(tmp, "w", compression=zipfile.ZIP_DEFLATED) as z:
            for table in tables_in_order(conn):
                buf = io.BytesIO()
                with raw.cursor() as cur:
                    with cur.copy(f"COPY {_q(table)} TO STDOUT (FORMAT csv, HEADER)") as copy:
                        for chunk in copy:
                            buf.write(chunk)
                    counts[table] = max(cur.rowcount, 0)
                z.writestr(f"db/{table}.csv", buf.getvalue())
            for f in files:
                z.write(f, f"files/{f.relative_to(root).as_posix()}")
            manifest = {"app": "mabat", "format": FORMAT, "created_at": now.isoformat(), "kind": kind,
                        "revision": _revision(conn), "tables": counts,
                        "files": [f.relative_to(root).as_posix() for f in files]}
            z.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=1))
        tmp.rename(target)
    except Exception:
        tmp.unlink(missing_ok=True)
        raise
    return info(target)


def snapshot(engine, kind: str) -> BackupInfo:
    """A consistent backup from a fresh read-only transaction."""
    with engine.connect() as conn:
        conn.execute(text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY"))
        result = create(conn, kind)
        conn.rollback()
    prune()
    return result


# ------------------------------------------------------------------ read

def read_manifest(path: Path) -> dict:
    try:
        with zipfile.ZipFile(path) as z:
            m = json.loads(z.read("manifest.json"))
            names = set(z.namelist())
    except (zipfile.BadZipFile, KeyError, json.JSONDecodeError, OSError):
        raise BackupError("backup_invalid") from None
    if m.get("app") != "mabat" or not isinstance(m.get("tables"), dict):
        raise BackupError("backup_invalid")
    if m.get("format", 0) > FORMAT:
        raise BackupError("backup_newer")
    missing = [t for t in m["tables"] if f"db/{t}.csv" not in names]
    if missing:
        raise BackupError("backup_invalid")
    return m


def info(path: Path) -> BackupInfo:
    m = read_manifest(path)
    kind = NAME_RE.match(path.name).group(3) if NAME_RE.match(path.name) else m.get("kind", "upload")
    return BackupInfo(name=path.name, kind=kind, created_at=datetime.fromisoformat(m["created_at"]),
                      size=path.stat().st_size, revision=m.get("revision"),
                      rows=sum(int(v) for v in m["tables"].values()), files=len(m.get("files", [])))


def list_backups() -> list[BackupInfo]:
    out = []
    for p in backup_dir().glob("mabat-*.zip"):
        if not NAME_RE.match(p.name):
            continue
        try:
            out.append(info(p))
        except BackupError:
            continue  # a broken file is not listed (it can be removed by hand)
    return sorted(out, key=lambda b: b.name, reverse=True)


def store_upload(src: Path, now: datetime | None = None) -> BackupInfo:
    """Check an uploaded file and keep it as an `upload` backup (named by when it was uploaded)."""
    read_manifest(src)
    now = (now or datetime.now(TZ)).astimezone(TZ)
    target = backup_dir() / f"mabat-{now:%Y%m%d-%H%M%S}-upload.zip"
    shutil.move(src, target)
    return info(target)  # listed with the backup's own creation time (from its manifest)


def prune() -> None:
    """Keep the newest automatic and safety backups only; manual and uploaded ones stay until deleted."""
    by_kind: dict[str, list[Path]] = {}
    for p in sorted(backup_dir().glob("mabat-*.zip"), reverse=True):
        m = NAME_RE.match(p.name)
        if m:
            by_kind.setdefault(m.group(3), []).append(p)
    for kind, keep in (("auto", KEEP_AUTO), ("before-restore", KEEP_SAFETY)):
        for p in by_kind.get(kind, [])[keep:]:
            p.unlink(missing_ok=True)


# ------------------------------------------------------------------ restore

def restore(conn: Connection, path: Path, user_id: str | None) -> dict[str, int]:
    """Replace every table with the backup's rows, inside the caller's transaction; returns row counts.
    The caller commits, then calls `restore_files`."""
    m = read_manifest(path)
    current_rev = _revision(conn)
    if _rev_number(m.get("revision")) > _rev_number(current_rev):
        raise BackupError("backup_newer")
    tables = tables_in_order(conn)
    raw = conn.connection.dbapi_connection
    counts: dict[str, int] = {}
    conn.execute(text("SET LOCAL lock_timeout = '10s'"))
    conn.execute(text("TRUNCATE " + ", ".join(_q(t) for t in tables)))
    for t in tables:
        conn.execute(text(f"ALTER TABLE {_q(t)} DISABLE TRIGGER USER"))
    try:
        with zipfile.ZipFile(path) as z:
            for t in tables:
                if t not in m["tables"]:
                    continue  # a table the backup's version did not have: stays empty
                data = z.read(f"db/{t}.csv").decode("utf-8")
                rows = list(csv.reader(io.StringIO(data)))
                if not rows:
                    continue
                header, body = rows[0], rows[1:]
                have = set(_columns(conn, t))
                keep = [i for i, c in enumerate(header) if c in have]  # columns the schema still has
                cols = ", ".join(_q(header[i]) for i in keep)
                # empty unquoted field = NULL, "" = empty string: keep COPY's own CSV encoding
                payload = _reencode(data, keep) if len(keep) != len(header) else data.split("\n", 1)[1]
                with raw.cursor() as cur, cur.copy(f"COPY {_q(t)} ({cols}) FROM STDIN (FORMAT csv)") as copy:
                    copy.write(payload)
                counts[t] = len(body)
    finally:
        for t in tables:
            conn.execute(text(f"ALTER TABLE {_q(t)} ENABLE TRIGGER USER"))
    # sequences (audit_log.id) continue after the restored rows
    for t, col, seq in conn.execute(text("""
            SELECT c.table_name, c.column_name, pg_get_serial_sequence(quote_ident(c.table_name), c.column_name)
            FROM information_schema.columns c
            WHERE c.table_schema = 'public' AND c.column_default LIKE 'nextval(%'""")).all():
        if seq and t in tables:
            conn.execute(text(f"SELECT setval(:s, COALESCE((SELECT max({_q(col)}) FROM {_q(t)}), 0) + 1, false)"),
                         {"s": seq})
    conn.execute(text("""INSERT INTO audit_log (entity_type, entity_id, action, message, changes, user_id)
                         VALUES ('system', NULL, 'system', :m, CAST(:c AS jsonb), CAST(NULLIF(:u, '') AS uuid))"""),
                 {"m": RESTORED_MESSAGE, "u": user_id or "",
                  "c": json.dumps({"backup": path.name, "created_at": m["created_at"]}, ensure_ascii=False)})
    return counts


def _reencode(data: str, keep: list[int]) -> str:
    """CSV rows without the dropped columns, keeping COPY's NULL ("" unquoted) vs empty ('""') distinction."""
    lines = []
    for record in _raw_fields(data)[1:]:
        lines.append(",".join(record[i] for i in keep))
    return "\n".join(lines) + ("\n" if lines else "")


def _raw_fields(data: str) -> list[list[str]]:
    """Split COPY CSV into records of raw (still quoted) fields."""
    records, fields, field, quoted, i = [], [], [], False, 0
    while i < len(data):
        ch = data[i]
        if quoted:
            field.append(ch)
            if ch == '"':
                if i + 1 < len(data) and data[i + 1] == '"':
                    field.append('"')
                    i += 1
                else:
                    quoted = False
        elif ch == '"':
            quoted = True
            field.append(ch)
        elif ch == ",":
            fields.append("".join(field))
            field = []
        elif ch == "\n":
            fields.append("".join(field))
            records.append(fields)
            fields, field = [], []
        else:
            field.append(ch)
        i += 1
    if field or fields:
        fields.append("".join(field))
        records.append(fields)
    return records


def restore_files(path: Path) -> int:
    """Put the backup's files back in DATA_DIR (photos, logos); the backups folder is left alone."""
    root = Path(settings.data_dir)
    root.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=root) as tmp, zipfile.ZipFile(path) as z:
        names = [n for n in z.namelist() if n.startswith("files/") and not n.endswith("/")]
        for n in names:
            rel = Path(n[len("files/"):])
            if rel.is_absolute() or ".." in rel.parts:
                raise BackupError("backup_invalid")
            dest = Path(tmp) / rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            with z.open(n) as src, open(dest, "wb") as out:
                shutil.copyfileobj(src, out)
        # replace each top folder the app keeps files in
        for kind in ("photos", "logos"):
            target = root / kind
            new = Path(tmp) / kind
            if target.exists():
                shutil.rmtree(target)
            if new.exists():
                shutil.move(str(new), str(target))
            else:
                target.mkdir()
        return len(names)


# ------------------------------------------------------------------ schedule

def due(now: datetime) -> bool:
    """The daily automatic backup is due: past AUTO_AT today and none made since."""
    local = now.astimezone(TZ)
    at = local.replace(hour=AUTO_AT[0], minute=AUTO_AT[1], second=0, microsecond=0)
    if local < at:
        return False
    return not any(b.kind == "auto" and b.created_at >= at for b in list_backups())


def auto_tick(engine, now: datetime | None = None) -> BackupInfo | None:
    now = now or datetime.now(TZ)
    if not due(now):
        return None
    with engine.connect() as lock_conn:
        if not lock_conn.execute(text("SELECT pg_try_advisory_lock(:k)"), {"k": _ADVISORY_KEY}).scalar():
            return None
        try:
            if not due(now):
                return None
            made = snapshot(engine, "auto")
            log.info("automatic backup %s", made.name)
            return made
        finally:
            lock_conn.execute(text("SELECT pg_advisory_unlock(:k)"), {"k": _ADVISORY_KEY})
            lock_conn.commit()
