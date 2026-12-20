from __future__ import annotations

from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs
from uuid import UUID

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.models.email_log import EmailLog
from app.models.notification import Notification
from app.models.user import User
from app.models.workspace import WorkspaceMember, WorkspaceRole
from app.services.email.provider import InMemoryEmailProvider, get_email_provider
from app.services.email.scheduler import run_scheduled_reminders
from app.services.email.service import EmailService


def _register_verified(
    client: TestClient, full_name: str, email: str, password: str = "StrongPass123!"
) -> dict:
    response = client.post(
        "/api/v1/auth/register",
        json={"full_name": full_name, "email": email, "password": password},
    )
    assert response.status_code == 201
    provider = get_email_provider()
    assert isinstance(provider, InMemoryEmailProvider)
    token = ""
    for msg in reversed(provider.sent_messages):
        if (
            msg.recipient == email.strip().lower()
            and msg.email_type == "email_verification"
        ):
            for line in msg.text_body.splitlines():
                if "token=" in line:
                    raw = line.split("token=")[-1].strip()
                    token = parse_qs(f"token={raw}")["token"][0]
                    break
            break
    assert token
    verify = client.post("/api/v1/auth/verify-email", json={"token": token})
    assert verify.status_code == 200
    login = client.post(
        "/api/v1/auth/login", json={"email": email, "password": password}
    )
    assert login.status_code == 200
    return login.json()


def _headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _user_id(auth: dict) -> str:
    return auth["user"]["id"]


def _create_workspace(client: TestClient, token: str, name: str) -> str:
    response = client.post(
        "/api/v1/workspaces", json={"name": name}, headers=_headers(token)
    )
    assert response.status_code == 201
    return response.json()["id"]


def _add_member(
    db_session: Session, ws_id: str, auth: dict, role: WorkspaceRole
) -> None:
    db_session.add(
        WorkspaceMember(
            workspace_id=UUID(ws_id),
            user_id=UUID(_user_id(auth)),
            role=role,
        )
    )
    db_session.commit()


def _recipients_for(provider: InMemoryEmailProvider, email_type: str) -> set[str]:
    return {
        msg.recipient
        for msg in provider.sent_messages
        if msg.email_type == email_type
    }


def _latest_log(
    db_session: Session, recipient: str, email_type: str
) -> EmailLog | None:
    db_session.expire_all()
    rows = list(
        db_session.scalars(
            select(EmailLog).where(
                EmailLog.recipient == recipient.strip().lower(),
                EmailLog.email_type == email_type,
            )
        ).all()
    )
    if not rows:
        return None
    rows.sort(key=lambda row: (row.created_at, str(row.id)))
    return rows[-1]


def test_email_authorization_for_removed_inactive_and_non_members(
    client: TestClient, db_session: Session
) -> None:
    provider = get_email_provider()
    assert isinstance(provider, InMemoryEmailProvider)

    owner = _register_verified(client, "Owner", "p5-owner@example.com")
    member = _register_verified(client, "Member", "p5-member@example.com")
    inactive = _register_verified(client, "Inactive", "p5-inactive@example.com")
    viewer = _register_verified(client, "Viewer", "p5-viewer@example.com")

    owner_h = _headers(owner["access_token"])
    ws_id = _create_workspace(client, owner["access_token"], "Phase 5 Auth WS")
    _add_member(db_session, ws_id, member, WorkspaceRole.MEMBER)
    _add_member(db_session, ws_id, inactive, WorkspaceRole.MEMBER)
    _add_member(db_session, ws_id, viewer, WorkspaceRole.VIEWER)

    # Invitation emails to non-members must keep working.
    provider.sent_messages.clear()
    invite_res = client.post(
        f"/api/v1/workspaces/{ws_id}/invitations",
        json={"email": "p5-nonmember@example.com", "role": "member"},
        headers=owner_h,
    )
    assert invite_res.status_code == 201
    assert _recipients_for(provider, "workspace_invitation") == {
        "p5-nonmember@example.com"
    }

    base_now = datetime(2026, 12, 20, 12, 0, tzinfo=UTC)
    project = client.post(
        "/api/v1/projects",
        json={
            "workspace_id": ws_id,
            "name": "P5 Project",
            "member_ids": [_user_id(member), _user_id(inactive)],
        },
        headers=owner_h,
    )
    assert project.status_code == 201
    project_id = project.json()["id"]

    event = client.post(
        "/api/v1/events",
        json={
            "workspace_id": ws_id,
            "title": "P5 Event",
            "starts_at": (base_now + timedelta(days=2)).isoformat(),
            "ends_at": (base_now + timedelta(days=2, hours=1)).isoformat(),
            "timezone": "UTC",
            "participant_ids": [
                _user_id(member),
                _user_id(inactive),
                _user_id(viewer),
            ],
        },
        headers=owner_h,
    )
    assert event.status_code == 201
    event_id = event.json()["id"]

    task = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "P5 Reminder Task",
            "assignee_id": _user_id(member),
            "due_date": (base_now + timedelta(minutes=30)).isoformat(),
        },
        headers=owner_h,
    )
    assert task.status_code == 201

    # Inactive users must not get workspace-related emails.
    inactive_uuid = UUID(_user_id(inactive))
    inactive_user = db_session.get(User, inactive_uuid)
    assert inactive_user is not None
    inactive_user.is_active = False
    db_session.commit()
    db_session.expire_all()
    provider.sent_messages.clear()

    assert client.patch(
        f"/api/v1/projects/{project_id}",
        json={"name": "P5 Project v2"},
        headers=owner_h,
    ).status_code == 200
    assert _recipients_for(provider, "project_updated") == {"p5-member@example.com"}

    provider.sent_messages.clear()
    assert client.patch(
        f"/api/v1/events/{event_id}",
        json={"location_or_url": "Room 1"},
        headers=owner_h,
    ).status_code == 200
    assert _recipients_for(provider, "event_updated") == {
        "p5-member@example.com",
        "p5-viewer@example.com",
    }

    # Removing a member still sends the explicit membership-removal email.
    provider.sent_messages.clear()
    remove_res = client.delete(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(member)}",
        headers=owner_h,
    )
    assert remove_res.status_code == 204
    assert _recipients_for(provider, "workspace_member_removed") == {
        "p5-member@example.com"
    }

    # Removed members stop receiving project and event emails.
    provider.sent_messages.clear()
    assert client.patch(
        f"/api/v1/projects/{project_id}",
        json={"name": "P5 Project v3"},
        headers=owner_h,
    ).status_code == 200
    assert "p5-member@example.com" not in {
        msg.recipient for msg in provider.sent_messages
    }

    provider.sent_messages.clear()
    assert client.patch(
        f"/api/v1/events/{event_id}",
        json={"location_or_url": "Room 2"},
        headers=owner_h,
    ).status_code == 200
    assert _recipients_for(provider, "event_updated") == {"p5-viewer@example.com"}

    provider.sent_messages.clear()
    assert client.post(
        f"/api/v1/events/{event_id}/archive", headers=owner_h
    ).status_code == 200
    assert "p5-member@example.com" not in _recipients_for(
        provider, "event_cancelled"
    )
    assert "p5-viewer@example.com" in _recipients_for(provider, "event_cancelled")

    # Removed members stop receiving scheduled task reminders.
    provider.sent_messages.clear()
    run_scheduled_reminders(
        db_session, Settings(_env_file=None, EMAIL_ENABLED=True), now=base_now
    )
    task_reminder_recipients = _recipients_for(provider, "task_reminder")
    assert "p5-member@example.com" not in task_reminder_recipients
    assert "p5-owner@example.com" in task_reminder_recipients


def test_viewer_never_receives_task_emails_but_keeps_event_and_workspace_mail(
    client: TestClient, db_session: Session
) -> None:
    provider = get_email_provider()
    assert isinstance(provider, InMemoryEmailProvider)

    owner = _register_verified(client, "Owner", "p5-v-owner@example.com")
    member = _register_verified(client, "Member", "p5-v-member@example.com")
    owner_h = _headers(owner["access_token"])

    ws_id = _create_workspace(client, owner["access_token"], "Phase 5 Viewer WS")

    # Invitation accept flow keeps sending the invitation email.
    provider.sent_messages.clear()
    invite_res = client.post(
        f"/api/v1/workspaces/{ws_id}/invitations",
        json={"email": "p5-v-member@example.com", "role": "member"},
        headers=owner_h,
    )
    assert invite_res.status_code == 201
    assert _recipients_for(provider, "workspace_invitation") == {
        "p5-v-member@example.com"
    }
    accept_res = client.post(
        "/api/v1/workspaces/invitations/accept",
        json={"token": invite_res.json()["token"]},
        headers=_headers(member["access_token"]),
    )
    assert accept_res.status_code == 200

    base_now = datetime(2026, 12, 20, 12, 0, tzinfo=UTC)
    provider.sent_messages.clear()
    task = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Viewer stale task",
            "assignee_id": _user_id(member),
            "status": "in_progress",
            "due_date": (base_now + timedelta(minutes=30)).isoformat(),
        },
        headers=owner_h,
    )
    assert task.status_code == 201
    task_id = task.json()["id"]
    assert _recipients_for(provider, "task_assigned") == {
        "p5-v-member@example.com"
    }

    # Demote the assignee to Viewer. Old task assignment remains, but emails stop.
    assert client.patch(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(member)}",
        json={"role": "viewer"},
        headers=owner_h,
    ).status_code == 200
    viewer_notes = client.get(
        "/api/v1/notifications", headers=_headers(member["access_token"])
    ).json()["items"]
    assert "workspace_role_changed" in [item["type"] for item in viewer_notes]

    provider.sent_messages.clear()
    run_scheduled_reminders(
        db_session, Settings(_env_file=None, EMAIL_ENABLED=True), now=base_now
    )
    assert "p5-v-member@example.com" not in _recipients_for(
        provider, "task_reminder"
    )
    assert "p5-v-member@example.com" not in _recipients_for(
        provider, "task_overdue"
    )
    # The active Owner creator is still eligible for the reminder fallback.
    assert "p5-v-owner@example.com" in _recipients_for(provider, "task_reminder")

    # Completion emails must also skip a stale Viewer assignee.
    provider.sent_messages.clear()
    complete_res = client.patch(
        f"/api/v1/tasks/{task_id}",
        json={"status": "completed"},
        headers=owner_h,
    )
    assert complete_res.status_code == 200
    assert _recipients_for(provider, "task_completed") == set()

    # Viewers still receive permitted event emails.
    provider.sent_messages.clear()
    event = client.post(
        "/api/v1/events",
        json={
            "workspace_id": ws_id,
            "title": "Viewer event",
            "starts_at": (base_now + timedelta(minutes=30)).isoformat(),
            "ends_at": (base_now + timedelta(minutes=90)).isoformat(),
            "timezone": "UTC",
            "participant_ids": [_user_id(member)],
        },
        headers=owner_h,
    )
    assert event.status_code == 201
    assert _recipients_for(provider, "event_invitation") == {
        "p5-v-member@example.com"
    }

    provider.sent_messages.clear()
    run_scheduled_reminders(
        db_session, Settings(_env_file=None, EMAIL_ENABLED=True), now=base_now
    )
    assert _recipients_for(provider, "event_reminder") == {
        "p5-v-member@example.com",
        "p5-v-owner@example.com",
    }
    db_session.expire_all()
    viewer_uuid = UUID(_user_id(member))
    viewer_event_notes = db_session.scalars(
        select(Notification).where(
            Notification.user_id == viewer_uuid,
            Notification.type == "event_reminder",
        )
    ).all()
    assert len(viewer_event_notes) >= 1

    # Explicit membership-removal mail still reaches the removed Viewer.
    provider.sent_messages.clear()
    assert client.delete(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(member)}",
        headers=owner_h,
    ).status_code == 204
    assert _recipients_for(provider, "workspace_member_removed") == {
        "p5-v-member@example.com"
    }


def test_direct_email_idempotency_keys_are_stable_and_distinct(
    client: TestClient, db_session: Session
) -> None:
    provider = get_email_provider()
    assert isinstance(provider, InMemoryEmailProvider)

    owner = _register_verified(client, "Owner", "p5-i-owner@example.com")
    member = _register_verified(client, "Member", "p5-i-member@example.com")
    admin = _register_verified(client, "Admin", "p5-i-admin@example.com")
    owner_h = _headers(owner["access_token"])
    admin_h = _headers(admin["access_token"])

    ws_id = _create_workspace(client, owner["access_token"], "Phase 5 Idempotency WS")
    _add_member(db_session, ws_id, member, WorkspaceRole.MEMBER)
    _add_member(db_session, ws_id, admin, WorkspaceRole.ADMIN)

    base_now = datetime(2026, 12, 20, 12, 0, tzinfo=UTC)
    provider.sent_messages.clear()

    # Task assignment + reassignment + completion have deterministic keys.
    task = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Idempotent task",
            "assignee_id": _user_id(member),
            "status": "in_progress",
            "due_date": (base_now + timedelta(days=2)).isoformat(),
        },
        headers=owner_h,
    )
    assert task.status_code == 201
    task_id = task.json()["id"]
    assign_log = _latest_log(db_session, "p5-i-member@example.com", "task_assigned")
    assert assign_log is not None
    assert assign_log.idempotency_key == (
        f"task-assigned:{task_id}:{_user_id(member)}"
    )
    sent_count = len(provider.sent_messages)
    service = EmailService()
    duplicate = service.enqueue_email(
        db_session,
        recipient="p5-i-member@example.com",
        rendered=service.build_task_assigned_email(
            recipient_name="Member",
            task_id=task_id,
            task_title="Idempotent task",
            task_description=None,
            assigned_by_name="Owner",
            due_date_label=None,
            workspace_name="Phase 5 Idempotency WS",
        ),
        category="task",
        user_id=UUID(_user_id(member)),
        idempotency_key=assign_log.idempotency_key,
    )
    assert duplicate is None
    assert len(provider.sent_messages) == sent_count

    provider.sent_messages.clear()
    assert client.patch(
        f"/api/v1/tasks/{task_id}",
        json={"assignee_id": _user_id(admin)},
        headers=owner_h,
    ).status_code == 200
    reassign_log = _latest_log(db_session, "p5-i-admin@example.com", "task_reassigned")
    assert reassign_log is not None
    assert reassign_log.idempotency_key is not None
    assert reassign_log.idempotency_key.startswith(f"task-assigned:{task_id}:")
    assert reassign_log.idempotency_key.endswith(_user_id(admin))
    assert reassign_log.idempotency_key != assign_log.idempotency_key

    provider.sent_messages.clear()
    assert client.patch(
        f"/api/v1/tasks/{task_id}",
        json={"status": "completed"},
        headers=owner_h,
    ).status_code == 200
    completed_log = _latest_log(db_session, "p5-i-admin@example.com", "task_completed")
    assert completed_log is not None
    assert completed_log.idempotency_key is not None
    assert completed_log.idempotency_key.startswith(f"task-completed:{task_id}:")

    # Project assignment, update, repeated update, and completion.
    provider.sent_messages.clear()
    project = client.post(
        "/api/v1/projects",
        json={
            "workspace_id": ws_id,
            "name": "Idempotent project",
            "member_ids": [_user_id(member)],
        },
        headers=owner_h,
    )
    assert project.status_code == 201
    project_id = project.json()["id"]
    project_assign_log = _latest_log(
        db_session, "p5-i-member@example.com", "project_assigned"
    )
    assert project_assign_log is not None
    assert project_assign_log.idempotency_key == (
        f"project-assigned:{project_id}:{_user_id(member)}"
    )

    provider.sent_messages.clear()
    assert client.patch(
        f"/api/v1/projects/{project_id}",
        json={"name": "Idempotent project v2"},
        headers=owner_h,
    ).status_code == 200
    first_update_log = _latest_log(
        db_session, "p5-i-member@example.com", "project_updated"
    )
    assert first_update_log is not None
    assert first_update_log.idempotency_key is not None
    assert first_update_log.idempotency_key.startswith(
        f"project-updated:{project_id}:"
    )

    provider.sent_messages.clear()
    assert client.patch(
        f"/api/v1/projects/{project_id}",
        json={"name": "Idempotent project v3"},
        headers=owner_h,
    ).status_code == 200
    second_update_log = _latest_log(
        db_session, "p5-i-member@example.com", "project_updated"
    )
    assert second_update_log is not None
    assert second_update_log.idempotency_key is not None
    assert second_update_log.idempotency_key != first_update_log.idempotency_key

    provider.sent_messages.clear()
    assert client.patch(
        f"/api/v1/projects/{project_id}",
        json={"status": "completed"},
        headers=admin_h,
    ).status_code == 200
    project_completed_log = _latest_log(
        db_session, "p5-i-owner@example.com", "project_completed"
    )
    assert project_completed_log is not None
    assert project_completed_log.idempotency_key is not None
    assert project_completed_log.idempotency_key.startswith(
        f"project-completed:{project_id}:"
    )

    # Event invitation and repeated updates use distinct stable keys.
    provider.sent_messages.clear()
    start = base_now + timedelta(days=3)
    event = client.post(
        "/api/v1/events",
        json={
            "workspace_id": ws_id,
            "title": "Idempotent event",
            "starts_at": start.isoformat(),
            "ends_at": (start + timedelta(hours=1)).isoformat(),
            "timezone": "UTC",
            "participant_ids": [_user_id(member)],
        },
        headers=owner_h,
    )
    assert event.status_code == 201
    event_id = event.json()["id"]
    event_invite_log = _latest_log(
        db_session, "p5-i-member@example.com", "event_invitation"
    )
    assert event_invite_log is not None
    assert event_invite_log.idempotency_key == (
        f"event-invitation:{event_id}:{_user_id(member)}"
    )

    provider.sent_messages.clear()
    assert client.patch(
        f"/api/v1/events/{event_id}",
        json={"location_or_url": "Room A"},
        headers=owner_h,
    ).status_code == 200
    first_event_update = _latest_log(
        db_session, "p5-i-member@example.com", "event_updated"
    )
    assert first_event_update is not None
    assert first_event_update.idempotency_key is not None
    assert first_event_update.idempotency_key.startswith(
        f"event-updated:{event_id}:"
    )

    provider.sent_messages.clear()
    assert client.patch(
        f"/api/v1/events/{event_id}",
        json={"location_or_url": "Room B"},
        headers=owner_h,
    ).status_code == 200
    second_event_update = _latest_log(
        db_session, "p5-i-member@example.com", "event_updated"
    )
    assert second_event_update is not None
    assert second_event_update.idempotency_key is not None
    assert second_event_update.idempotency_key != first_event_update.idempotency_key

    # Membership-removal email also has a stable deterministic key.
    provider.sent_messages.clear()
    assert client.delete(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(member)}",
        headers=owner_h,
    ).status_code == 204
    removed_log = _latest_log(
        db_session, "p5-i-member@example.com", "workspace_member_removed"
    )
    assert removed_log is not None
    assert removed_log.idempotency_key is not None
    assert removed_log.idempotency_key.startswith("workspace-member-removed:")
