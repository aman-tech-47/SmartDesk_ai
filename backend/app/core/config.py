from functools import lru_cache
from typing import Annotated, Literal

from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings loaded from environment variables and `.env`."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    APP_NAME: str = "SmartDesk API"
    APP_ENV: str = "development"
    LOG_LEVEL: str = "INFO"

    DATABASE_URL: str = "sqlite:///./smartdesk_dev.db"
    SECRET_KEY: str = "dev-only-secret-key-change-before-production"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 5
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7
    ABSOLUTE_SESSION_EXPIRE_DAYS: int = 30

    REFRESH_COOKIE_NAME: str = "smartdesk_refresh_token"
    COOKIE_SECURE: bool | None = None
    COOKIE_SAMESITE: Literal["lax", "strict", "none"] | None = None

    FRONTEND_URL: str = "http://localhost:5173"

    GOOGLE_CLIENT_ID: str = ""
    GOOGLE_AUTH_RATE_LIMIT_MAX_REQUESTS: int = 20
    GOOGLE_AUTH_RATE_LIMIT_WINDOW_SECONDS: int = 300

    EMAIL_ENABLED: bool = False
    EMAIL_PROVIDER: Literal["smtp", "brevo"] = "smtp"
    BREVO_API_KEY: str = ""
    SMTP_HOST: str = "smtp.gmail.com"
    SMTP_PORT: int = 587
    SMTP_USERNAME: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM_EMAIL: str = ""
    SMTP_FROM_NAME: str = "Workspace Notifications"
    SMTP_USE_TLS: bool = True
    SMTP_TIMEOUT_SECONDS: int = 10

    EMAIL_VERIFICATION_EXPIRE_MINUTES: int = 30
    PASSWORD_RESET_EXPIRE_MINUTES: int = 30
    RATE_LIMIT_ENABLED: bool = True
    EMAIL_RATE_LIMIT_MAX_REQUESTS: int = 3
    EMAIL_RATE_LIMIT_WINDOW_SECONDS: int = 300
    TASK_REMINDER_MINUTES: int = 60
    PROJECT_REMINDER_HOURS: int = 24
    EVENT_REMINDER_MINUTES: int = 60
    EMAIL_WORKER_ENABLED: bool = True
    EMAIL_WORKER_POLL_SECONDS: int = 15
    EMAIL_MAX_ATTEMPTS: int = 5

    CORS_ORIGINS: Annotated[list[str], NoDecode] = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ]

    @field_validator("EMAIL_PROVIDER", mode="before")
    @classmethod
    def normalize_email_provider(cls, value: str) -> str:
        """Normalize provider name before Literal validation."""
        if isinstance(value, str):
            return value.strip().lower()
        return value

    @field_validator("FRONTEND_URL", mode="before")
    @classmethod
    def normalize_frontend_url(cls, value: str) -> str:
        """Trim trailing slashes so generated links join cleanly."""
        if isinstance(value, str):
            cleaned = value.strip().rstrip("/")
            return cleaned or "http://localhost:5173"
        return value

    @field_validator("SMTP_PORT")
    @classmethod
    def validate_smtp_port(cls, value: int) -> int:
        if not 1 <= value <= 65535:
            raise ValueError("SMTP_PORT must be between 1 and 65535.")
        return value

    @field_validator("SMTP_TIMEOUT_SECONDS")
    @classmethod
    def validate_smtp_timeout(cls, value: int) -> int:
        if value < 1:
            raise ValueError("SMTP_TIMEOUT_SECONDS must be at least 1.")
        return value

    @field_validator("DATABASE_URL", mode="before")
    @classmethod
    def normalize_database_url(cls, value: str) -> str:
        """Ensure PostgreSQL URLs use the psycopg v3 SQLAlchemy driver."""
        if isinstance(value, str):
            if value.startswith("postgres://"):
                return value.replace("postgres://", "postgresql+psycopg://", 1)
            if value.startswith("postgresql://"):
                return value.replace("postgresql://", "postgresql+psycopg://", 1)
        return value

    @field_validator("CORS_ORIGINS", mode="before")
    @classmethod
    def parse_cors_origins(cls, value: str | list[str]) -> list[str]:
        if isinstance(value, str):
            return [origin.strip() for origin in value.split(",") if origin.strip()]
        return value

    @model_validator(mode="after")
    def validate_production_settings(self):
        """Prevent unsafe development defaults in production."""
        if self.is_production:
            if self.SECRET_KEY == "dev-only-secret-key-change-before-production":
                raise ValueError("A production SECRET_KEY must be configured.")

            if not self.DATABASE_URL.startswith("postgresql+psycopg://"):
                raise ValueError("Production must use a PostgreSQL database.")

            if not self.CORS_ORIGINS:
                raise ValueError("Production CORS_ORIGINS must be configured.")

        if self.cookie_samesite == "none" and not self.cookie_secure:
            raise ValueError("COOKIE_SAMESITE='none' requires COOKIE_SECURE=True.")

        return self

    @property
    def is_production(self) -> bool:
        return self.APP_ENV.lower() == "production"

    @property
    def cookie_secure(self) -> bool:
        if self.COOKIE_SECURE is not None:
            return self.COOKIE_SECURE
        return self.is_production

    @property
    def cookie_samesite(self) -> Literal["lax", "strict", "none"]:
        if self.COOKIE_SAMESITE is not None:
            return self.COOKIE_SAMESITE
        return "none" if self.is_production else "lax"

    @property
    def effective_smtp_from_email(self) -> str:
        return self.SMTP_FROM_EMAIL.strip() or self.SMTP_USERNAME.strip()

    @property
    def is_smtp_configured(self) -> bool:
        return bool(
            self.SMTP_HOST.strip()
            and self.SMTP_PORT > 0
            and self.SMTP_USERNAME.strip()
            and self.SMTP_PASSWORD.strip()
            and self.effective_smtp_from_email
        )

    @property
    def is_brevo_configured(self) -> bool:
        return bool(self.BREVO_API_KEY.strip() and self.effective_smtp_from_email)


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings instance."""
    return Settings()
