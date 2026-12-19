from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs
from uuid import uuid4

from fastapi.testclient import TestClient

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


def test_team_invitations_roles_removal_and_notifications(
    client: TestClient,
) -> None:
    owner = _register_user(client, "Workspace Owner", "towner@example.com")
    teammate = _register_user(client, "Teammate One", "teammate@example.com")
    outsider = _register_user(client, "Outsider User", "tout@example.com")

    owner_headers = _auth_headers(owner["access_token"])
    teammate_headers = _auth_headers(teammate["access_token"])
    outsider_headers = _auth_headers(outsider["access_token"])

    ws = _create_workspace(client, owner["access_token"], "Team Alpha")
    ws_id = ws["id"]

    # Owner invites teammate
    inv_res = client.post(
        f"/api/v1/workspaces/{ws_id}/invitations",
        json={"email": "teammate@example.com", "role": "member"},
        headers=owner_headers,
    )
    assert inv_res.status_code == 201
    invite = inv_res.json()
    assert invite["status"] == "pending"

    # Duplicate pending invite rejected (409)
    dup_res = client.post(
        f"/api/v1/workspaces/{ws_id}/invitations",
        json={"email": "teammate@example.com", "role": "member"},
        headers=owner_headers,
    )
    assert dup_res.status_code == 409

    # Teammate received an in-app workspace_invite notification
    notif_res = client.get("/api/v1/notifications", headers=teammate_headers)
    assert notif_res.status_code == 200
    assert notif_res.json()["unread_count"] == 1
    assert notif_res.json()["items"][0]["type"] == "workspace_invite"

    # Preview invitation
    preview = client.get(f"/api/v1/workspaces/invitations/{invite['token']}")
    assert preview.status_code == 200
    assert preview.json()["workspace_name"] == "Team Alpha"

    # Outsider cannot accept an invitation addressed to teammate
    wrong_accept = client.post(
        "/api/v1/workspaces/invitations/accept",
        json={"token": invite["token"]},
        headers=outsider_headers,
    )
    assert wrong_accept.status_code == 403

    # Teammate accepts invitation
    accept_res = client.post(
        "/api/v1/workspaces/invitations/accept",
        json={"token": invite["token"]},
        headers=teammate_headers,
    )
    assert accept_res.status_code == 200
    assert accept_res.json()["member_count"] == 2

    # Regular member cannot invite others or change roles
    assert (
        client.post(
            f"/api/v1/workspaces/{ws_id}/invitations",
            json={"email": "another@example.com", "role": "member"},
            headers=teammate_headers,
        ).status_code
        == 403
    )

    # Owner promotes teammate to admin
    role_res = client.patch(
        f"/api/v1/workspaces/{ws_id}/members/{teammate['user']['id']}",
        json={"role": "admin"},
        headers=owner_headers,
    )
    assert role_res.status_code == 200
    assert role_res.json()["role"] == "admin"

    # Owner cannot be removed or demoted
    assert (
        client.patch(
            f"/api/v1/workspaces/{ws_id}/members/{owner['user']['id']}",
            json={"role": "member"},
            headers=owner_headers,
        ).status_code
        == 400
    )
    assert (
        client.delete(
            f"/api/v1/workspaces/{ws_id}/members/{owner['user']['id']}",
            headers=owner_headers,
        ).status_code
        == 400
    )

    # Assigning a task to teammate creates a task_assigned notification
    task_res = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Review Q4 roadmap",
            "assignee_id": teammate["user"]["id"],
        },
        headers=owner_headers,
    )
    assert task_res.status_code == 201

    unread_res = client.get(
        "/api/v1/notifications?unread_only=true", headers=teammate_headers
    )
    assert unread_res.status_code == 200
    assert unread_res.json()["unread_count"] == 3
    task_notif = unread_res.json()["items"][0]
    assert task_notif["type"] == "task_assigned"

    # Outsider gets the same not-found response as a missing notification
    assert (
        client.patch(
            f"/api/v1/notifications/{task_notif['id']}/read",
            headers=outsider_headers,
        ).status_code
        == 404
    )

    # Teammate marks single notification read, then marks all read
    read_one = client.patch(
        f"/api/v1/notifications/{task_notif['id']}/read",
        headers=teammate_headers,
    )
    assert read_one.status_code == 200
    assert read_one.json()["is_read"] is True

    read_all = client.post(
        "/api/v1/notifications/read-all",
        json={"workspace_id": ws_id},
        headers=teammate_headers,
    )
    assert read_all.status_code == 200
    assert read_all.json()["marked_count"] == 2

    # Pending invitation can be created & revoked
    pending_res = client.post(
        f"/api/v1/workspaces/{ws_id}/invitations",
        json={"email": "newjoiner@example.com", "role": "member"},
        headers=owner_headers,
    )
    assert pending_res.status_code == 201
    pending_id = pending_res.json()["id"]
    listed_invites = client.get(
        f"/api/v1/workspaces/{ws_id}/invitations", headers=owner_headers
    )
    assert len(listed_invites.json()) == 1
    assert (
        client.delete(
            f"/api/v1/workspaces/{ws_id}/invitations/{pending_id}",
            headers=owner_headers,
        ).status_code
        == 204
    )

    # Remove teammate from workspace
    assert (
        client.delete(
            f"/api/v1/workspaces/{ws_id}/members/{teammate['user']['id']}",
            headers=owner_headers,
        ).status_code
        == 204
    )
    assert (
        client.get(
            f"/api/v1/workspaces/{ws_id}/members", headers=teammate_headers
        ).status_code
        == 403
    )


def test_calendar_and_notes_crud_filtering_and_unlink(client: TestClient) -> None:
    owner = _register_user(client, "Cal Owner", "calowner@example.com")
    outsider = _register_user(client, "Cal Outsider", "calout@example.com")

    owner_headers = _auth_headers(owner["access_token"])
    outsider_headers = _auth_headers(outsider["access_token"])

    ws = _create_workspace(client, owner["access_token"], "Calendar & Notes WS")
    ws_id = ws["id"]
    other_ws = _create_workspace(
        client, outsider["access_token"], "Other WS"
    )

    project = client.post(
        "/api/v1/projects",
        json={"workspace_id": ws_id, "name": "Ops Upgrade"},
        headers=owner_headers,
    ).json()

    now = datetime.now(UTC)
    ev_start = (now + timedelta(days=2)).isoformat()
    ev_end = (now + timedelta(days=2, hours=2)).isoformat()
    event = client.post(
        "/api/v1/events",
        json={
            "workspace_id": ws_id,
            "title": "Architecture Sync",
            "starts_at": ev_start,
            "ends_at": ev_end,
            "timezone": "Asia/Kolkata",
        },
        headers=owner_headers,
    ).json()

    task = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Write architecture brief",
            "due_date": (now + timedelta(days=1)).isoformat(),
            "project_id": project["id"],
        },
        headers=owner_headers,
    ).json()

    # Calendar rejects invalid window
    assert (
        client.get(
            "/api/v1/calendar",
            params={"workspace_id": ws_id, "from": ev_end, "to": ev_start},
            headers=owner_headers,
        ).status_code
        == 422
    )

    # Calendar returns both task and event in window
    cal_from = now.isoformat()
    cal_to = (now + timedelta(days=5)).isoformat()
    cal_res = client.get(
        "/api/v1/calendar",
        params={"workspace_id": ws_id, "from": cal_from, "to": cal_to},
        headers=owner_headers,
    )
    assert cal_res.status_code == 200
    cal_items = cal_res.json()["items"]
    assert len(cal_items) == 2
    assert cal_items[0]["item_type"] == "task"
    assert cal_items[0]["id"] == task["id"]
    assert cal_items[1]["item_type"] == "event"
    assert cal_items[1]["id"] == event["id"]
    assert cal_items[1]["timezone"] == "Asia/Kolkata"

    # Cross-workspace calendar rejected
    assert (
        client.get(
            "/api/v1/calendar",
            params={"workspace_id": ws_id, "from": cal_from, "to": cal_to},
            headers=outsider_headers,
        ).status_code
        == 403
    )

    # Create notes linked to project & event
    foreign_proj = client.post(
        "/api/v1/projects",
        json={"workspace_id": other_ws["id"], "name": "Foreign"},
        headers=outsider_headers,
    ).json()
    assert (
        client.post(
            "/api/v1/notes",
            json={
                "workspace_id": ws_id,
                "title": "Bad note",
                "project_id": foreign_proj["id"],
            },
            headers=owner_headers,
        ).status_code
        == 400
    )

    note_res = client.post(
        "/api/v1/notes",
        json={
            "workspace_id": ws_id,
            "title": "Sync Meeting Minutes",
            "content": "Agreed on schema migrations and testing strategy.",
            "project_id": project["id"],
            "event_id": event["id"],
        },
        headers=owner_headers,
    )
    assert note_res.status_code == 201
    note = note_res.json()
    assert note["project"]["id"] == project["id"]
    assert note["event"]["id"] == event["id"]

    # Search & filter notes
    search_notes = client.get(
        f"/api/v1/notes?workspace_id={ws_id}&search=migrations&event_id={event['id']}",
        headers=owner_headers,
    )
    assert search_notes.status_code == 200
    assert search_notes.json()["total"] == 1

    # Update note
    patch_note = client.patch(
        f"/api/v1/notes/{note['id']}",
        json={"title": "Updated Sync Minutes"},
        headers=owner_headers,
    )
    assert patch_note.status_code == 200
    assert patch_note.json()["title"] == "Updated Sync Minutes"

    # Events cannot be deleted; archiving preserves the note link
    assert (
        client.delete(
            f"/api/v1/events/{event['id']}", headers=owner_headers
        ).status_code
        == 403
    )
    assert (
        client.post(
            f"/api/v1/events/{event['id']}/archive", headers=owner_headers
        ).status_code
        == 200
    )
    note_after = client.get(
        f"/api/v1/notes/{note['id']}", headers=owner_headers
    ).json()
    assert note_after["event"]["id"] == event["id"]
    assert note_after["project"]["id"] == project["id"]
    assert (
        client.post(
            f"/api/v1/events/{event['id']}/restore", headers=owner_headers
        ).status_code
        == 200
    )

    # Delete note
    assert (
        client.delete(
            f"/api/v1/notes/{note['id']}", headers=owner_headers
        ).status_code
        == 204
    )
    assert (
        client.get(
            f"/api/v1/notes/{uuid4()}", headers=owner_headers
        ).status_code
        == 404
    )
