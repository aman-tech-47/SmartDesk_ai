from datetime import UTC, datetime, timedelta
from uuid import UUID

import jwt
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from google.auth.exceptions import GoogleAuthError, TransportError
from google.oauth2 import id_token
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.rate_limit import email_rate_limiter
from app.core.security import decode_access_token, verify_password
from app.models.refresh_session import RefreshSession
from app.models.user import User
from app.models.user_identity import GOOGLE_PROVIDER, UserIdentity
from app.services import google_auth

TEST_CLIENT_ID = "test-google-client-id.apps.googleusercontent.com"


def _google_claims(**overrides):
    now = datetime.now(UTC)
    claims = {
        "iss": "https://accounts.google.com",
        "aud": TEST_CLIENT_ID,
        "sub": "google-sub-123",
        "email": "google.user@example.com",
        "email_verified": True,
        "name": "Google User",
        "picture": "https://lh3.googleusercontent.com/a/test",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=1)).timestamp()),
    }
    claims.update(overrides)
    return claims


@pytest.fixture(autouse=True)
def google_settings(monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "GOOGLE_CLIENT_ID", TEST_CLIENT_ID)
    monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)
    monkeypatch.setattr(settings, "GOOGLE_AUTH_RATE_LIMIT_MAX_REQUESTS", 100)
    monkeypatch.setattr(settings, "GOOGLE_AUTH_RATE_LIMIT_WINDOW_SECONDS", 300)
    email_rate_limiter.clear()


def _mock_google(monkeypatch, **overrides):
    calls: list[dict] = []

    def fake_verify(token, request, audience=None):
        calls.append({"token": token, "request": request, "audience": audience})
        return _google_claims(**overrides)

    monkeypatch.setattr(id_token, "verify_oauth2_token", fake_verify)
    return calls


def _mock_google_error(monkeypatch, error: Exception):
    def fake_verify(token, request, audience=None):
        raise error

    monkeypatch.setattr(id_token, "verify_oauth2_token", fake_verify)


def _google_login(client: TestClient, credential: str = "valid-id-token"):
    return client.post("/api/v1/auth/google", json={"credential": credential})


def test_verify_google_id_token_uses_audience_and_normalizes_profile(
    monkeypatch,
) -> None:
    calls = _mock_google(
        monkeypatch,
        email="Google.User@Example.com",
        name="  Google User  ",
    )

    claims = google_auth.verify_google_id_token("  google-token  ")

    assert len(calls) == 1
    assert calls[0]["token"] == "google-token"
    assert calls[0]["audience"] == TEST_CLIENT_ID
    assert callable(calls[0]["request"])
    assert claims.subject == "google-sub-123"
    assert claims.email == "google.user@example.com"
    assert claims.full_name == "Google User"
    assert claims.avatar_url == "https://lh3.googleusercontent.com/a/test"


@pytest.mark.parametrize(
    "error",
    [
        ValueError("Malformed token"),
        ValueError("Token expired"),
        jwt.InvalidAudienceError("Wrong audience"),
        jwt.InvalidSignatureError("Invalid signature"),
        GoogleAuthError("Wrong issuer"),
    ],
)
def test_verify_google_id_token_rejects_invalid_tokens(monkeypatch, error) -> None:
    _mock_google_error(monkeypatch, error)

    with pytest.raises(HTTPException) as exc_info:
        google_auth.verify_google_id_token("bad-token")

    assert exc_info.value.status_code == 401
    assert exc_info.value.detail == "Invalid Google credential."


def test_verify_google_id_token_maps_network_errors_to_503(monkeypatch) -> None:
    _mock_google_error(monkeypatch, TransportError("network down"))

    with pytest.raises(HTTPException) as exc_info:
        google_auth.verify_google_id_token("token")

    assert exc_info.value.status_code == 503


@pytest.mark.parametrize(
    "overrides",
    [
        {"email_verified": False},
        {"email_verified": "true"},
        {"sub": ""},
        {"sub": None},
        {"sub": "   "},
        {"email": ""},
        {"email": None},
        {"exp": int(datetime.now(UTC).timestamp()) - 10},
    ],
)
def test_verify_google_id_token_rejects_untrusted_claims(
    monkeypatch, overrides
) -> None:
    _mock_google(monkeypatch, **overrides)

    with pytest.raises(HTTPException) as exc_info:
        google_auth.verify_google_id_token("token")

    assert exc_info.value.status_code == 401


def test_verify_google_id_token_requires_expiry(monkeypatch) -> None:
    claims = _google_claims()
    claims.pop("exp")

    def fake_verify(token, request, audience=None):
        return claims

    monkeypatch.setattr(id_token, "verify_oauth2_token", fake_verify)

    with pytest.raises(HTTPException) as exc_info:
        google_auth.verify_google_id_token("token")

    assert exc_info.value.status_code == 401


def test_verify_google_id_token_requires_configuration(monkeypatch) -> None:
    settings = get_settings()
    monkeypatch.setattr(settings, "GOOGLE_CLIENT_ID", "")

    with pytest.raises(HTTPException) as exc_info:
        google_auth.verify_google_id_token("token")

    assert exc_info.value.status_code == 503


def test_google_endpoint_rejects_invalid_credential_and_empty_payload(
    client: TestClient, monkeypatch
) -> None:
    _mock_google_error(monkeypatch, ValueError("Token expired"))

    invalid = _google_login(client)
    assert invalid.status_code == 401
    assert invalid.json()["detail"] == "Invalid Google credential."

    empty = _google_login(client, "   ")
    assert empty.status_code == 422

    missing = client.post("/api/v1/auth/google", json={})
    assert missing.status_code == 422


def test_new_google_user_registration_issues_normal_jwt_and_refresh_session(
    client: TestClient, db_session: Session, monkeypatch
) -> None:
    _mock_google(monkeypatch)
    settings = get_settings()

    response = _google_login(client, "valid-id-token")
    assert response.status_code == 200
    payload = response.json()
    assert payload["token_type"] == "bearer"
    assert payload["user"]["email"] == "google.user@example.com"
    assert payload["user"]["full_name"] == "Google User"
    assert payload["user"]["is_email_verified"] is True
    assert payload["user"]["is_active"] is True

    claims = decode_access_token(payload["access_token"])
    assert claims is not None
    assert claims["sub"] == payload["user"]["id"]
    assert claims["exp"] - claims["iat"] == 5 * 60

    set_cookie = response.headers.get("set-cookie", "")
    assert "HttpOnly" in set_cookie
    assert "Path=/api/v1/auth" in set_cookie
    first_refresh = client.cookies.get(settings.REFRESH_COOKIE_NAME)
    assert first_refresh is not None

    user = db_session.scalar(select(User).where(User.email == "google.user@example.com"))
    assert user is not None
    assert user.is_email_verified is True
    assert user.email_verified_at is not None
    assert verify_password("random-password", user.password_hash) is False

    identity = db_session.scalar(
        select(UserIdentity).where(UserIdentity.user_id == user.id)
    )
    assert identity is not None
    assert identity.provider == GOOGLE_PROVIDER
    assert identity.provider_subject == "google-sub-123"
    assert identity.provider_email == "google.user@example.com"
    assert identity.provider_name == "Google User"
    assert identity.avatar_url == "https://lh3.googleusercontent.com/a/test"

    me = client.get(
        "/api/v1/users/me",
        headers={"Authorization": f"Bearer {payload['access_token']}"},
    )
    assert me.status_code == 200
    assert me.json()["email"] == "google.user@example.com"

    refresh = client.post(
        "/api/v1/auth/refresh", headers={"Origin": "http://localhost:5173"}
    )
    assert refresh.status_code == 200
    second_refresh = refresh.cookies.get(settings.REFRESH_COOKIE_NAME)
    assert second_refresh is not None
    assert second_refresh != first_refresh

    logout = client.post(
        "/api/v1/auth/logout", headers={"Origin": "http://localhost:5173"}
    )
    assert logout.status_code == 204
    client.cookies.set(settings.REFRESH_COOKIE_NAME, second_refresh)
    assert client.post("/api/v1/auth/refresh").status_code == 401


def test_existing_google_user_login_reuses_account_without_duplicates(
    client: TestClient, db_session: Session, monkeypatch
) -> None:
    _mock_google(monkeypatch)

    first = _google_login(client)
    second = _google_login(client)

    assert first.status_code == 200
    assert second.status_code == 200
    assert first.json()["user"]["id"] == second.json()["user"]["id"]
    assert db_session.scalar(select(func.count(User.id))) == 1
    assert db_session.scalar(select(func.count(UserIdentity.id))) == 1
    assert db_session.scalar(select(func.count(RefreshSession.id))) == 2

    identity = db_session.scalar(select(UserIdentity))
    assert identity is not None
    assert identity.provider_subject == "google-sub-123"


def test_existing_password_account_is_not_auto_linked(
    client: TestClient, db_session: Session, monkeypatch
) -> None:
    _mock_google(monkeypatch)
    _mock_google_error(monkeypatch, ValueError("unused"))

    # Create a verified password account directly through the existing flow.
    reg = client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Password User",
            "email": "google.user@example.com",
            "password": "StrongPass123!",
        },
    )
    assert reg.status_code == 201
    from app.services.email import InMemoryEmailProvider, get_email_provider

    provider = get_email_provider()
    assert isinstance(provider, InMemoryEmailProvider)
    token = None
    for msg in reversed(provider.sent_messages):
        if msg.recipient == "google.user@example.com":
            for line in msg.text_body.splitlines():
                if "token=" in line:
                    token = line.split("token=")[-1].strip()
                    break
            if token:
                break
    assert token is not None
    assert client.post("/api/v1/auth/verify-email", json={"token": token}).status_code == 200
    login = client.post(
        "/api/v1/auth/login",
        json={"email": "google.user@example.com", "password": "StrongPass123!"},
    )
    assert login.status_code == 200

    # Same email from Google must not auto-link.
    _mock_google(monkeypatch, sub="google-sub-attacker")
    conflict = _google_login(client)
    assert conflict.status_code == 409
    assert "password" in conflict.json()["detail"].lower()
    assert db_session.scalar(select(func.count(User.id))) == 1
    assert db_session.scalar(select(func.count(UserIdentity.id))) == 0

    # The existing password login still works.
    password_login = client.post(
        "/api/v1/auth/login",
        json={"email": "google.user@example.com", "password": "StrongPass123!"},
    )
    assert password_login.status_code == 200


def test_authenticated_user_can_safely_link_google_account(
    client: TestClient, db_session: Session, monkeypatch
) -> None:
    # Create password user through registration flow.
    client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Link User",
            "email": "link.user@example.com",
            "password": "StrongPass123!",
        },
    )
    from app.services.email import InMemoryEmailProvider, get_email_provider

    provider = get_email_provider()
    assert isinstance(provider, InMemoryEmailProvider)
    token = None
    for msg in reversed(provider.sent_messages):
        if msg.recipient == "link.user@example.com":
            for line in msg.text_body.splitlines():
                if "token=" in line:
                    token = line.split("token=")[-1].strip()
                    break
            if token:
                break
    assert token is not None
    assert client.post("/api/v1/auth/verify-email", json={"token": token}).status_code == 200
    login = client.post(
        "/api/v1/auth/login",
        json={"email": "link.user@example.com", "password": "StrongPass123!"},
    )
    assert login.status_code == 200
    access_token = login.json()["access_token"]

    _mock_google(
        monkeypatch,
        sub="google-sub-link",
        email="link.user@example.com",
        name="Link User Google",
    )

    # Email mismatch is rejected.
    _mock_google(monkeypatch, sub="google-sub-other", email="other@example.com")
    mismatch = client.post(
        "/api/v1/auth/google/link",
        json={"credential": "token"},
        headers={"Authorization": f"Bearer {access_token}"},
    )
    assert mismatch.status_code == 409

    _mock_google(
        monkeypatch,
        sub="google-sub-link",
        email="link.user@example.com",
        name="Link User Google",
    )
    linked = client.post(
        "/api/v1/auth/google/link",
        json={"credential": "token"},
        headers={"Authorization": f"Bearer {access_token}"},
    )
    assert linked.status_code == 200
    assert db_session.scalar(select(func.count(UserIdentity.id))) == 1

    google_login = _google_login(client)
    assert google_login.status_code == 200
    assert google_login.json()["user"]["id"] == login.json()["user"]["id"]
    assert db_session.scalar(select(func.count(User.id))) == 1

    # Re-linking the same Google account is idempotent.
    again = client.post(
        "/api/v1/auth/google/link",
        json={"credential": "token"},
        headers={"Authorization": f"Bearer {access_token}"},
    )
    assert again.status_code == 200


def test_linking_google_account_already_owned_by_another_user_is_rejected(
    client: TestClient, db_session: Session, monkeypatch
) -> None:
    _mock_google(
        monkeypatch,
        sub="google-sub-first",
        email="first@example.com",
        name="First User",
    )
    first = _google_login(client)
    assert first.status_code == 201 or first.status_code == 200

    # Create a second user through Google, then try to link a different Google
    # subject that already belongs to the first user.
    _mock_google(
        monkeypatch,
        sub="google-sub-second",
        email="second@example.com",
        name="Second User",
    )
    second = _google_login(client)
    assert second.status_code == 200
    second_token = second.json()["access_token"]

    _mock_google(
        monkeypatch,
        sub="google-sub-first",
        email="second@example.com",
        name="First User",
    )
    conflict = client.post(
        "/api/v1/auth/google/link",
        json={"credential": "token"},
        headers={"Authorization": f"Bearer {second_token}"},
    )
    assert conflict.status_code == 409
    assert db_session.scalar(select(func.count(UserIdentity.id))) == 2


def test_inactive_google_user_is_rejected(
    client: TestClient, db_session: Session, monkeypatch
) -> None:
    _mock_google(monkeypatch)
    first = _google_login(client)
    assert first.status_code == 200
    user = db_session.scalar(select(User))
    assert user is not None
    user.is_active = False
    db_session.add(user)
    db_session.commit()

    blocked = _google_login(client)
    assert blocked.status_code == 403
    assert "deactivated" in blocked.json()["detail"].lower()


def test_google_login_ignores_frontend_supplied_profile_fields(
    client: TestClient, monkeypatch
) -> None:
    _mock_google(
        monkeypatch,
        sub="google-sub-real",
        email="real@example.com",
        name="Real Google Name",
    )

    response = client.post(
        "/api/v1/auth/google",
        json={
            "credential": "valid-id-token",
            "email": "attacker@example.com",
            "full_name": "Frontend Fake",
            "sub": "fake-sub",
        },
    )
    assert response.status_code == 200
    assert response.json()["user"]["email"] == "real@example.com"
    assert response.json()["user"]["full_name"] == "Real Google Name"


def test_google_user_can_use_workspace_rbac(
    client: TestClient, monkeypatch
) -> None:
    _mock_google(
        monkeypatch,
        sub="google-sub-owner",
        email="owner@example.com",
        name="Owner User",
    )
    owner_login = _google_login(client)
    owner_headers = {
        "Authorization": f"Bearer {owner_login.json()['access_token']}"
    }

    created = client.post(
        "/api/v1/workspaces",
        json={"name": "Google Workspace"},
        headers=owner_headers,
    )
    assert created.status_code == 201
    workspace_id = created.json()["id"]
    assert created.json()["role"] == "owner"

    _mock_google(
        monkeypatch,
        sub="google-sub-other",
        email="other@example.com",
        name="Other User",
    )
    other_login = _google_login(client)
    other_headers = {
        "Authorization": f"Bearer {other_login.json()['access_token']}"
    }

    denied = client.get(f"/api/v1/workspaces/{workspace_id}", headers=other_headers)
    assert denied.status_code == 403


def test_google_login_rate_limit_returns_429(
    client: TestClient, monkeypatch
) -> None:
    settings = get_settings()
    monkeypatch.setattr(settings, "GOOGLE_AUTH_RATE_LIMIT_MAX_REQUESTS", 1)
    _mock_google(monkeypatch)

    first = _google_login(client)
    assert first.status_code == 200
    second = _google_login(client)
    assert second.status_code == 429
