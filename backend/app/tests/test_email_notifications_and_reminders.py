from __future__ import annotations

from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs
from uuid import UUID

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.models.workspace import WorkspaceMember, WorkspaceRole
from app.services.email.provider import InMemoryEmailProvider, get_email_provider
from app.services.email.scheduler import run_scheduled_reminders


def _register_verify_login(
    client: TestClient, full_name: str, email: str, password: str = "StrongPass123!"
) -> dict:
    assert (
        client.post(
            "/api/v1/auth/register",
            json={"full_name": full_name, "email": email, "password": password},
        ).status_code
        == 201
    )
    provider = get_email_provider()
    assert isinstance(provider, InMemoryEmailProvider)
    token = ""
    for msg in reversed(provider.sent_messages):
        if msg.recipient == email.strip().lower() and msg.email_type == "email_verification":
            for line in msg.text_body.splitlines():
                if "token=" in line:
                    token = parse_qs(f"token={line.split('token=')[-1].strip()}")["token"][0]
                    break
            break
    assert token
    assert client.post("/api/v1/auth/verify-email", json={"token": token}).status_code == 200
    login_res = client.post(
        "/api/v1/auth/login", json={"email": email, "password": password}
    )
    assert login_res.status_code == 200
    return login_res.json()


def _headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_workspace_task_project_and_event_email_triggers(
    client: TestClient, db_session: Session
) -> None:
    provider = get_email_provider()
    assert isinstance(provider, InMemoryEmailProvider)

    owner = _register_verify_login(client, "WS Owner", "wsowner@example.com")
    admin = _register_verify_login(client, "WS Admin", "wsadmin@example.com")
    member = _register_verify_login(client, "WS Member", "wsmember@example.com")

    ws_res = client.post(
        "/api/v1/workspaces",
        json={"name": "Engineering Hub"},
        headers=_headers(owner["access_token"]),
    )
    assert ws_res.status_code == 201
    ws_id = ws_res.json()["id"]

    # Add admin directly as WorkspaceRole.ADMIN so owner != inviter later
    db_session.add(
        WorkspaceMember(
            workspace_id=UUID(ws_id),
            user_id=UUID(admin["user"]["id"]),
            role=WorkspaceRole.ADMIN,
        )
    )
    db_session.commit()
    provider.sent_messages.clear()

    # 1. Workspace: admin invites member -> invitation sent; member accepts ->
    #    admin gets invitation_accepted (no duplicate member_added), owner gets member_added.
    inv_res = client.post(
        f"/api/v1/workspaces/{ws_id}/invitations",
        json={"email": "wsmember@example.com", "role": "member"},
        headers=_headers(admin["access_token"]),
    )
    assert inv_res.status_code == 201
    inv_token = inv_res.json()["token"]
    assert any(
        m.recipient == "wsmember@example.com" and m.email_type == "workspace_invitation"
        for m in provider.sent_messages
    )

    provider.sent_messages.clear()
    acc_res = client.post(
        "/api/v1/workspaces/invitations/accept",
        json={"token": inv_token},
        headers=_headers(member["access_token"]),
    )
    assert acc_res.status_code == 200
    admin_accept_msgs = [
        m for m in provider.sent_messages if m.recipient == "wsadmin@example.com"
    ]
    owner_added_msgs = [
        m for m in provider.sent_messages if m.recipient == "wsowner@example.com"
    ]
    assert [m.email_type for m in admin_accept_msgs] == ["workspace_invitation_accepted"]
    assert [m.email_type for m in owner_added_msgs] == ["workspace_member_added"]
    assert not any(
        m.recipient == "wsmember@example.com" for m in provider.sent_messages
    )

    # 2. Tasks: assign to member -> reassign to admin -> completed by admin (notifies owner creator + admin excluded)
    provider.sent_messages.clear()
    due_iso = (datetime.now(UTC) + timedelta(days=2)).isoformat()
    task_res = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Finalize API docs",
            "description": "Review endpoints",
            "assignee_id": member["user"]["id"],
            "due_date": due_iso,
            "status": "in_progress",
        },
        headers=_headers(owner["access_token"]),
    )
    assert task_res.status_code == 201
    task_id = task_res.json()["id"]
    assert any(
        m.recipient == "wsmember@example.com" and m.email_type == "task_assigned"
        for m in provider.sent_messages
    )

    provider.sent_messages.clear()
    assert (
        client.patch(
            f"/api/v1/tasks/{task_id}",
            json={"assignee_id": admin["user"]["id"]},
            headers=_headers(owner["access_token"]),
        ).status_code
        == 200
    )
    assert any(
        m.recipient == "wsadmin@example.com" and m.email_type == "task_reassigned"
        for m in provider.sent_messages
    )

    provider.sent_messages.clear()
    assert (
        client.patch(
            f"/api/v1/tasks/{task_id}",
            json={"status": "completed"},
            headers=_headers(admin["access_token"]),
        ).status_code
        == 200
    )
    assert [
        (m.recipient, m.email_type) for m in provider.sent_messages
    ] == [("wsowner@example.com", "task_completed")]

    # 3. Projects: assign member -> update details -> complete by member
    provider.sent_messages.clear()
    proj_res = client.post(
        "/api/v1/projects",
        json={
            "workspace_id": ws_id,
            "name": "Email Launch",
            "member_ids": [member["user"]["id"]],
            "due_date": (datetime.now(UTC) + timedelta(days=5)).date().isoformat(),
        },
        headers=_headers(owner["access_token"]),
    )
    assert proj_res.status_code == 201
    project_id = proj_res.json()["id"]
    assert any(
        m.recipient == "wsmember@example.com" and m.email_type == "project_assigned"
        for m in provider.sent_messages
    )

    provider.sent_messages.clear()
    assert (
        client.patch(
            f"/api/v1/projects/{project_id}",
            json={"name": "Email Launch v2"},
            headers=_headers(owner["access_token"]),
        ).status_code
        == 200
    )
    assert any(
        m.recipient == "wsmember@example.com" and m.email_type == "project_updated"
        for m in provider.sent_messages
    )

    provider.sent_messages.clear()
    assert (
        client.patch(
            f"/api/v1/projects/{project_id}",
            json={"status": "completed"},
            headers=_headers(member["access_token"]),
        ).status_code
        == 403
    )
    assert not provider.sent_messages
    assert (
        client.patch(
            f"/api/v1/projects/{project_id}",
            json={"status": "completed"},
            headers=_headers(admin["access_token"]),
        ).status_code
        == 200
    )
    completed_recipients = {
        m.recipient: m.email_type for m in provider.sent_messages
    }
    assert completed_recipients == {
        "wsowner@example.com": "project_completed",
    }

    # 4. Events: invite member -> update event -> archive event queues cancelled emails
    provider.sent_messages.clear()
    evt_start = datetime.now(UTC) + timedelta(days=3)
    evt_end = evt_start + timedelta(hours=1)
    evt_res = client.post(
        "/api/v1/events",
        json={
            "workspace_id": ws_id,
            "title": "Architecture Sync",
            "starts_at": evt_start.isoformat(),
            "ends_at": evt_end.isoformat(),
            "timezone": "Asia/Kolkata",
            "location_or_url": "https://meet.example.com/arch",
            "participant_ids": [member["user"]["id"]],
        },
        headers=_headers(owner["access_token"]),
    )
    assert evt_res.status_code == 201
    event_id = evt_res.json()["id"]
    assert any(
        m.recipient == "wsmember@example.com"
        and m.email_type == "event_invitation"
        and "Asia/Kolkata" in m.text_body
        for m in provider.sent_messages
    )

    provider.sent_messages.clear()
    assert (
        client.patch(
            f"/api/v1/events/{event_id}",
            json={"location_or_url": "Room 402"},
            headers=_headers(owner["access_token"]),
        ).status_code
        == 200
    )
    assert any(
        m.recipient == "wsmember@example.com" and m.email_type == "event_updated"
        for m in provider.sent_messages
    )

    provider.sent_messages.clear()
    assert (
        client.delete(
            f"/api/v1/events/{event_id}",
            headers=_headers(owner["access_token"]),
        ).status_code
        == 403
    )
    assert (
        client.post(
            f"/api/v1/events/{event_id}/archive",
            headers=_headers(owner["access_token"]),
        ).status_code
        == 200
    )
    assert [
        (m.recipient, m.email_type) for m in provider.sent_messages
    ] == [("wsmember@example.com", "event_cancelled")]

    # 5. Workspace member removed
    provider.sent_messages.clear()
    assert (
        client.delete(
            f"/api/v1/workspaces/{ws_id}/members/{member['user']['id']}",
            headers=_headers(owner["access_token"]),
        ).status_code
        == 204
    )
    assert any(
        m.recipient == "wsmember@example.com"
        and m.email_type == "workspace_member_removed"
        for m in provider.sent_messages
    )

    # No public email log exposure
    assert (
        client.get("/api/v1/email-logs", headers=_headers(owner["access_token"])).status_code
        == 404
    )


def test_email_preferences_and_scheduled_reminders_deduplication(
    client: TestClient, db_session: Session
) -> None:
    provider = get_email_provider()
    assert isinstance(provider, InMemoryEmailProvider)

    owner = _register_verify_login(client, "Pref Owner", "prefowner@example.com")
    assignee = _register_verify_login(client, "Pref Member", "prefmember@example.com")

    ws_id = client.post(
        "/api/v1/workspaces",
        json={"name": "Reminders WS"},
        headers=_headers(owner["access_token"]),
    ).json()["id"]
    inv_token = client.post(
        f"/api/v1/workspaces/{ws_id}/invitations",
        json={"email": "prefmember@example.com", "role": "member"},
        headers=_headers(owner["access_token"]),
    ).json()["token"]
    assert (
        client.post(
            "/api/v1/workspaces/invitations/accept",
            json={"token": inv_token},
            headers=_headers(assignee["access_token"]),
        ).status_code
        == 200
    )

    # Disable task emails for assignee -> task assignment is skipped, security email still sends
    prefs_get = client.get(
        "/api/v1/users/me/email-preferences",
        headers=_headers(assignee["access_token"]),
    )
    assert prefs_get.status_code == 200
    assert prefs_get.json()["task_emails"] is True

    prefs_patch = client.patch(
        "/api/v1/users/me/email-preferences",
        json={"task_emails": False},
        headers=_headers(assignee["access_token"]),
    )
    assert prefs_patch.status_code == 200
    assert prefs_patch.json()["task_emails"] is False

    provider.sent_messages.clear()
    base_now = datetime(2026, 12, 20, 12, 0, tzinfo=UTC)
    skipped_task_res = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Suppressed task mail",
            "assignee_id": assignee["user"]["id"],
            "due_date": (base_now + timedelta(minutes=30)).isoformat(),
        },
        headers=_headers(owner["access_token"]),
    )
    assert skipped_task_res.status_code == 201
    assert not any(
        m.recipient == "prefmember@example.com" for m in provider.sent_messages
    )

    # Password reset still sends even with optional emails turned off
    assert (
        client.post(
            "/api/v1/auth/forgot-password",
            json={"email": "prefmember@example.com"},
        ).status_code
        == 200
    )
    assert any(
        m.recipient == "prefmember@example.com" and m.email_type == "password_reset"
        for m in provider.sent_messages
    )

    # Re-enable task emails and test scheduler timings (1h task, 24h project, 1h event, overdue once)
    assert (
        client.patch(
            "/api/v1/users/me/email-preferences",
            json={"task_emails": True},
            headers=_headers(assignee["access_token"]),
        ).status_code
        == 200
    )
    due_soon_task = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Imminent Task",
            "assignee_id": assignee["user"]["id"],
            "due_date": (base_now + timedelta(minutes=45)).isoformat(),
        },
        headers=_headers(owner["access_token"]),
    ).json()
    overdue_task = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Missed Task",
            "assignee_id": assignee["user"]["id"],
            "due_date": (base_now - timedelta(minutes=10)).isoformat(),
        },
        headers=_headers(owner["access_token"]),
    ).json()
    completed_task = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Already Done",
            "assignee_id": assignee["user"]["id"],
            "status": "in_progress",
            "due_date": (base_now + timedelta(minutes=20)).isoformat(),
        },
        headers=_headers(owner["access_token"]),
    ).json()
    completed_res = client.patch(
        f"/api/v1/tasks/{completed_task['id']}",
        json={"status": "completed"},
        headers=_headers(owner["access_token"]),
    )
    assert completed_res.status_code == 200
    completed_task = completed_res.json()
    assert completed_task["status"] == "completed"

    proj_due_tomorrow = (base_now + timedelta(days=1)).date().isoformat()
    assert (
        client.post(
            "/api/v1/projects",
            json={
                "workspace_id": ws_id,
                "name": "Tomorrow Deadline Project",
                "member_ids": [assignee["user"]["id"]],
                "due_date": proj_due_tomorrow,
            },
            headers=_headers(owner["access_token"]),
        ).status_code
        == 201
    )

    assert (
        client.post(
            "/api/v1/events",
            json={
                "workspace_id": ws_id,
                "title": "Standup Soon",
                "starts_at": (base_now + timedelta(minutes=40)).isoformat(),
                "ends_at": (base_now + timedelta(minutes=70)).isoformat(),
                "timezone": "UTC",
                "participant_ids": [assignee["user"]["id"]],
            },
            headers=_headers(owner["access_token"]),
        ).status_code
        == 201
    )

    provider.sent_messages.clear()
    sched_settings = Settings(_env_file=None, EMAIL_ENABLED=True)
    count_1 = run_scheduled_reminders(db_session, sched_settings, now=base_now)
    assert count_1 > 0

    types_sent = [
        (m.email_type, m.subject)
        for m in provider.sent_messages
        if m.recipient == "prefmember@example.com"
    ]
    assert ("task_reminder", "Task deadline approaching: Imminent Task") in types_sent
    assert ("task_overdue", "Task overdue: Missed Task") in types_sent
    assert ("project_reminder", "Project deadline approaching: Tomorrow Deadline Project") in types_sent
    assert ("event_reminder", "Upcoming event reminder: Standup Soon") in types_sent
    assert all("Already Done" not in subj for _, subj in types_sent)

    # Rerunning scheduler tick must NOT duplicate any reminder or overdue alert
    provider.sent_messages.clear()
    count_2 = run_scheduled_reminders(
        db_session, sched_settings, now=base_now + timedelta(minutes=5)
    )
    assert count_2 == 0
    assert provider.sent_messages == []

    # Rescheduling task deadline to a new time sends a fresh reminder once
    rescheduled_due = (base_now + timedelta(minutes=50)).isoformat()
    assert (
        client.patch(
            f"/api/v1/tasks/{due_soon_task['id']}",
            json={"due_date": rescheduled_due},
            headers=_headers(owner["access_token"]),
        ).status_code
        == 200
    )
    provider.sent_messages.clear()
    count_3 = run_scheduled_reminders(
        db_session, sched_settings, now=base_now + timedelta(minutes=10)
    )
    assert count_3 == 1
    assert [m.email_type for m in provider.sent_messages] == ["task_reminder"]
    assert overdue_task["id"]
