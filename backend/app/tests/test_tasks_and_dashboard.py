from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs
from uuid import UUID, uuid4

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


def test_task_crud_validation_and_workspace_isolation(
    client: TestClient, db_session: Session
) -> None:
    owner_auth = _register_user(client, "Owner User", "owner@example.com")
    member_auth = _register_user(client, "Member User", "member@example.com")
    outsider_auth = _register_user(client, "Outsider User", "outsider@example.com")

    owner_headers = _auth_headers(owner_auth["access_token"])
    member_headers = _auth_headers(member_auth["access_token"])
    outsider_headers = _auth_headers(outsider_auth["access_token"])

    ws = _create_workspace(client, owner_auth["access_token"], "Core Engineering")
    ws_id = ws["id"]

    # Add Member User to workspace (invitations UI/API arrive in Phase 4)
    db_session.add(
        WorkspaceMember(
            workspace_id=UUID(ws_id),
            user_id=UUID(member_auth["user"]["id"]),
            role=WorkspaceRole.MEMBER,
        )
    )
    db_session.commit()

    # Unauthenticated requests fail with 401
    assert client.get(f"/api/v1/tasks?workspace_id={ws_id}").status_code == 401
    assert (
        client.get(f"/api/v1/dashboard/summary?workspace_id={ws_id}").status_code == 401
    )

    # Blank title rejected
    blank_res = client.post(
        "/api/v1/tasks",
        json={"workspace_id": ws_id, "title": "   "},
        headers=owner_headers,
    )
    assert blank_res.status_code == 422

    # Outsider cannot create or list tasks in another workspace
    assert (
        client.post(
            "/api/v1/tasks",
            json={"workspace_id": ws_id, "title": "Unauthorized"},
            headers=outsider_headers,
        ).status_code
        == 403
    )
    assert (
        client.get(
            f"/api/v1/tasks?workspace_id={ws_id}", headers=outsider_headers
        ).status_code
        == 403
    )

    # Cannot assign a user who is not a workspace member
    bad_assignee_res = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Bad assignee",
            "assignee_id": outsider_auth["user"]["id"],
        },
        headers=owner_headers,
    )
    assert bad_assignee_res.status_code == 400

    # Minimal create
    minimal_res = client.post(
        "/api/v1/tasks",
        json={"workspace_id": ws_id, "title": "  Draft API contract  "},
        headers=owner_headers,
    )
    assert minimal_res.status_code == 201
    minimal_task = minimal_res.json()
    assert minimal_task["title"] == "Draft API contract"
    assert minimal_task["status"] == "todo"
    assert minimal_task["priority"] == "medium"
    assert minimal_task["assignee"] is None
    assert minimal_task["due_date"] is None
    assert minimal_task["is_overdue"] is False
    assert minimal_task["created_by"]["email"] == "owner@example.com"

    # Full create assigned to workspace member with past due date -> overdue
    past_due = (datetime.now(UTC) - timedelta(days=1)).isoformat()
    full_res = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Fix migration script",
            "description": "Verify PostgreSQL and SQLite compatibility",
            "status": "in_progress",
            "priority": "high",
            "due_date": past_due,
            "assignee_id": member_auth["user"]["id"],
        },
        headers=owner_headers,
    )
    assert full_res.status_code == 201
    full_task = full_res.json()
    assert full_task["status"] == "in_progress"
    assert full_task["priority"] == "high"
    assert full_task["assignee"]["user_id"] == member_auth["user"]["id"]
    assert full_task["is_overdue"] is True

    # Member can fetch task detail; outsider and unknown ids both get 404
    assert (
        client.get(
            f"/api/v1/tasks/{full_task['id']}", headers=member_headers
        ).status_code
        == 200
    )
    assert (
        client.get(
            f"/api/v1/tasks/{full_task['id']}", headers=outsider_headers
        ).status_code
        == 404
    )
    assert (
        client.get(f"/api/v1/tasks/{uuid4()}", headers=owner_headers).status_code == 404
    )

    # Assignee member can change status but cannot edit details or reassign
    assert client.patch(
        f"/api/v1/tasks/{full_task['id']}",
        json={"title": "Assignee edit"},
        headers=member_headers,
    ).status_code == 403
    assert client.patch(
        f"/api/v1/tasks/{full_task['id']}",
        json={"assignee_id": None},
        headers=member_headers,
    ).status_code == 403

    # Patch task as owner: mark completed -> is_overdue becomes False; clear assignee & due_date
    patch_res = client.patch(
        f"/api/v1/tasks/{full_task['id']}",
        json={
            "status": "completed",
            "assignee_id": None,
            "due_date": None,
        },
        headers=owner_headers,
    )
    assert patch_res.status_code == 200
    patched = patch_res.json()
    assert patched["status"] == "completed"
    assert patched["assignee"] is None
    assert patched["due_date"] is None
    assert patched["is_overdue"] is False

    # Outsider cannot update or delete task
    assert (
        client.patch(
            f"/api/v1/tasks/{minimal_task['id']}",
            json={"status": "blocked"},
            headers=outsider_headers,
        ).status_code
        == 404
    )
    assert (
        client.delete(
            f"/api/v1/tasks/{minimal_task['id']}", headers=outsider_headers
        ).status_code
        == 404
    )

    # Tasks cannot be deleted by any role
    del_res = client.delete(
        f"/api/v1/tasks/{minimal_task['id']}", headers=owner_headers
    )
    assert del_res.status_code == 403
    assert (
        client.get(
            f"/api/v1/tasks/{minimal_task['id']}", headers=owner_headers
        ).status_code
        == 200
    )


def test_task_filters_pagination_and_dashboard_summary(
    client: TestClient, db_session: Session
) -> None:
    owner_auth = _register_user(client, "Alex Lead", "alex@example.com")
    teammate_auth = _register_user(client, "Sam Dev", "sam@example.com")
    outsider_auth = _register_user(client, "Other Org", "other@example.com")

    owner_headers = _auth_headers(owner_auth["access_token"])
    teammate_headers = _auth_headers(teammate_auth["access_token"])
    outsider_headers = _auth_headers(outsider_auth["access_token"])

    ws = _create_workspace(client, owner_auth["access_token"], "Launch Team")
    ws_id = ws["id"]

    db_session.add(
        WorkspaceMember(
            workspace_id=UUID(ws_id),
            user_id=UUID(teammate_auth["user"]["id"]),
            role=WorkspaceRole.MEMBER,
        )
    )
    db_session.commit()

    now = datetime.now(UTC)
    tasks_to_create = [
        {
            "workspace_id": ws_id,
            "title": "Overdue security audit",
            "description": "Check token expiry",
            "status": "todo",
            "priority": "high",
            "due_date": (now - timedelta(days=2)).isoformat(),
            "assignee_id": owner_auth["user"]["id"],
        },
        {
            "workspace_id": ws_id,
            "title": "Build task modal",
            "description": "Frontend form",
            "status": "in_progress",
            "priority": "high",
            "due_date": (now + timedelta(days=2)).isoformat(),
            "assignee_id": teammate_auth["user"]["id"],
        },
        {
            "workspace_id": ws_id,
            "title": "Wait on design review",
            "status": "blocked",
            "priority": "medium",
            "due_date": (now + timedelta(days=10)).isoformat(),
            "assignee_id": teammate_auth["user"]["id"],
        },
        {
            "workspace_id": ws_id,
            "title": "Completed setup",
            "status": "completed",
            "priority": "low",
            "due_date": (now - timedelta(days=3)).isoformat(),
            "assignee_id": owner_auth["user"]["id"],
        },
        {
            "workspace_id": ws_id,
            "title": "Backlog cleanup",
            "status": "todo",
            "priority": "low",
        },
    ]

    for item in tasks_to_create:
        payload = dict(item)
        mark_completed = payload.get("status") == "completed"
        if mark_completed:
            payload["status"] = "in_progress"
        res = client.post("/api/v1/tasks", json=payload, headers=owner_headers)
        assert res.status_code == 201
        if mark_completed:
            completed_res = client.patch(
                f"/api/v1/tasks/{res.json()['id']}",
                json={"status": "completed"},
                headers=owner_headers,
            )
            assert completed_res.status_code == 200

    # Search filter
    search_res = client.get(
        f"/api/v1/tasks?workspace_id={ws_id}&search=token", headers=owner_headers
    )
    assert search_res.status_code == 200
    assert search_res.json()["total"] == 1
    assert search_res.json()["items"][0]["title"] == "Overdue security audit"

    # Status + priority filter
    status_res = client.get(
        f"/api/v1/tasks?workspace_id={ws_id}&status=in_progress&priority=high",
        headers=owner_headers,
    )
    assert status_res.status_code == 200
    assert status_res.json()["total"] == 1
    assert status_res.json()["items"][0]["title"] == "Build task modal"

    # Assigned to me filter
    mine_res = client.get(
        f"/api/v1/tasks?workspace_id={ws_id}&assigned_to_me=true",
        headers=teammate_headers,
    )
    assert mine_res.status_code == 200
    assert mine_res.json()["total"] == 2

    # Due filters
    overdue_res = client.get(
        f"/api/v1/tasks?workspace_id={ws_id}&due_filter=overdue",
        headers=owner_headers,
    )
    assert overdue_res.status_code == 200
    assert overdue_res.json()["total"] == 1
    assert overdue_res.json()["items"][0]["title"] == "Overdue security audit"

    no_due_res = client.get(
        f"/api/v1/tasks?workspace_id={ws_id}&due_filter=no_due_date",
        headers=owner_headers,
    )
    assert no_due_res.status_code == 200
    assert no_due_res.json()["total"] == 1
    assert no_due_res.json()["items"][0]["title"] == "Backlog cleanup"

    # Pagination
    page_1 = client.get(
        f"/api/v1/tasks?workspace_id={ws_id}&page=1&page_size=2",
        headers=owner_headers,
    )
    assert page_1.status_code == 200
    p1_data = page_1.json()
    assert p1_data["total"] == 5
    assert p1_data["total_pages"] == 3
    assert len(p1_data["items"]) == 2

    # Dashboard summary
    summary_res = client.get(
        f"/api/v1/dashboard/summary?workspace_id={ws_id}",
        headers=teammate_headers,
    )
    assert summary_res.status_code == 200
    summary = summary_res.json()
    assert summary["counts"] == {
        "total": 5,
        "todo": 2,
        "in_progress": 1,
        "blocked": 1,
        "completed": 1,
        "overdue": 1,
    }
    upcoming_titles = [t["title"] for t in summary["upcoming_deadlines"]]
    assert upcoming_titles == ["Build task modal", "Wait on design review"]

    # Range days limits upcoming deadlines
    short_summary = client.get(
        f"/api/v1/dashboard/summary?workspace_id={ws_id}&range_days=5",
        headers=owner_headers,
    )
    assert short_summary.status_code == 200
    assert [t["title"] for t in short_summary.json()["upcoming_deadlines"]] == [
        "Build task modal"
    ]

    # Cross-workspace summary denied
    assert (
        client.get(
            f"/api/v1/dashboard/summary?workspace_id={ws_id}",
            headers=outsider_headers,
        ).status_code
        == 403
    )
