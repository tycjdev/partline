from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="PARTLINE_", env_file=".env", extra="ignore")

    database_url: str = "sqlite:///./partline.db"
    data_dir: Path = Path("./data")  # uploaded 3D models live here
    static_dir: Path | None = None  # built frontend, served at /
    cookie_secure: bool = False  # set true when served over HTTPS
    session_days: int = 14
    max_model_mb: int = 200
    # Addresses of the reverse proxies in front of Partline, comma separated. Only these may say
    # who the visitor is (X-Forwarded-For). Empty: nobody may, the connection itself counts.
    trusted_proxies: str = ""
    # Used in links inside emails (invites, quote notices)
    public_url: str = "http://localhost:8080"


@lru_cache
def get_settings() -> Settings:
    return Settings()
