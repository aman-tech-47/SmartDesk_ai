from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs
from uuid import UUID

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models.workspace import WorkspaceMember, WorkspaceRole
from app.services.email.provider import InMemoryEmailProvider, get_email_provider


def _register_user(
    client: TestClient, full_name: str, email: str, password: str = "StrongPass123!"
) -> dict:
    response = client.post(
        "/api/v1/auth/register",
        json={"full_name": full_name, "email": email, "password": password},
    )
    assert response.status_code == 201
    provider = get_email_provider()
    assert isinstance(provider, InMemoryEmailProvider)
    for msg in reversed(provider.sent_messages):
        if msg.recipient == email.strip().lower():
            for line in msg.text_body.splitlines():
                if "token=" in line:
                    token = parse_qs(f"token={line.split('token=')[-1].strip()}")["token"][0]
                    verify_res = client.post("/api/v1/auth/verify-email", json={"token": token})
                    assert verify_res.status_code == 200
                    break
            break
    login_res = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": password},
    )
    assert login_res.status_code == 200
    return login_res.json()


def _auth_headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _create_workspace(client: TestClient, token: str, name: str) -> dict:
    response = client.post(
        "/api/v1/workspaces",
        json={"name": name},
        headers=_auth_headers(token),
    )
    assert response.status_code == 201
    return response.json()


def test_reports_csv_export_and_global_search(
    client: TestClient, db_session: Session
) -> None:
    owner = _register_user(client, "Report Owner", "rowner@example.com")
    admin = _register_user(client, "Report Admin", "radmin@example.com")
    outsider = _register_user(client, "Report Outsider", "routsider@example.com")

    owner_headers = _auth_headers(owner["access_token"])
    admin_headers = _auth_headers(admin["access_token"])
    outsider_headers = _auth_headers(outsider["access_token"])

    ws = _create_workspace(client, owner["access_token"], "Analytics Team")
    ws_id = ws["id"]
    other_ws = _create_workspace(
        client, outsider["access_token"], "Isolated Team"
    )

    db_session.add(
        WorkspaceMember(
            workspace_id=UUID(ws_id),
            user_id=UUID(admin["user"]["id"]),
            role=WorkspaceRole.ADMIN,
        )
    )
    db_session.commit()

    project = client.post(
        "/api/v1/projects",
        json={
            "workspace_id": ws_id,
            "name": "Atlas Launch",
            "member_ids": [owner["user"]["id"]],
        },
        headers=owner_headers,
    ).json()

    now = datetime.now(UTC)
    event = client.post(
        "/api/v1/events",
        json={
            "workspace_id": ws_id,
            "title": "Atlas Demo Day",
            "starts_at": (now + timedelta(days=2)).isoformat(),
            "ends_at": (now + timedelta(days=2, hours=1)).isoformat(),
            "timezone": "UTC",
        },
        headers=owner_headers,
    ).json()

    client.post(
        "/api/v1/notes",
        json={
            "workspace_id": ws_id,
            "title": "Atlas Briefing",
            "content": "Key launch notes",
        },
        headers=owner_headers,
    )

    # Formula-like title to test CSV injection protection
    atlas_done = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "=Atlas Task One",
            "status": "in_progress",
            "priority": "high",
            "due_date": (now + timedelta(days=1)).isoformat(),
            "assignee_id": owner["user"]["id"],
            "project_id": project["id"],
        },
        headers=owner_headers,
    ).json()
    assert client.patch(
        f"/api/v1/tasks/{atlas_done['id']}",
        json={"status": "completed"},
        headers=owner_headers,
    ).status_code == 200
    client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Overdue Admin Task",
            "status": "todo",
            "due_date": (now - timedelta(days=2)).isoformat(),
            "assignee_id": admin["user"]["id"],
        },
        headers=owner_headers,
    )
    # Outsider task with same keyword should not leak in search/report
    client.post(
        "/api/v1/tasks",
        json={"workspace_id": other_ws["id"], "title": "Atlas Secret"},
        headers=outsider_headers,
    )

    # Report summary (all members)
    summary_res = client.get(
        f"/api/v1/reports/summary?workspace_id={ws_id}",
        headers=owner_headers,
    )
    assert summary_res.status_code == 200
    summary = summary_res.json()
    assert summary["task_summary"] == {
        "total": 2,
        "todo": 1,
        "in_progress": 0,
        "blocked": 0,
        "completed": 1,
        "overdue": 1,
        "completion_rate": 50,
    }
    assert len(summary["projects"]) == 1
    assert summary["projects"][0]["progress_percent"] == 100
    assert len(summary["upcoming_events"]) == 1
    assert summary["upcoming_events"][0]["id"] == event["id"]

    # Member filter
    member_summary = client.get(
        f"/api/v1/reports/summary?workspace_id={ws_id}&member_id={admin['user']['id']}",
        headers=owner_headers,
    ).json()
    assert member_summary["task_summary"]["total"] == 1
    assert member_summary["task_summary"]["overdue"] == 1

    # Invalid date range rejected
    assert (
        client.get(
            f"/api/v1/reports/summary?workspace_id={ws_id}&from_date=2026-12-20&to_date=2026-12-10",
            headers=owner_headers,
        ).status_code
        == 422
    )

    # CSV export
    csv_res = client.get(
        f"/api/v1/reports/export?workspace_id={ws_id}",
        headers=owner_headers,
    )
    assert csv_res.status_code == 200
    assert "text/csv" in csv_res.headers["content-type"]
    assert "smartdesk-report.csv" in csv_res.headers["content-disposition"]
    assert "'=Atlas Task One" in csv_res.text

    # Global search returns task, project, event, and note from ws_id only
    search_res = client.get(
        f"/api/v1/search?workspace_id={ws_id}&q=Atlas",
        headers=admin_headers,
    )
    assert search_res.status_code == 200
    items = search_res.json()["results"]
    assert {item["entity_type"] for item in items} == {
        "task",
        "project",
        "event",
        "note",
    }
    assert all("Secret" not in item["title"] for item in items)

    # Outsider denied
    assert (
        client.get(
            f"/api/v1/reports/summary?workspace_id={ws_id}",
            headers=outsider_headers,
        ).status_code
        == 403
    )
    assert (
        client.get(
            f"/api/v1/search?workspace_id={ws_id}&q=Atlas",
            headers=outsider_headers,
        ).status_code
        == 403
    )


def test_change_password_and_owner_only_delete_workspace(
    client: TestClient, db_session: Session
) -> None:
    owner = _register_user(client, "WS Owner", "pwowner@example.com", "OldPass123!")
    admin = _register_user(client, "WS Admin", "pwadmin@example.com", "AdminPass123!")

    owner_headers = _auth_headers(owner["access_token"])
    admin_headers = _auth_headers(admin["access_token"])

    # Wrong current password rejected
    assert (
        client.post(
            "/api/v1/auth/change-password",
            json={"current_password": "WrongPassword", "new_password": "NewPass123!"},
            headers=owner_headers,
        ).status_code
        == 400
    )

    # Valid password change
    change_res = client.post(
        "/api/v1/auth/change-password",
        json={"current_password": "OldPass123!", "new_password": "NewPass123!"},
        headers=owner_headers,
    )
    assert change_res.status_code == 204

    assert (
        client.post(
            "/api/v1/auth/login",
            json={"email": "pwowner@example.com", "password": "OldPass123!"},
        ).status_code
        == 401
    )
    assert (
        client.post(
            "/api/v1/auth/login",
            json={"email": "pwowner@example.com", "password": "NewPass123!"},
        ).status_code
        == 200
    )

    ws = _create_workspace(client, owner["access_token"], "Disposable Workspace")
    ws_id = ws["id"]

    db_session.add(
        WorkspaceMember(
            workspace_id=UUID(ws_id),
            user_id=UUID(admin["user"]["id"]),
            role=WorkspaceRole.ADMIN,
        )
    )
    db_session.commit()

    # Add child records to ensure clean cascade on delete
    client.post(
        "/api/v1/tasks",
        json={"workspace_id": ws_id, "title": "Cleanup task"},
        headers=owner_headers,
    )
    client.post(
        "/api/v1/notes",
        json={"workspace_id": ws_id, "title": "Cleanup note", "content": "text"},
        headers=owner_headers,
    )

    # Admin cannot delete workspace (owner only)
    assert (
        client.delete(
            f"/api/v1/workspaces/{ws_id}", headers=admin_headers
        ).status_code
        == 403
    )

    # Owner deletes workspace
    assert (
        client.delete(
            f"/api/v1/workspaces/{ws_id}", headers=owner_headers
        ).status_code
        == 204
    )
    assert client.get("/api/v1/workspaces", headers=owner_headers).json() == []
