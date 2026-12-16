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


settings = Settings()
TZ = ZoneInfo(settings.timezone)
