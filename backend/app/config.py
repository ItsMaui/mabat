from zoneinfo import ZoneInfo

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "postgresql+psycopg://mabat:mabat@localhost:5432/mabat"
    jwt_secret: str = "dev-only-change-me"
    jwt_ttl_hours: int = 14
    cookie_name: str = "mabat_session"
    cookie_secure: bool = False  # set True when served over HTTPS
    timezone: str = "Asia/Jerusalem"
    scheduler_enabled: bool = True  # handover job (drafts / skip); tests turn it off
    data_dir: str = "./data"  # uploaded files (photos); a docker volume in production
    backup_dir: str | None = None  # default DATA_DIR/backups; better a separate disk or mount
    backups_enabled: bool = True  # the daily automatic backup (part of the scheduler)
    # Serving without Docker / nginx (python -m app.serve, e.g. the Windows server)
    host: str = "0.0.0.0"
    port: int = 8000
    static_dir: str | None = None  # the built frontend (index.html + assets); served by the API when set
    ssl_certfile: str | None = None  # HTTPS when both are set (then also COOKIE_SECURE=true)
    ssl_keyfile: str | None = None
    log_dir: str | None = None  # rotating log files; default: console only


settings = Settings()
TZ = ZoneInfo(settings.timezone)
