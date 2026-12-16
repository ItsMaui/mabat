"""Uploaded images (operator photos, order logos): checked by magic bytes, stored in DATA_DIR, served to
logged-in users only."""
import re
import uuid
from pathlib import Path

from fastapi import UploadFile, status
from fastapi.responses import FileResponse

from app.config import settings
from app.errors import api_error

MAX_IMAGE_BYTES = 2 * 1024 * 1024
IMAGE_TYPES = {  # magic bytes -> extension
    b"\xff\xd8\xff": "jpg",
    b"\x89PNG\r\n\x1a\n": "png",
    b"RIFF": "webp",
}
IMAGE_NAME = re.compile(r"^[0-9a-z_-]{1,60}_[0-9a-f]{8}\.(jpg|png|webp)$")


def files_dir(kind: str) -> Path:
    d = Path(settings.data_dir) / kind
    d.mkdir(parents=True, exist_ok=True)
    return d


async def save_image(file: UploadFile, kind: str, prefix: str, field: str) -> str:
    """Store an uploaded image; returns its URL (/api/files/<kind>/<name>). 413/415 with `field`."""
    content = await file.read(MAX_IMAGE_BYTES + 1)
    if len(content) > MAX_IMAGE_BYTES:
        raise api_error(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "photo_too_large", field)
    ext = next((e for magic, e in IMAGE_TYPES.items() if content.startswith(magic)), None)
    if ext is None or (ext == "webp" and content[8:12] != b"WEBP"):
        raise api_error(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "photo_type", field)
    name = f"{prefix}_{uuid.uuid4().hex[:8]}.{ext}"
    (files_dir(kind) / name).write_bytes(content)
    return f"/api/files/{kind}/{name}"


def delete_image(url: str | None, kind: str) -> None:
    if url and url.startswith(f"/api/files/{kind}/"):
        name = url.rsplit("/", 1)[-1]
        if IMAGE_NAME.match(name):
            (files_dir(kind) / name).unlink(missing_ok=True)


def copy_image(url: str | None, kind: str, prefix: str) -> str | None:
    """Copy a stored image under a new name (each owner deletes its own file); None if there is none."""
    if not url or not url.startswith(f"/api/files/{kind}/"):
        return None
    name = url.rsplit("/", 1)[-1]
    src = files_dir(kind) / name
    if not IMAGE_NAME.match(name) or not src.is_file():
        return None
    new = f"{prefix}_{uuid.uuid4().hex[:8]}.{name.rsplit('.', 1)[-1]}"
    (files_dir(kind) / new).write_bytes(src.read_bytes())
    return f"/api/files/{kind}/{new}"


def serve_image(kind: str, name: str) -> FileResponse:
    path = files_dir(kind) / name
    if not IMAGE_NAME.match(name) or not path.is_file():
        raise api_error(status.HTTP_404_NOT_FOUND, "not_found")
    return FileResponse(path, headers={"Cache-Control": "private, max-age=86400"})
