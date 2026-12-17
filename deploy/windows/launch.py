"""Start MABAT from the Windows bundle (the Scheduled Task runs this: python.exe -I launch.py).

    launch.py                    serve, and start again after a failure (database not up yet at boot, ...)
    launch.py --create-admin     the installer: migrate, then on an empty database the admin user
    launch.py --migrate-only     migrate and exit

The libraries come from lib/ (extension modules, DLLs, data) and lib/python-sources.txt (all their Python
sources in one file, see libpack.py); the application from backend/. Settings from .env in the working folder.
"""

import logging
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))

import libpack  # noqa: E402

libpack.install(ROOT / "lib", ROOT / "lib" / "python-sources.txt")
sys.path.insert(0, str(ROOT / "backend"))

RETRY_SECONDS = 15


def main() -> None:
    from app import serve

    if len(sys.argv) > 1:  # one-off commands
        serve.main()
        return
    while True:
        try:
            serve.main()
            return  # stopped normally
        except SystemExit as e:
            if e.code in (None, 0):
                return
            logging.getLogger("mabat").error("server exited (%s); starting again in %ss", e.code, RETRY_SECONDS)
        except Exception:
            logging.getLogger("mabat").exception("server failed; starting again in %ss", RETRY_SECONDS)
        time.sleep(RETRY_SECONDS)


if __name__ == "__main__":
    main()
