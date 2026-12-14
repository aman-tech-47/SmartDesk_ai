from urllib.parse import parse_qs, urlparse

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.security import create_access_token, decode_access_token
from app.services.email.provider import InMemoryEmailProvider, get_email_provider


def test_postgres_url_normalization() -> None:
    assert (
        Settings.normalize_database_url("postgres://u:p@host:5432/db")
        == "postgresql+psycopg://u:p@host:5432/db"
    )
    assert (
        Settings.normalize_database_url("postgresql://u:p@host:5432/db")
        == "postgresql+psycopg://u:p@host:5432/db"
    )
    assert (
        Settings.normalize_database_url("postgresql+psycopg://u:p@host:5432/db")
        == "postgresql+psycopg://u:p@host:5432/db"
    )


def _extract_token_for(email: str) -> str:
    provider = get_email_provider()
    assert isinstance(provider, InMemoryEmailProvider)
    for msg in reversed(provider.sent_messages):
        if msg.recipient == email.strip().lower():
            for line in msg.text_body.splitlines():
                if "token=" in line:
                    url = line.split("token=")[-1].strip()
                    return parse_qs(f"token={url}")["token"][0]
    raise AssertionError(f"No verification token found for {email}")


def _register_and_login(
    client: TestClient, full_name: str, email: str, password: str = "StrongPass123!"
) -> dict:
    response = client.post(
        "/api/v1/auth/register",
        json={"full_name": full_name, "email": email, "password": password},
    )
    assert response.status_code == 201
    token = _extract_token_for(email)
    verify_res = client.post("/api/v1/auth/verify-email", json={"token": token})
    assert verify_res.status_code == 200
    login_res = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": password},
    )
    assert login_res.status_code == 200
    return login_res.json()


def test_health_endpoint(client: TestClient) -> None:
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_register_duplicate_email_rejected_and_token_ttl_is_5_minutes(
    client: TestClient,
) -> None:
    payload = _register_and_login(client, "Alice Rivera", "Alice@Example.com")
    assert payload["user"]["email"] == "alice@example.com"
    assert payload["token_type"] == "bearer"

    claims = decode_access_token(payload["access_token"])
    assert claims is not None
    assert claims["exp"] - claims["iat"] == 5 * 60

    duplicate = client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Alice Two",
            "email": "alice@example.com",
            "password": "AnotherPassword123!",
        },
    )
    assert duplicate.status_code == 409


def test_login_logout_expired_token_and_profile_flow(client: TestClient) -> None:
    _register_and_login(client, "Bob Stone", "bob@example.com", "SecretPass123!")

    unauthenticated = client.get("/api/v1/users/me")
    assert unauthenticated.status_code == 401

    bad_login = client.post(
        "/api/v1/auth/login",
        json={"email": "bob@example.com", "password": "WrongPassword"},
    )
    assert bad_login.status_code == 401

    good_login = client.post(
        "/api/v1/auth/login",
        json={"email": "bob@example.com", "password": "SecretPass123!"},
    )
    assert good_login.status_code == 200
    login_data = good_login.json()
    headers = {"Authorization": f"Bearer {login_data['access_token']}"}

    me = client.get("/api/v1/users/me", headers=headers)
    assert me.status_code == 200
    assert me.json()["full_name"] == "Bob Stone"

    updated = client.patch(
        "/api/v1/users/me", json={"full_name": "Robert Stone"}, headers=headers
    )
    assert updated.status_code == 200
    assert updated.json()["full_name"] == "Robert Stone"

    expired_token = create_access_token(login_data["user"]["id"], expires_minutes=-1)
    expired_res = client.get(
        "/api/v1/users/me",
        headers={"Authorization": f"Bearer {expired_token}"},
    )
    assert expired_res.status_code == 401

    logout_res = client.post("/api/v1/auth/logout")
    assert logout_res.status_code == 204


def test_workspace_creation_listing_update_and_isolation(client: TestClient) -> None:
    user_a = _register_and_login(client, "User A", "usera@example.com")
    headers_a = {"Authorization": f"Bearer {user_a['access_token']}"}

    user_b = _register_and_login(client, "User B", "userb@example.com")
    headers_b = {"Authorization": f"Bearer {user_b['access_token']}"}

    created = client.post(
        "/api/v1/workspaces",
        json={"name": "Product Launch"},
        headers=headers_a,
    )
    assert created.status_code == 201
    ws_data = created.json()
    ws_id = ws_data["id"]
    assert ws_data["role"] == "owner"
    assert ws_data["member_count"] == 1

    listed_a = client.get("/api/v1/workspaces", headers=headers_a)
    assert listed_a.status_code == 200
    assert len(listed_a.json()) == 1

    listed_b = client.get("/api/v1/workspaces", headers=headers_b)
    assert listed_b.status_code == 200
    assert listed_b.json() == []

    # Cross-workspace access denial
    denied_get = client.get(f"/api/v1/workspaces/{ws_id}", headers=headers_b)
    assert denied_get.status_code == 403

    denied_members = client.get(
        f"/api/v1/workspaces/{ws_id}/members", headers=headers_b
    )
    assert denied_members.status_code == 403

    # Authorized update & member list
    renamed = client.patch(
        f"/api/v1/workspaces/{ws_id}",
        json={"name": "Product Launch HQ"},
        headers=headers_a,
    )
    assert renamed.status_code == 200
    assert renamed.json()["name"] == "Product Launch HQ"

    members_a = client.get(f"/api/v1/workspaces/{ws_id}/members", headers=headers_a)
    assert members_a.status_code == 200
    assert len(members_a.json()) == 1
    assert members_a.json()[0]["email"] == "usera@example.com"
