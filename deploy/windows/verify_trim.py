"""Check the bundle's library rules on Linux: trim + pack a Linux site, then run the test suite against it.

The Windows wheels hold the same Python sources as the Linux ones, so if every test passes when the libraries
come only from the trimmed, packed site (python -S: no other site-packages), the bundle has what MABAT imports.

Usage (needs a PostgreSQL for the tests, as for the normal test run):
    python verify_trim.py <work dir> <dir with pytest + httpx installed>
It installs the Linux wheels of requirements-windows.txt into <work dir>/site.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
BACKEND = HERE.parent.parent / "backend"

sys.path.insert(0, str(HERE))
import libpack  # noqa: E402
import trim_site  # noqa: E402


def main() -> None:
    work, testdeps = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
    site = work / "site"
    if site.exists():
        shutil.rmtree(site)
    subprocess.run(
        [sys.executable, "-m", "pip", "install", "--quiet", "--no-deps", "--no-compile", "--target", str(site),
         "-r", str(HERE / "requirements-windows.txt")],
        check=True,
    )
    removed, kept = trim_site.trim(site)
    trim_site.add_pandas_stub(site)
    n = libpack.pack(site, work / "libs.pack")
    on_disk = sum(1 for p in site.rglob("*") if p.is_file())
    print(f"trim: removed {removed}; packed {n} sources; {on_disk} files left on disk")

    code = (
        "import sys; sys.path.insert(0, %r); import libpack; libpack.install(%r, %r); "
        "sys.path.insert(0, %r); sys.path.insert(1, %r); import pytest; "
        "sys.exit(pytest.main(['-q', '-p', 'no:cacheprovider', %r]))"
        % (str(HERE), str(site), str(work / "libs.pack"), str(BACKEND), str(testdeps), str(BACKEND / "tests"))
    )
    env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1")
    env.pop("PYTHONPATH", None)
    sys.exit(subprocess.run([sys.executable, "-S", "-c", code], cwd=BACKEND, env=env).returncode)


if __name__ == "__main__":
    main()
