from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs
from uuid import UUID

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.security import decode_access_token, hash_refresh_token
from app.models.refresh_session import RefreshSession
from app.models.user import User
from app.services.email.provider import InMemoryEmailProvider, get_email_provider


def _verify_captured_email(client: TestClient, email: str) -> None:
    provider = get_email_provider()
    assert isinstance(provider, InMemoryEmailProvider)
    for msg in reversed(provider.sent_messages):
        if msg.recipient == email.strip().lower():
            for line in msg.text_body.splitlines():
                if "token=" in line:
                    token = parse_qs(f"token={line.split('token=')[-1].strip()}")["token"][0]
                    res = client.post("/api/v1/auth/verify-email", json={"token": token})
                    assert res.status_code == 200
                    return
    raise AssertionError(f"Missing verification email for {email}")


def test_refresh_rotation_reuse_detection_and_csrf_origin(
    client: TestClient, db_session: Session
) -> None:
    settings = get_settings()
    assert Settings(_env_file=None).ACCESS_TOKEN_EXPIRE_MINUTES == 5
    reg_res = client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Refresh User",
            "email": "refresh@example.com",
            "password": "StrongPass123!",
        },
    )
    assert reg_res.status_code == 201
    assert "access_token" not in reg_res.json()
    _verify_captured_email(client, "refresh@example.com")

    login_res = client.post(
        "/api/v1/auth/login",
        json={"email": "refresh@example.com", "password": "StrongPass123!"},
    )
    assert login_res.status_code == 200
    reg_data = login_res.json()
    claims = decode_access_token(reg_data["access_token"])
    assert claims is not None
    assert claims["exp"] - claims["iat"] == settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60

    set_cookie_header = login_res.headers.get("set-cookie", "")
    assert "HttpOnly" in set_cookie_header
    assert "Path=/api/v1/auth" in set_cookie_header

    first_refresh_cookie = client.cookies.get(settings.REFRESH_COOKIE_NAME)
    assert first_refresh_cookie is not None

    # Untrusted Origin rejected (403)
    bad_origin = client.post(
        "/api/v1/auth/refresh",
        headers={"Origin": "https://evil.example"},
    )
    assert bad_origin.status_code == 403

    # Trusted Origin succeeds and rotates token
    refresh_res = client.post(
        "/api/v1/auth/refresh",
        headers={"Origin": "http://localhost:5173"},
    )
    assert refresh_res.status_code == 200
    second_refresh_cookie = refresh_res.cookies.get(settings.REFRESH_COOKIE_NAME)
    assert second_refresh_cookie is not None
    assert second_refresh_cookie != first_refresh_cookie

    # Old token is marked rotated in DB
    old_row = db_session.scalar(
        select(RefreshSession).where(
            RefreshSession.token_hash == hash_refresh_token(first_refresh_cookie)
        )
    )
    assert old_row is not None
    assert old_row.revoked_reason == "rotated"

    # Replaying the old token triggers family-wide revocation
    client.cookies.set(settings.REFRESH_COOKIE_NAME, first_refresh_cookie)
    replay_res = client.post("/api/v1/auth/refresh")
    assert replay_res.status_code == 401
    assert "reuse" in replay_res.json()["detail"].lower()

    # The newer token in the same family is now revoked too
    client.cookies.set(settings.REFRESH_COOKIE_NAME, second_refresh_cookie)
    after_replay = client.post("/api/v1/auth/refresh")
    assert after_replay.status_code == 401


def test_separate_device_sessions_and_absolute_30_day_cap(
    client: TestClient, db_session: Session
) -> None:
    settings = get_settings()
    client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Multi Device",
            "email": "multi@example.com",
            "password": "StrongPass123!",
        },
    )
    _verify_captured_email(client, "multi@example.com")

    # Device A login
    login_a = client.post(
        "/api/v1/auth/login",
        json={"email": "multi@example.com", "password": "StrongPass123!"},
    )
    assert login_a.status_code == 200
    token_a = login_a.cookies.get(settings.REFRESH_COOKIE_NAME)
    assert token_a is not None

    # Device B login (independent session family)
    login_b = client.post(
        "/api/v1/auth/login",
        json={"email": "multi@example.com", "password": "StrongPass123!"},
    )
    assert login_b.status_code == 200
    token_b = login_b.cookies.get(settings.REFRESH_COOKIE_NAME)
    assert token_b is not None
    assert token_b != token_a

    # Logout Device A only
    client.cookies.set(settings.REFRESH_COOKIE_NAME, token_a)
    assert client.post("/api/v1/auth/logout").status_code == 204

    # Device A cannot refresh anymore
    client.cookies.set(settings.REFRESH_COOKIE_NAME, token_a)
    assert client.post("/api/v1/auth/refresh").status_code == 401

    # Device B continues refreshing cleanly
    client.cookies.set(settings.REFRESH_COOKIE_NAME, token_b)
    refresh_b = client.post("/api/v1/auth/refresh")
    assert refresh_b.status_code == 200
    token_b2 = refresh_b.cookies.get(settings.REFRESH_COOKIE_NAME)
    assert token_b2 is not None

    # Cap sliding expiry at absolute_expires_at (2 days left < 7 days)
    row_b2 = db_session.scalar(
        select(RefreshSession).where(
            RefreshSession.token_hash == hash_refresh_token(token_b2)
        )
    )
    assert row_b2 is not None
    near_cap = datetime.now(UTC) + timedelta(days=2)
    row_b2.absolute_expires_at = near_cap
    db_session.add(row_b2)
    db_session.commit()

    client.cookies.set(settings.REFRESH_COOKIE_NAME, token_b2)
    refresh_b3 = client.post("/api/v1/auth/refresh")
    assert refresh_b3.status_code == 200
    token_b3 = refresh_b3.cookies.get(settings.REFRESH_COOKIE_NAME)
    assert token_b3 is not None
    row_b3 = db_session.scalar(
        select(RefreshSession).where(
            RefreshSession.token_hash == hash_refresh_token(token_b3)
        )
    )
    assert row_b3 is not None
    exp_b3 = (
        row_b3.expires_at
        if row_b3.expires_at.tzinfo
        else row_b3.expires_at.replace(tzinfo=UTC)
    )
    assert exp_b3 <= near_cap + timedelta(seconds=2)

    # Once absolute_expires_at has passed, refresh fails with 401
    row_b3.absolute_expires_at = datetime.now(UTC) - timedelta(seconds=10)
    db_session.add(row_b3)
    db_session.commit()

    client.cookies.set(settings.REFRESH_COOKIE_NAME, token_b3)
    assert client.post("/api/v1/auth/refresh").status_code == 401


def test_revocation_on_password_change_and_inactive_user(
    client: TestClient, db_session: Session
) -> None:
    settings = get_settings()
    assert Settings(_env_file=None).ACCESS_TOKEN_EXPIRE_MINUTES == 5
    reg_res = client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Revoke User",
            "email": "revoke@example.com",
            "password": "OldPassword123!",
        },
    )
    assert reg_res.status_code == 201
    _verify_captured_email(client, "revoke@example.com")
    login_1 = client.post(
        "/api/v1/auth/login",
        json={"email": "revoke@example.com", "password": "OldPassword123!"},
    )
    assert login_1.status_code == 200
    access_token = login_1.json()["access_token"]
    user_id = UUID(login_1.json()["user"]["id"])
    refresh_1 = login_1.cookies.get(settings.REFRESH_COOKIE_NAME)
    assert refresh_1 is not None

    # Second device login
    login_2 = client.post(
        "/api/v1/auth/login",
        json={"email": "revoke@example.com", "password": "OldPassword123!"},
    )
    refresh_2 = login_2.cookies.get(settings.REFRESH_COOKIE_NAME)
    assert refresh_2 is not None

    # Change password revokes every active session
    pw_res = client.post(
        "/api/v1/auth/change-password",
        json={
            "current_password": "OldPassword123!",
            "new_password": "NewPassword123!",
        },
        headers={"Authorization": f"Bearer {access_token}"},
    )
    assert pw_res.status_code == 204

    client.cookies.set(settings.REFRESH_COOKIE_NAME, refresh_1)
    assert client.post("/api/v1/auth/refresh").status_code == 401
    client.cookies.set(settings.REFRESH_COOKIE_NAME, refresh_2)
    assert client.post("/api/v1/auth/refresh").status_code == 401

    # Login again, then deactivate account -> refresh denied & sessions revoked
    login_3 = client.post(
        "/api/v1/auth/login",
        json={"email": "revoke@example.com", "password": "NewPassword123!"},
    )
    refresh_3 = login_3.cookies.get(settings.REFRESH_COOKIE_NAME)
    assert refresh_3 is not None

    user = db_session.get(User, user_id)
    assert user is not None
    user.is_active = False
    db_session.add(user)
    db_session.commit()

    client.cookies.set(settings.REFRESH_COOKIE_NAME, refresh_3)
    assert client.post("/api/v1/auth/refresh").status_code == 401
