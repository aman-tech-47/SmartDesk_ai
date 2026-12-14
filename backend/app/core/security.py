from datetime import UTC, datetime, timedelta
import hashlib
import secrets
from typing import Any
from urllib.parse import urlparse
from uuid import UUID

from fastapi import HTTPException, Request, Response, status
import jwt
from pwdlib import PasswordHash

from app.core.config import get_settings

password_hash = PasswordHash.recommended()
ALGORITHM = "HS256"
REFRESH_COOKIE_PATH = "/api/v1/auth"


def hash_password(plain_password: str) -> str:
    """Hash a plaintext password using Argon2."""
    return password_hash.hash(plain_password)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify a plaintext password against its stored hash."""
    return password_hash.verify(plain_password, hashed_password)


def create_access_token(subject: str | UUID, expires_minutes: int | None = None) -> str:
    """Create a signed JWT access token for the given user subject."""
    settings = get_settings()
    expire_delta = timedelta(
        minutes=expires_minutes
        if expires_minutes is not None
        else settings.ACCESS_TOKEN_EXPIRE_MINUTES
    )
    now = datetime.now(UTC)
    payload: dict[str, Any] = {
        "sub": str(subject),
        "iat": now,
        "exp": now + expire_delta,
    }
    return jwt.encode(payload, settings.SECRET_KEY, algorithm=ALGORITHM)


def decode_access_token(token: str) -> dict[str, Any] | None:
    """Decode and validate a JWT access token, returning None if invalid or expired."""
    settings = get_settings()
    try:
        return jwt.decode(token, settings.SECRET_KEY, algorithms=[ALGORITHM])
    except jwt.PyJWTError:
        return None


def generate_refresh_token() -> str:
    """Generate a high-entropy opaque refresh token secret."""
    return secrets.token_urlsafe(48)


def hash_refresh_token(raw_token: str) -> str:
    """Return a SHA-256 hex digest for storing tokens without plaintext persistence."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def generate_action_token() -> str:
    """Generate a cryptographically random URL-safe verification or reset token."""
    return secrets.token_urlsafe(32)


def hash_action_token(raw_token: str) -> str:
    """Hash a single-use action token with SHA-256 for safe database lookup."""
    return hash_refresh_token(raw_token)
    """Compute a deterministic SHA-256 hex digest for DB storage."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def set_refresh_cookie(
    response: Response, raw_token: str, expires_at: datetime
) -> None:
    """Attach the HttpOnly refresh token cookie scoped to auth endpoints."""
    settings = get_settings()
    max_age = max(0, int((expires_at - datetime.now(UTC)).total_seconds()))
    response.set_cookie(
        key=settings.REFRESH_COOKIE_NAME,
        value=raw_token,
        max_age=max_age,
        expires=expires_at,
        path=REFRESH_COOKIE_PATH,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
    )


def clear_refresh_cookie(response: Response) -> None:
    """Remove the HttpOnly refresh token cookie from the browser."""
    settings = get_settings()
    response.delete_cookie(
        key=settings.REFRESH_COOKIE_NAME,
        path=REFRESH_COOKIE_PATH,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
    )


def _extract_origin(url_value: str) -> str | None:
    parsed = urlparse(url_value.strip())
    if not parsed.scheme or not parsed.netloc:
        return None
    return f"{parsed.scheme}://{parsed.netloc}".rstrip("/")


def verify_cookie_csrf_origin(request: Request) -> None:
    """Reject cross-site browser requests from untrusted origins."""
    settings = get_settings()
    allowed = {origin.rstrip("/") for origin in settings.CORS_ORIGINS}
    base_origin = _extract_origin(str(request.base_url))
    if base_origin:
        allowed.add(base_origin)

    origin = request.headers.get("origin")
    if origin:
        normalized = _extract_origin(origin)
        if not normalized or normalized not in allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Untrusted request origin.",
            )
        return

    referer = request.headers.get("referer")
    if referer:
        normalized = _extract_origin(referer)
        if not normalized or normalized not in allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Untrusted request referer.",
            )
