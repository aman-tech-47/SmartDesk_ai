from __future__ import annotations

from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.security import create_access_token
from app.models.auth_action_token import AuthActionToken, AuthTokenPurpose
from app.models.user import User
from app.services.email.provider import InMemoryEmailProvider, get_email_provider


def _get_latest_verification_token(email: str) -> str:
    provider = get_email_provider()
    assert isinstance(provider, InMemoryEmailProvider)
    for msg in reversed(provider.sent_messages):
        if msg.recipient == email.strip().lower():
            for line in msg.text_body.splitlines():
                if "token=" in line:
                    raw_part = line.split("token=")[-1].strip()
                    return parse_qs(f"token={raw_part}")["token"][0]
    raise AssertionError(f"Expected verification email for {email}")


def test_registration_option_a_unverified_restrictions_and_verification_flow(
    client: TestClient, db_session: Session
) -> None:
    provider = get_email_provider()
    assert isinstance(provider, InMemoryEmailProvider)

    reg_res = client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Dana Scott",
            "email": "Dana@Example.com",
            "password": "StrongPass123!",
        },
    )
    assert reg_res.status_code == 201
    reg_body = reg_res.json()
    assert reg_body["verification_required"] is True
    assert reg_body["user"]["is_email_verified"] is False
    assert "access_token" not in reg_body
    assert reg_res.headers.get("set-cookie") is None

    # Only a SHA-256 hash is persisted in DB (never raw token).
    raw_token = _get_latest_verification_token("dana@example.com")
    token_row = db_session.scalar(
        select(AuthActionToken).where(
            AuthActionToken.purpose == AuthTokenPurpose.EMAIL_VERIFICATION.value
        )
    )
    assert token_row is not None
    assert token_row.token_hash != raw_token
    exp_utc = (
        token_row.expires_at
        if token_row.expires_at.tzinfo
        else token_row.expires_at.replace(tzinfo=UTC)
    )
    created_utc = (
        token_row.created_at
        if token_row.created_at.tzinfo
        else token_row.created_at.replace(tzinfo=UTC)
    )
    assert exp_utc - created_utc == timedelta(minutes=30)

    # Unverified login returns 403 Email verification required.
    login_unverified = client.post(
        "/api/v1/auth/login",
        json={"email": "dana@example.com", "password": "StrongPass123!"},
    )
    assert login_unverified.status_code == 403
    assert "verification" in login_unverified.json()["detail"].lower()

    # Wrong password still returns 401 rather than leaking verification state.
    wrong_pw = client.post(
        "/api/v1/auth/login",
        json={"email": "dana@example.com", "password": "WrongPassword999!"},
    )
    assert wrong_pw.status_code == 401

    # Even with a valid signed JWT, unverified user cannot call protected endpoints.
    user_row = db_session.scalar(select(User).where(User.email == "dana@example.com"))
    assert user_row is not None
    forged_or_early_jwt = create_access_token(user_row.id)
    assert (
        client.get(
            "/api/v1/users/me",
            headers={"Authorization": f"Bearer {forged_or_early_jwt}"},
        ).status_code
        == 403
    )
    assert (
        client.get(
            "/api/v1/workspaces",
            headers={"Authorization": f"Bearer {forged_or_early_jwt}"},
        ).status_code
        == 403
    )

    # Verify with valid single-use token
    verify_res = client.post("/api/v1/auth/verify-email", json={"token": raw_token})
    assert verify_res.status_code == 200

    # Token reuse must be rejected
    reuse_res = client.post("/api/v1/auth/verify-email", json={"token": raw_token})
    assert reuse_res.status_code == 400

    # Login and protected endpoints now succeed
    login_ok = client.post(
        "/api/v1/auth/login",
        json={"email": "dana@example.com", "password": "StrongPass123!"},
    )
    assert login_ok.status_code == 200
    token = login_ok.json()["access_token"]
    me_res = client.get("/api/v1/users/me", headers={"Authorization": f"Bearer {token}"})
    assert me_res.status_code == 200
    assert me_res.json()["is_email_verified"] is True


def test_verification_invalid_expired_replaced_tokens_and_rate_limit(
    client: TestClient, db_session: Session
) -> None:
    assert (
        client.post(
            "/api/v1/auth/register",
            json={
                "full_name": "Token Tester",
                "email": "tokens@example.com",
                "password": "StrongPass123!",
            },
        ).status_code
        == 201
    )
    first_token = _get_latest_verification_token("tokens@example.com")

    # Resending invalidates first token and issues a new one
    resend_res = client.post(
        "/api/v1/auth/resend-verification", json={"email": "tokens@example.com"}
    )
    assert resend_res.status_code == 200
    second_token = _get_latest_verification_token("tokens@example.com")
    assert second_token != first_token

    # Old token is rejected
    assert (
        client.post("/api/v1/auth/verify-email", json={"token": first_token}).status_code
        == 400
    )

    # Invalid token is rejected
    assert (
        client.post(
            "/api/v1/auth/verify-email",
            json={"token": "nonexistent_token_value_12345"},
        ).status_code
        == 400
    )

    # Expired token is rejected
    token_rows = db_session.scalars(
        select(AuthActionToken).where(
            AuthActionToken.purpose == AuthTokenPurpose.EMAIL_VERIFICATION.value,
            AuthActionToken.invalidated_at.is_(None),
        )
    ).all()
    assert len(token_rows) == 1
    token_rows[0].expires_at = datetime.now(UTC) - timedelta(minutes=1)
    db_session.add(token_rows[0])
    db_session.commit()

    assert (
        client.post(
            "/api/v1/auth/verify-email", json={"token": second_token}
        ).status_code
        == 400
    )

    # Unknown email returns same safe generic response without leaking existence
    unknown_resend = client.post(
        "/api/v1/auth/resend-verification",
        json={"email": "nobody@example.com"},
    )
    assert unknown_resend.status_code == 200

    # Exceeding rate limit triggers 429
    # (1 request above for tokens@example.com + 1 unknown from same IP; push past limit 3)
    client.post(
        "/api/v1/auth/resend-verification", json={"email": "another@example.com"}
    )
    rate_limited = client.post(
        "/api/v1/auth/resend-verification", json={"email": "another2@example.com"}
    )
    assert rate_limited.status_code == 429


def test_welcome_email_and_password_reset_security_flow(
    client: TestClient, db_session: Session
) -> None:
    provider = get_email_provider()
    assert isinstance(provider, InMemoryEmailProvider)

    assert (
        client.post(
            "/api/v1/auth/register",
            json={
                "full_name": "Reset Tester",
                "email": "resettester@example.com",
                "password": "OldPassword123!",
            },
        ).status_code
        == 201
    )
    verify_token = _get_latest_verification_token("resettester@example.com")
    assert (
        client.post("/api/v1/auth/verify-email", json={"token": verify_token}).status_code
        == 200
    )

    # Phase 9: Welcome email sent after successful verification
    sent_types = [
        m.email_type
        for m in provider.sent_messages
        if m.recipient == "resettester@example.com"
    ]
    assert "email_verification" in sent_types
    assert "welcome" in sent_types

    # Log in to establish an active refresh cookie session
    login_res = client.post(
        "/api/v1/auth/login",
        json={"email": "resettester@example.com", "password": "OldPassword123!"},
    )
    assert login_res.status_code == 200
    active_refresh_cookie = login_res.cookies.get("smartdesk_refresh_token")
    assert active_refresh_cookie is not None

    # Request password reset -> sends hashed token
    assert (
        client.post(
            "/api/v1/auth/forgot-password",
            json={"email": "resettester@example.com"},
        ).status_code
        == 200
    )
    first_reset_tok = _get_latest_verification_token("resettester@example.com")

    # Requesting again invalidates old reset token
    assert (
        client.post(
            "/api/v1/auth/forgot-password",
            json={"email": "resettester@example.com"},
        ).status_code
        == 200
    )
    second_reset_tok = _get_latest_verification_token("resettester@example.com")
    assert second_reset_tok != first_reset_tok
    assert (
        client.post(
            "/api/v1/auth/reset-password",
            json={"token": first_reset_tok, "new_password": "NewPassword123!"},
        ).status_code
        == 400
    )

    # Expired reset token rejected
    reset_row = db_session.scalar(
        select(AuthActionToken).where(
            AuthActionToken.purpose == AuthTokenPurpose.PASSWORD_RESET.value,
            AuthActionToken.invalidated_at.is_(None),
        )
    )
    assert reset_row is not None
    assert reset_row.token_hash != second_reset_tok
    original_exp = reset_row.expires_at
    reset_row.expires_at = datetime.now(UTC) - timedelta(minutes=1)
    db_session.add(reset_row)
    db_session.commit()
    assert (
        client.post(
            "/api/v1/auth/reset-password",
            json={"token": second_reset_tok, "new_password": "NewPassword123!"},
        ).status_code
        == 400
    )

    # Restore valid expiration and complete password reset
    reset_row.expires_at = original_exp
    db_session.add(reset_row)
    db_session.commit()

    ok_reset = client.post(
        "/api/v1/auth/reset-password",
        json={"token": second_reset_tok, "new_password": "NewPassword123!"},
    )
    assert ok_reset.status_code == 200

    # Reuse rejected
    assert (
        client.post(
            "/api/v1/auth/reset-password",
            json={"token": second_reset_tok, "new_password": "ThirdPassword123!"},
        ).status_code
        == 400
    )

    # Prior refresh session revoked
    client.cookies.set("smartdesk_refresh_token", active_refresh_cookie)
    assert client.post("/api/v1/auth/refresh").status_code == 401

    # Old password fails, new password succeeds, and password_changed email sent
    assert (
        client.post(
            "/api/v1/auth/login",
            json={"email": "resettester@example.com", "password": "OldPassword123!"},
        ).status_code
        == 401
    )
    assert (
        client.post(
            "/api/v1/auth/login",
            json={"email": "resettester@example.com", "password": "NewPassword123!"},
        ).status_code
        == 200
    )
    sent_types_after = [
        m.email_type
        for m in provider.sent_messages
        if m.recipient == "resettester@example.com"
    ]
    assert "password_reset" in sent_types_after
    assert "password_changed" in sent_types_after

    # Unknown forgot-password request returns 200, then exceeds rate limit -> 429
    assert (
        client.post(
            "/api/v1/auth/forgot-password", json={"email": "unknown@example.com"}
        ).status_code
        == 200
    )
    assert (
        client.post(
            "/api/v1/auth/forgot-password", json={"email": "unknown2@example.com"}
        ).status_code
        == 429
    )
