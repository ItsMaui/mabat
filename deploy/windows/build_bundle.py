"""Build the MABAT bundle for a Windows server on the IDF network (offline, one-time install).

Runs on Linux with internet (e.g. the Codespace), from the repository:

    python deploy/windows/build_bundle.py                  # -> deploy/windows/build/MABAT/

The IDF network's software transfer allows at most 1,000 files (archives are opened and counted inside) and
10 GB; the build fails if the bundle is over either, and lists every file with its SHA-256 in MANIFEST.txt.

What goes in:
    installers/   the official Python 3.12 and PostgreSQL 16 installers for Windows x64 (signed by their
                  publishers), unless --no-installers (then the server must have them; see INSTALL.md)
    lib/          the libraries' Windows builds, trimmed (trim_site.py); every .py of them is in
                  lib/python-sources.txt (libpack.py), the rest (.pyd, .dll, data) as files
    backend/      the application (Python sources, migrations);  db/schema.sql
    web/          the built frontend (served by the application itself: no IIS / nginx)
    launch.py, libpack.py, install.ps1, uninstall.ps1, INSTALL.md
"""

from __future__ import annotations

import argparse
import hashlib
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
sys.path.insert(0, str(HERE))
import libpack  # noqa: E402
import trim_site  # noqa: E402

PYTHON_VERSION = "3.12.10"  # the last 3.12 release with Windows installers; the wheels are cp312
PYTHON_URL = f"https://www.python.org/ftp/python/{PYTHON_VERSION}/python-{PYTHON_VERSION}-amd64.exe"
POSTGRES_URL = "https://get.enterprisedb.com/postgresql/postgresql-16.16-1-windows-x64.exe"

MAX_FILES = 1000
MAX_BYTES = 10 * 1024**3
IGNORE = shutil.ignore_patterns("__pycache__", "*.pyc", ".pytest_cache")


def run(cmd: list[str], cwd: Path | None = None) -> None:
    print("+", " ".join(cmd), flush=True)
    subprocess.run(cmd, cwd=cwd, check=True)


def fetch(url: str, cache: Path) -> Path:
    target = cache / url.rsplit("/", 1)[1]
    if not target.exists():
        print(f"downloading {url}", flush=True)
        tmp = target.with_suffix(".part")
        with urllib.request.urlopen(url) as r, tmp.open("wb") as f:  # noqa: S310 (fixed https URLs)
            shutil.copyfileobj(r, f)
        tmp.rename(target)
    return target


def build_frontend(out: Path, skip_build: bool) -> None:
    front = REPO / "frontend"
    if not skip_build:
        run(["npm", "ci"], cwd=front)
        run(["npm", "run", "build"], cwd=front)
    shutil.copytree(front / "dist", out / "web", ignore=shutil.ignore_patterns("*.woff", "*.map"))


def build_lib(out: Path, cache: Path) -> None:
    wheels = cache / "wheels"
    wheels.mkdir(parents=True, exist_ok=True)
    platform = ["--platform", "win_amd64", "--python-version", "3.12", "--implementation", "cp",
                "--only-binary=:all:", "--no-deps"]
    req = str(HERE / "requirements-windows.txt")
    run([sys.executable, "-m", "pip", "download", "--quiet", *platform, "-r", req, "-d", str(wheels)])
    site = out / "lib"
    run([sys.executable, "-m", "pip", "install", "--quiet", *platform, "--no-compile", "--no-index",
         "--find-links", str(wheels), "--target", str(site), "-r", req])
    removed, _ = trim_site.trim(site)
    trim_site.add_pandas_stub(site)
    n = libpack.pack(site, site / "python-sources.txt")
    print(f"lib: removed {removed} files, packed {n} Python sources into lib/python-sources.txt")


def copy_app(out: Path) -> None:
    back = out / "backend"
    back.mkdir()
    shutil.copytree(REPO / "backend" / "app", back / "app", ignore=IGNORE)
    shutil.copytree(REPO / "backend" / "alembic", back / "alembic", ignore=IGNORE)
    shutil.copy(REPO / "backend" / "alembic.ini", back)
    (out / "db").mkdir()
    shutil.copy(REPO / "db" / "schema.sql", out / "db")
    for name in ("launch.py", "libpack.py", "install.ps1", "uninstall.ps1", "INSTALL.md"):
        shutil.copy(HERE / name, out)


def manifest(out: Path) -> tuple[int, int]:
    files = sorted(p for p in out.rglob("*") if p.is_file())
    lines = ["# MABAT Windows bundle: every file, its size and SHA-256", ""]
    total = 0
    for p in files:
        data = p.read_bytes()
        total += len(data)
        lines.append(f"{hashlib.sha256(data).hexdigest()}  {len(data):>11}  {p.relative_to(out).as_posix()}")
    (out / "MANIFEST.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
    return len(files) + 1, total


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", type=Path, default=HERE / "build" / "MABAT")
    ap.add_argument("--cache", type=Path, default=HERE / "build" / "cache", help="downloads (wheels, installers)")
    ap.add_argument("--no-installers", action="store_true",
                    help="leave out the Python and PostgreSQL installers (the server already has them)")
    ap.add_argument("--python-installer", type=Path, help="a local python-3.12.x-amd64.exe instead of downloading")
    ap.add_argument("--postgres-installer", type=Path, help="a local postgresql-16.x-windows-x64.exe")
    ap.add_argument("--postgres-url", default=POSTGRES_URL, help="where to download the PostgreSQL installer")
    ap.add_argument("--skip-frontend-build", action="store_true", help="use frontend/dist as it is")
    args = ap.parse_args()

    out = args.out.resolve()
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    args.cache.mkdir(parents=True, exist_ok=True)

    build_frontend(out, args.skip_frontend_build)
    build_lib(out, args.cache.resolve())
    copy_app(out)
    if not args.no_installers:
        inst = out / "installers"
        inst.mkdir()
        shutil.copy(args.python_installer or fetch(PYTHON_URL, args.cache), inst)
        shutil.copy(args.postgres_installer or fetch(args.postgres_url, args.cache), inst)

    count, size = manifest(out)
    print(f"\nbundle: {out}\nfiles: {count} (limit {MAX_FILES})\nsize: {size / 1024**2:.1f} MB (limit 10 GB)")
    if count > MAX_FILES or size > MAX_BYTES:
        sys.exit("The bundle is over the transfer limits.")


if __name__ == "__main__":
    main()
