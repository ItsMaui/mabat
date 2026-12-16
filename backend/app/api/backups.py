"""Backups (גיבויים, spec 4.16): admin only. Create, list, download, upload, delete, restore."""
import shutil
import tempfile
from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, Depends, Response, UploadFile, status
from fastapi.responses import FileResponse
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.exc import OperationalError

from app import backups
from app.db import engine
from app.deps import CurrentUser, DbSession, require_admin
from app.errors import api_error

router = APIRouter(prefix="/backups", tags=["backups"], dependencies=[Depends(require_admin)])

MAX_UPLOAD = 2 * 1024 ** 3  # 2 GB


class BackupOut(BaseModel):
    name: str
    kind: str              # auto / manual / upload / before-restore
    created_at: datetime
    size: int
    revision: str | None
    rows: int
    files: int


class BackupsOut(BaseModel):
    backups: list[BackupOut]
    directory: str
    auto_enabled: bool
    auto_at: str           # HH:MM Israel time
    keep_auto: int
    revision: str | None   # of the running system


class RestoreIn(BaseModel):
    confirm: bool


class RestoreOut(BaseModel):
    restored: str
    safety_backup: str
    rows: int
    files: int


def _err(e: backups.BackupError, code: int = status.HTTP_422_UNPROCESSABLE_ENTITY):
    if e.code == "backup_not_found":
        code = status.HTTP_404_NOT_FOUND
    return api_error(code, e.code, None, **e.params)


def _out(b: backups.BackupInfo) -> BackupOut:
    return BackupOut(**b.__dict__)


@router.get("", response_model=BackupsOut)
def list_all(_: CurrentUser) -> BackupsOut:
    from app.config import settings
    with engine.connect() as conn:
        rev = conn.execute(text("SELECT version_num FROM alembic_version")).scalar()
    return BackupsOut(backups=[_out(b) for b in backups.list_backups()], directory=str(backups.backup_dir()),
                      auto_enabled=settings.backups_enabled, auto_at="%02d:%02d" % backups.AUTO_AT,
                      keep_auto=backups.KEEP_AUTO, revision=rev)


@router.post("", response_model=BackupOut, status_code=201)
def create_now(_: CurrentUser) -> BackupOut:
    return _out(backups.snapshot(engine, "manual"))


@router.get("/{name}/download")
def download(name: str, _: CurrentUser) -> FileResponse:
    try:
        path = backups.path_of(name)
    except backups.BackupError as e:
        raise _err(e) from None
    return FileResponse(path, media_type="application/zip", filename=name)


@router.delete("/{name}", status_code=status.HTTP_204_NO_CONTENT)
def delete(name: str, _: CurrentUser) -> Response:
    try:
        backups.path_of(name).unlink()
    except backups.BackupError as e:
        raise _err(e) from None
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/upload", response_model=BackupOut, status_code=201)
async def upload(file: UploadFile, _: CurrentUser) -> BackupOut:
    """A backup file from another machine (or downloaded earlier): checked, then listed as `upload`."""
    tmp = Path(tempfile.mkstemp(dir=backups.backup_dir(), suffix=".upload")[1])
    try:
        size = 0
        with open(tmp, "wb") as out:
            while chunk := await file.read(1024 * 1024):
                size += len(chunk)
                if size > MAX_UPLOAD:
                    raise api_error(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "backup_too_large", "file")
                out.write(chunk)
        try:
            return _out(backups.store_upload(tmp))
        except backups.BackupError as e:
            raise _err(e) from None
    finally:
        tmp.unlink(missing_ok=True)


@router.post("/{name}/restore", response_model=RestoreOut)
def restore(name: str, body: RestoreIn, user: CurrentUser, session: DbSession) -> RestoreOut:
    """Replace all data with the backup. A backup of the current state is made first (`before-restore`)."""
    user_id = str(user.id)
    session.rollback()  # the request's own transaction (loading the user) must not hold table locks
    if not body.confirm:
        raise api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "confirm_required", "confirm")
    try:
        path = backups.path_of(name)
        backups.read_manifest(path)
    except backups.BackupError as e:
        raise _err(e) from None
    # restore from a copy: the safety backup's pruning must not remove the file being restored
    with tempfile.TemporaryDirectory(dir=backups.backup_dir()) as tmp:
        src = Path(tmp) / name
        shutil.copyfile(path, src)
        safety = backups.snapshot(engine, "before-restore")
        try:
            with engine.begin() as conn:
                counts = backups.restore(conn, src, user_id)
        except backups.BackupError as e:
            raise _err(e) from None
        except OperationalError as e:
            if "lock" in str(e.orig).lower():
                raise api_error(status.HTTP_409_CONFLICT, "backup_busy", None) from None
            raise
        files = backups.restore_files(src)
    return RestoreOut(restored=name, safety_backup=safety.name, rows=sum(counts.values()), files=files)
