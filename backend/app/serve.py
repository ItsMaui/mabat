"""Production entry point without Docker (the Windows server, spec: deploy/windows):

    python -m app.serve                      # migrate, then serve the API and the built frontend
    python -m app.serve --migrate-only       # used by the installer
    python -m app.serve --create-admin       # on an empty database: the admin user (password from
                                             # MABAT_ADMIN_PASSWORD), shift schemes, order template

Settings come from the environment or a `.env` file next to the working directory (app/config.py).
"""
import argparse
import logging
import logging.config
import os
import sys
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent  # backend/ (alembic.ini, alembic/)


def migrate(own_logging: bool = False) -> None:
    from alembic import command
    from alembic.config import Config

    cfg = Config(str(BASE / "alembic.ini"))
    cfg.set_main_option("script_location", str(BASE / "alembic"))
    if own_logging:
        cfg.attributes["configure_logger"] = False
    command.upgrade(cfg, "head")


def create_admin() -> bool:
    """True when the admin was created; False when the database already has users."""
    from app.bootstrap import create_base, has_users
    from app.db import SessionLocal

    password = os.environ.get("MABAT_ADMIN_PASSWORD", "")
    with SessionLocal() as session, session.begin():
        if has_users(session):
            return False
        if len(password) < 6:
            sys.exit("MABAT_ADMIN_PASSWORD: at least 6 characters are needed for the first admin.")
        create_base(session, password)
    return True


def setup_logging(log_dir: str | None) -> dict | None:
    """Rotating files in log_dir (10 x 5 MB) for the app and uvicorn; None keeps uvicorn's console logging."""
    if not log_dir:
        return None
    Path(log_dir).mkdir(parents=True, exist_ok=True)
    handler = {
        "class": "logging.handlers.RotatingFileHandler",
        "filename": str(Path(log_dir) / "mabat.log"),
        "maxBytes": 5 * 1024 * 1024,
        "backupCount": 10,
        "encoding": "utf-8",
        "formatter": "plain",
    }
    return {
        "version": 1,
        "disable_existing_loggers": False,
        "formatters": {"plain": {"format": "%(asctime)s %(levelname)s %(name)s: %(message)s"}},
        "handlers": {"file": handler},
        "root": {"level": "INFO", "handlers": ["file"]},
        "loggers": {
            "uvicorn": {"level": "INFO", "handlers": ["file"], "propagate": False},
            "uvicorn.error": {"level": "INFO", "handlers": ["file"], "propagate": False},
            "uvicorn.access": {"level": "WARNING", "handlers": ["file"], "propagate": False},
            "sqlalchemy.engine": {"level": "WARNING"},
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--migrate-only", action="store_true", help="apply the database migrations and exit")
    parser.add_argument("--create-admin", action="store_true",
                        help="on an empty database, create the admin (MABAT_ADMIN_PASSWORD) and exit")
    args = parser.parse_args()

    from app.config import settings

    log_config = setup_logging(settings.log_dir)
    if log_config:
        logging.config.dictConfig(log_config)
    migrate(own_logging=bool(log_config))
    if args.migrate_only:
        return
    if args.create_admin:
        print("Admin created." if create_admin() else "The database already has users; nothing changed.")
        return

    import uvicorn

    uvicorn.run(
        "app.main:app",
        host=settings.host,
        port=settings.port,
        workers=1,  # the scheduler thread runs in the process; one process is enough for an operations center
        ssl_certfile=settings.ssl_certfile,
        ssl_keyfile=settings.ssl_keyfile,
        log_config=log_config or uvicorn.config.LOGGING_CONFIG,
        proxy_headers=False,
    )


if __name__ == "__main__":
    main()
