from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
import logging

from fastapi import HTTPException, status
from google.auth.exceptions import GoogleAuthError, TransportError
from google.auth.transport import Response as GoogleTransportResponse
from google.oauth2 import id_token
import httpx
import jwt

from app.core.config import get_settings

logger = logging.getLogger("smartdesk.google_auth")

GOOGLE_ISSUERS = {"accounts.google.com", "https://accounts.google.com"}
GOOGLE_CERTS_TIMEOUT_SECONDS = 10.0


@dataclass(frozen=True)
class GoogleIdentityClaims:
    """Verified Google identity details derived only from the ID token."""

    subject: str
    email: str
    full_name: str | None = None
    avatar_url: str | None = None


class _HttpxResponse(GoogleTransportResponse):
    """Small google-auth transport response backed by httpx."""

    def __init__(self, response: httpx.Response) -> None:
        self._status = response.status_code
        self._headers = {
            key.lower(): value for key, value in response.headers.items()
        }
        self._data = response.content

    @property
    def status(self) -> int:
        return self._status

    @property
    def headers(self) -> Mapping[str, str]:
        return self._headers

    @property
    def data(self) -> bytes:
        return self._data


class _HttpxRequest:
    """google-auth transport request adapter using the existing httpx client."""

    def __call__(
        self,
        url: str,
        method: str = "GET",
        body: bytes | None = None,
        headers: Mapping[str, str] | None = None,
        timeout: float | None = None,
    ) -> _HttpxResponse:
        try:
            response = httpx.request(
                method,
                url,
                content=body,
                headers=dict(headers) if headers else None,
                timeout=(
                    timeout if timeout is not None else GOOGLE_CERTS_TIMEOUT_SECONDS
                ),
            )
        except httpx.HTTPError as exc:
            raise TransportError(exc) from exc
        return _HttpxResponse(response)


def verify_google_id_token(credential: str) -> GoogleIdentityClaims:
    """Verify a Google ID token and return minimal verified identity claims."""
    settings = get_settings()
    client_id = settings.GOOGLE_CLIENT_ID.strip()
    if not client_id:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google sign-in is not configured.",
        )

    cleaned = credential.strip()
    if not cleaned:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Google credential.",
        )

    try:
        payload = id_token.verify_oauth2_token(
            cleaned,
            _HttpxRequest(),
            audience=client_id,
        )
    except TransportError as exc:
        logger.warning(
            "Google certificate fetch failed: %s", type(exc).__name__
        )
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google sign-in is temporarily unavailable. Please try again.",
        ) from exc
    except (ValueError, GoogleAuthError, jwt.PyJWTError) as exc:
        logger.info("Google ID token rejected: %s", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Google credential.",
        ) from exc

    if not isinstance(payload, Mapping):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Google credential.",
        )

    issuer = payload.get("iss")
    if issuer not in GOOGLE_ISSUERS:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Google credential.",
        )

    subject = payload.get("sub")
    if not isinstance(subject, str) or not subject.strip():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Google credential.",
        )

    email = payload.get("email")
    if not isinstance(email, str) or not email.strip():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Google credential.",
        )

    if payload.get("email_verified") is not True:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google account email is not verified.",
        )

    expiry = payload.get("exp")
    if not isinstance(expiry, (int, float)):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Google credential.",
        )
    if datetime.now(UTC).timestamp() >= float(expiry):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Google credential.",
        )

    raw_name = payload.get("name")
    full_name = (
        raw_name.strip()[:120]
        if isinstance(raw_name, str) and raw_name.strip()
        else None
    )
    raw_picture = payload.get("picture")
    avatar_url = (
        raw_picture.strip()[:1024]
        if isinstance(raw_picture, str) and raw_picture.strip()
        else None
    )

    return GoogleIdentityClaims(
        subject=subject.strip()[:255],
        email=email.strip().lower()[:255],
        full_name=full_name,
        avatar_url=avatar_url,
    )
