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


def test_projects_crud_task_progress_and_unlink_on_delete(
    client: TestClient, db_session: Session
) -> None:
    owner_auth = _register_user(client, "Owner One", "powner@example.com")
    member_auth = _register_user(client, "Member Two", "pmember@example.com")
    outsider_auth = _register_user(client, "Outsider Three", "poutsider@example.com")

    owner_headers = _auth_headers(owner_auth["access_token"])
    member_headers = _auth_headers(member_auth["access_token"])
    outsider_headers = _auth_headers(outsider_auth["access_token"])

    ws = _create_workspace(client, owner_auth["access_token"], "Product Workspace")
    ws_id = ws["id"]
    other_ws = _create_workspace(
        client, outsider_auth["access_token"], "Outsider Workspace"
    )

    db_session.add(
        WorkspaceMember(
            workspace_id=UUID(ws_id),
            user_id=UUID(member_auth["user"]["id"]),
            role=WorkspaceRole.MEMBER,
        )
    )
    db_session.commit()

    # Unauthenticated & outsider blocked
    assert client.get(f"/api/v1/projects?workspace_id={ws_id}").status_code == 401
    assert (
        client.get(
            f"/api/v1/projects?workspace_id={ws_id}", headers=outsider_headers
        ).status_code
        == 403
    )

    # Invalid dates rejected
    assert (
        client.post(
            "/api/v1/projects",
            json={
                "workspace_id": ws_id,
                "name": "Bad dates",
                "start_date": "2026-12-20",
                "due_date": "2026-12-10",
            },
            headers=owner_headers,
        ).status_code
        == 422
    )

    # Non-member rejected
    assert (
        client.post(
            "/api/v1/projects",
            json={
                "workspace_id": ws_id,
                "name": "Bad member",
                "member_ids": [outsider_auth["user"]["id"]],
            },
            headers=owner_headers,
        ).status_code
        == 400
    )

    # Create project with member
    create_res = client.post(
        "/api/v1/projects",
        json={
            "workspace_id": ws_id,
            "name": "Website Redesign",
            "description": "Refresh landing and app shell",
            "status": "active",
            "start_date": "2026-12-01",
            "due_date": "2026-12-30",
            "member_ids": [owner_auth["user"]["id"], member_auth["user"]["id"]],
        },
        headers=owner_headers,
    )
    assert create_res.status_code == 201
    project = create_res.json()
    project_id = project["id"]
    assert project["member_count"] == 2
    assert project["progress_percent"] == 0

    # Outsider project cannot be linked to a task in ws
    outsider_proj = client.post(
        "/api/v1/projects",
        json={"workspace_id": other_ws["id"], "name": "Foreign Project"},
        headers=outsider_headers,
    ).json()
    assert (
        client.post(
            "/api/v1/tasks",
            json={
                "workspace_id": ws_id,
                "title": "Cross workspace link",
                "project_id": outsider_proj["id"],
            },
            headers=owner_headers,
        ).status_code
        == 400
    )

    # Create 2 tasks linked to project
    t1 = client.post(
        "/api/v1/tasks",
        json={"workspace_id": ws_id, "title": "Design mockups", "project_id": project_id},
        headers=owner_headers,
    ).json()
    t2 = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Implement layout",
            "status": "completed",
            "project_id": project_id,
        },
        headers=owner_headers,
    ).json()
    assert t1["project"]["id"] == project_id

    # Project details & derived progress (1/2 = 50%)
    detail_res = client.get(
        f"/api/v1/projects/{project_id}", headers=member_headers
    )
    assert detail_res.status_code == 200
    detail = detail_res.json()
    assert detail["total_tasks"] == 2
    assert detail["completed_tasks"] == 1
    assert detail["progress_percent"] == 50
    assert len(detail["tasks"]) == 2

    # Filter tasks by project_id
    filtered_tasks = client.get(
        f"/api/v1/tasks?workspace_id={ws_id}&project_id={project_id}",
        headers=owner_headers,
    ).json()
    assert filtered_tasks["total"] == 2

    # Partial PATCH validates date order against existing start_date
    assert (
        client.patch(
            f"/api/v1/projects/{project_id}",
            json={"due_date": "2026-11-15"},
            headers=owner_headers,
        ).status_code
        == 422
    )

    # Archive project
    archived = client.patch(
        f"/api/v1/projects/{project_id}",
        json={"status": "archived", "member_ids": [owner_auth["user"]["id"]]},
        headers=owner_headers,
    )
    assert archived.status_code == 200
    assert archived.json()["status"] == "archived"
    assert archived.json()["member_count"] == 1

    # Search & status filter
    archived_list = client.get(
        f"/api/v1/projects?workspace_id={ws_id}&status=archived&search=Redesign",
        headers=owner_headers,
    )
    assert archived_list.status_code == 200
    assert archived_list.json()["total"] == 1

    # Outsider cannot read/update/delete
    assert (
        client.get(
            f"/api/v1/projects/{project_id}", headers=outsider_headers
        ).status_code
        == 403
    )
    assert (
        client.delete(
            f"/api/v1/projects/{project_id}", headers=outsider_headers
        ).status_code
        == 403
    )

    # Delete project retains tasks and unlinks project_id
    del_res = client.delete(
        f"/api/v1/projects/{project_id}", headers=owner_headers
    )
    assert del_res.status_code == 204
    assert (
        client.get(
            f"/api/v1/projects/{project_id}", headers=owner_headers
        ).status_code
        == 404
    )
    retained = client.get(
        f"/api/v1/tasks/{t2['id']}", headers=owner_headers
    ).json()
    assert retained["project"] is None


def test_events_crud_readiness_dashboard_and_unlink_on_delete(
    client: TestClient, db_session: Session
) -> None:
    owner_auth = _register_user(client, "Event Owner", "eowner@example.com")
    teammate_auth = _register_user(client, "Event Mate", "emate@example.com")
    outsider_auth = _register_user(client, "Event Outsider", "eoutsider@example.com")

    owner_headers = _auth_headers(owner_auth["access_token"])
    teammate_headers = _auth_headers(teammate_auth["access_token"])
    outsider_headers = _auth_headers(outsider_auth["access_token"])

    ws = _create_workspace(client, owner_auth["access_token"], "Events HQ")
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
    upcoming_start = (now + timedelta(days=3)).isoformat()
    upcoming_end = (now + timedelta(days=3, hours=2)).isoformat()
    past_start = (now - timedelta(days=5)).isoformat()
    past_end = (now - timedelta(days=5) + timedelta(hours=1)).isoformat()

    # Invalid schedule rejected
    assert (
        client.post(
            "/api/v1/events",
            json={
                "workspace_id": ws_id,
                "title": "Backwards event",
                "starts_at": upcoming_end,
                "ends_at": upcoming_start,
            },
            headers=owner_headers,
        ).status_code
        == 422
    )

    # Non-member participant rejected
    assert (
        client.post(
            "/api/v1/events",
            json={
                "workspace_id": ws_id,
                "title": "Bad participant",
                "starts_at": upcoming_start,
                "ends_at": upcoming_end,
                "participant_ids": [outsider_auth["user"]["id"]],
            },
            headers=owner_headers,
        ).status_code
        == 400
    )

    # Create upcoming & past events plus an active project
    ev_res = client.post(
        "/api/v1/events",
        json={
            "workspace_id": ws_id,
            "title": "Release Kickoff",
            "description": "Demo and launch checklist",
            "starts_at": upcoming_start,
            "ends_at": upcoming_end,
            "timezone": "Asia/Kolkata",
            "location_or_url": "https://meet.example.com/kickoff",
            "participant_ids": [teammate_auth["user"]["id"]],
        },
        headers=owner_headers,
    )
    assert ev_res.status_code == 201
    upcoming_ev = ev_res.json()
    ev_id = upcoming_ev["id"]
    assert upcoming_ev["timezone"] == "Asia/Kolkata"
    assert upcoming_ev["is_past"] is False
    assert upcoming_ev["participant_count"] == 1

    past_res = client.post(
        "/api/v1/events",
        json={
            "workspace_id": ws_id,
            "title": "Retrospective",
            "starts_at": past_start,
            "ends_at": past_end,
            "timezone": "UTC",
        },
        headers=owner_headers,
    )
    assert past_res.status_code == 201
    assert past_res.json()["is_past"] is True

    active_proj = client.post(
        "/api/v1/projects",
        json={"workspace_id": ws_id, "name": "Q4 Launch", "status": "active"},
        headers=owner_headers,
    ).json()

    # Add preparation tasks to event
    prep1 = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Prepare slide deck",
            "event_id": ev_id,
            "status": "completed",
        },
        headers=owner_headers,
    ).json()
    prep2 = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Send calendar invites",
            "event_id": ev_id,
            "status": "todo",
        },
        headers=owner_headers,
    ).json()
    assert prep1["event"]["id"] == ev_id

    # Event details shows 1/2 readiness (50%)
    detail = client.get(f"/api/v1/events/{ev_id}", headers=teammate_headers).json()
    assert detail["total_tasks"] == 2
    assert detail["completed_tasks"] == 1
    assert detail["readiness_percent"] == 50
    assert len(detail["tasks"]) == 2

    # Filter events upcoming vs past
    upcoming_list = client.get(
        f"/api/v1/events?workspace_id={ws_id}&time_filter=upcoming",
        headers=owner_headers,
    ).json()
    assert upcoming_list["total"] == 1
    assert upcoming_list["items"][0]["id"] == ev_id

    past_list = client.get(
        f"/api/v1/events?workspace_id={ws_id}&time_filter=past",
        headers=owner_headers,
    ).json()
    assert past_list["total"] == 1

    # Dashboard summary includes active_projects and upcoming_events
    summary = client.get(
        f"/api/v1/dashboard/summary?workspace_id={ws_id}&range_days=7",
        headers=owner_headers,
    ).json()
    assert [p["id"] for p in summary["active_projects"]] == [active_proj["id"]]
    assert [e["id"] for e in summary["upcoming_events"]] == [ev_id]

    # Partial PATCH rejecting ends_at <= starts_at
    assert (
        client.patch(
            f"/api/v1/events/{ev_id}",
            json={"ends_at": (now + timedelta(days=2)).isoformat()},
            headers=owner_headers,
        ).status_code
        == 422
    )

    # Outsider denied
    assert (
        client.get(
            f"/api/v1/events/{ev_id}", headers=outsider_headers
        ).status_code
        == 403
    )
    assert (
        client.get(
            f"/api/v1/events/{uuid4()}", headers=owner_headers
        ).status_code
        == 404
    )

    # Delete event retains preparation tasks and unlinks event_id
    assert (
        client.delete(
            f"/api/v1/events/{ev_id}", headers=owner_headers
        ).status_code
        == 204
    )
    retained_prep = client.get(
        f"/api/v1/tasks/{prep2['id']}", headers=owner_headers
    ).json()
    assert retained_prep["event"] is None
