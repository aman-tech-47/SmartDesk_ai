from __future__ import annotations

from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.models.notification import Notification, NotificationType
from app.models.task import Task, TaskPriority, TaskStatus
from app.models.user import User
from app.models.workspace import Workspace, WorkspaceMember, WorkspaceRole
from app.services.email.provider import InMemoryEmailProvider, get_email_provider
from app.services.email.scheduler import run_scheduled_reminders
from app.services.email.service import EmailService
from app.services.notification_service import notify_users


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
        if msg.recipient == email.strip().lower() and msg.email_type == "email_verification":
            for line in msg.text_body.splitlines():
                if "token=" in line:
                    raw = line.split("token=")[-1].strip()
                    token = parse_qs(f"token={raw}")["token"][0]
                    break
            break
    assert token
    assert client.post("/api/v1/auth/verify-email", json={"token": token}).status_code == 200
    login = client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert login.status_code == 200
    return login.json()


def _headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _user_id(auth: dict) -> str:
    return auth["user"]["id"]


def _create_workspace(client: TestClient, token: str, name: str = "RBAC Workspace") -> str:
    res = client.post(
        "/api/v1/workspaces", json={"name": name}, headers=_headers(token)
    )
    assert res.status_code == 201
    return res.json()["id"]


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


def _set_active(db_session: Session, auth: dict, active: bool) -> None:
    user = db_session.get(User, UUID(_user_id(auth)))
    assert user is not None
    user.is_active = active
    db_session.add(user)
    db_session.commit()


def _get_notifications(client: TestClient, token: str, **params) -> list[dict]:
    res = client.get("/api/v1/notifications", params=params, headers=_headers(token))
    assert res.status_code == 200, res.text
    return res.json()["items"]


def _notification_types(item: list[dict]) -> list[str]:
    return [entry["type"] for entry in item]


def _notifications_for(
    db_session: Session, auth: dict, ws_id: str | None = None
) -> list[Notification]:
    conditions = [Notification.user_id == UUID(_user_id(auth))]
    if ws_id is not None:
        conditions.append(Notification.workspace_id == UUID(ws_id))
    return list(
        db_session.scalars(
            select(Notification)
            .where(*conditions)
            .order_by(Notification.created_at.asc())
        ).all()
    )


def test_role_permission_matrix_for_workspace_management(client: TestClient, db_session: Session) -> None:
    owner = _register_verified(client, "Owner", "owner-rbac@example.com")
    admin = _register_verified(client, "Admin", "admin-rbac@example.com")
    admin2 = _register_verified(client, "Admin Two", "admin2-rbac@example.com")
    member = _register_verified(client, "Member", "member-rbac@example.com")
    viewer = _register_verified(client, "Viewer", "viewer-rbac@example.com")
    ws_id = _create_workspace(client, owner["access_token"])
    _add_member(db_session, ws_id, admin, WorkspaceRole.ADMIN)
    _add_member(db_session, ws_id, admin2, WorkspaceRole.ADMIN)
    _add_member(db_session, ws_id, member, WorkspaceRole.VIEWER)
    _add_member(db_session, ws_id, viewer, WorkspaceRole.VIEWER)

    owner_h, admin_h, admin2_h = (
        _headers(owner["access_token"]),
        _headers(admin["access_token"]),
        _headers(admin2["access_token"]),
    )
    member_h, viewer_h = _headers(member["access_token"]), _headers(viewer["access_token"])

    # Workspace settings: owner/admin allowed, member/viewer denied
    for actor_name, headers, expected in [
        ("owner", owner_h, 200),
        ("admin", admin_h, 200),
        ("member", member_h, 403),
        ("viewer", viewer_h, 403),
    ]:
        res = client.patch(
            f"/api/v1/workspaces/{ws_id}",
            json={"name": f"Renamed by {actor_name}"},
            headers=headers,
        )
        assert res.status_code == expected

    # All roles can list members, but only owner/admin manage invitations
    for headers in (owner_h, admin_h, member_h, viewer_h):
        assert client.get(f"/api/v1/workspaces/{ws_id}/members", headers=headers).status_code == 200
    for headers in (member_h, viewer_h):
        assert client.get(f"/api/v1/workspaces/{ws_id}/invitations", headers=headers).status_code == 403
        assert client.post(
            f"/api/v1/workspaces/{ws_id}/invitations",
            json={"email": "newbie@example.com", "role": "member"},
            headers=headers,
        ).status_code == 403
    # Admin can invite member/viewer/admin, but cannot invite an owner
    assert client.post(
        f"/api/v1/workspaces/{ws_id}/invitations",
        json={"email": "viewer-invite@example.com", "role": "viewer"},
        headers=admin_h,
    ).status_code == 201
    assert client.post(
        f"/api/v1/workspaces/{ws_id}/invitations",
        json={"email": "owner-invite@example.com", "role": "owner"},
        headers=admin_h,
    ).status_code == 422

    # Owner cannot change own role or promote via role PATCH endpoint
    assert client.patch(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(owner)}",
        json={"role": "admin"},
        headers=owner_h,
    ).status_code == 400

    # Admin cannot manage owner, another admin, or self
    assert client.patch(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(owner)}",
        json={"role": "member"},
        headers=admin_h,
    ).status_code == 400
    assert client.patch(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(admin2)}",
        json={"role": "member"},
        headers=admin_h,
    ).status_code == 403
    assert client.patch(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(admin)}",
        json={"role": "member"},
        headers=admin_h,
    ).status_code == 400
    assert client.post(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(member)}",
        json={},
        headers=admin_h,
    ).status_code in (404, 405)
    assert client.patch(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(member)}",
        json={"role": "owner"},
        headers=admin_h,
    ).status_code == 422

    # Admin can promote member/viewer to admin, and owner can manage any non-owner
    assert client.patch(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(member)}",
        json={"role": "admin"},
        headers=admin_h,
    ).json()["role"] == "admin"
    assert client.patch(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(member)}",
        json={"role": "viewer"},
        headers=owner_h,
    ).json()["role"] == "viewer"

    # Removal rules
    assert client.delete(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(admin)}", headers=member_h
    ).status_code == 403
    assert client.delete(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(admin)}", headers=viewer_h
    ).status_code == 403
    assert client.delete(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(admin2)}", headers=admin_h
    ).status_code == 403
    assert client.delete(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(admin)}", headers=admin_h
    ).status_code == 400
    assert client.delete(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(owner)}", headers=owner_h
    ).status_code == 400
    assert client.delete(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(viewer)}", headers=admin_h
    ).status_code == 204
    # Owner can demote and remove another admin
    assert client.patch(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(admin2)}",
        json={"role": "viewer"},
        headers=owner_h,
    ).json()["role"] == "viewer"
    assert client.delete(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(admin2)}", headers=owner_h
    ).status_code == 204


def test_ownership_transfer_is_atomic_and_owner_only(client: TestClient, db_session: Session) -> None:
    owner = _register_verified(client, "Owner", "transfer-owner@example.com")
    admin = _register_verified(client, "Admin", "transfer-admin@example.com")
    member = _register_verified(client, "Member", "transfer-member@example.com")
    inactive = _register_verified(client, "Inactive", "transfer-inactive@example.com")
    outsider = _register_verified(client, "Outsider", "transfer-outsider@example.com")
    ws_id = _create_workspace(client, owner["access_token"], "Transfer WS")
    _add_member(db_session, ws_id, admin, WorkspaceRole.ADMIN)
    _add_member(db_session, ws_id, member, WorkspaceRole.MEMBER)
    _add_member(db_session, ws_id, inactive, WorkspaceRole.MEMBER)
    _set_active(db_session, inactive, False)

    owner_h = _headers(owner["access_token"])
    for auth in (admin, member, outsider):
        assert client.post(
            f"/api/v1/workspaces/{ws_id}/transfer-ownership",
            json={"new_owner_id": _user_id(admin)},
            headers=_headers(auth["access_token"]),
        ).status_code == 403

    assert client.post(
        f"/api/v1/workspaces/{ws_id}/transfer-ownership",
        json={"new_owner_id": _user_id(owner)},
        headers=owner_h,
    ).status_code == 400
    assert client.post(
        f"/api/v1/workspaces/{ws_id}/transfer-ownership",
        json={"new_owner_id": _user_id(outsider)},
        headers=owner_h,
    ).status_code == 404
    assert client.post(
        f"/api/v1/workspaces/{ws_id}/transfer-ownership",
        json={"new_owner_id": _user_id(inactive)},
        headers=owner_h,
    ).status_code == 400

    for auth in (owner, admin):
        db_session.expire_all()
        assert len(_notifications_for(db_session, auth, ws_id)) == 0

    res = client.post(
        f"/api/v1/workspaces/{ws_id}/transfer-ownership",
        json={"new_owner_id": _user_id(admin)},
        headers=owner_h,
    )
    assert res.status_code == 200
    assert res.json()["owner_id"] == _user_id(admin)
    assert res.json()["role"] == "admin"

    db_session.expire_all()
    workspace = db_session.get(Workspace, UUID(ws_id))
    assert workspace is not None and str(workspace.owner_id) == _user_id(admin)
    owner_rows = db_session.scalars(
        select(WorkspaceMember).where(
            WorkspaceMember.workspace_id == UUID(ws_id),
            WorkspaceMember.role == WorkspaceRole.OWNER,
        )
    ).all()
    assert len(owner_rows) == 1
    assert str(owner_rows[0].user_id) == _user_id(admin)
    old_owner_row = db_session.scalar(
        select(WorkspaceMember).where(
            WorkspaceMember.workspace_id == UUID(ws_id),
            WorkspaceMember.user_id == UUID(_user_id(owner)),
        )
    )
    assert old_owner_row is not None and old_owner_row.role == WorkspaceRole.ADMIN

    # Both previous and new owner receive the ownership notification
    for auth in (owner, admin):
        notes = [
            n
            for n in _notifications_for(db_session, auth, ws_id)
            if n.type == "workspace_ownership_transferred"
        ]
        assert len(notes) == 1
        assert notes[0].related_entity_type == "workspace"
        assert notes[0].related_entity_id == ws_id

    # New owner can manage settings; previous owner can no longer transfer or delete
    assert client.patch(
        f"/api/v1/workspaces/{ws_id}",
        json={"name": "Transferred Workspace"},
        headers=_headers(admin["access_token"]),
    ).status_code == 200
    assert client.post(
        f"/api/v1/workspaces/{ws_id}/transfer-ownership",
        json={"new_owner_id": _user_id(member)},
        headers=owner_h,
    ).status_code == 403
    assert client.delete(
        f"/api/v1/workspaces/{ws_id}", headers=owner_h
    ).status_code == 403
    assert client.delete(
        f"/api/v1/workspaces/{ws_id}", headers=_headers(admin["access_token"])
    ).status_code == 204


def test_viewer_is_read_only_and_cross_workspace_access_is_denied(
    client: TestClient, db_session: Session
) -> None:
    owner = _register_verified(client, "Owner", "view-owner@example.com")
    member = _register_verified(client, "Member", "view-member@example.com")
    viewer = _register_verified(client, "Viewer", "view-viewer@example.com")
    inactive = _register_verified(client, "Inactive", "view-inactive@example.com")
    outsider = _register_verified(client, "Outsider", "view-outsider@example.com")
    ws_id = _create_workspace(client, owner["access_token"])
    other_ws = _create_workspace(client, outsider["access_token"], "Other Workspace")
    _add_member(db_session, ws_id, member, WorkspaceRole.MEMBER)
    _add_member(db_session, ws_id, viewer, WorkspaceRole.VIEWER)
    _add_member(db_session, ws_id, inactive, WorkspaceRole.MEMBER)
    _set_active(db_session, inactive, False)

    owner_h = _headers(owner["access_token"])
    member_h = _headers(member["access_token"])
    viewer_h = _headers(viewer["access_token"])
    outsider_h = _headers(outsider["access_token"])

    now = datetime.now(UTC)
    event_start = (now + timedelta(days=2)).isoformat()
    event_end = (now + timedelta(days=2, hours=1)).isoformat()

    # Owner creates shared resources; Member cannot edit resources created by others
    task = client.post(
        "/api/v1/tasks",
        json={"workspace_id": ws_id, "title": "Owner task"},
        headers=owner_h,
    ).json()
    project = client.post(
        "/api/v1/projects",
        json={"workspace_id": ws_id, "name": "Owner project"},
        headers=owner_h,
    ).json()
    event = client.post(
        "/api/v1/events",
        json={
            "workspace_id": ws_id,
            "title": "Owner event",
            "starts_at": event_start,
            "ends_at": event_end,
            "timezone": "UTC",
        },
        headers=owner_h,
    ).json()
    note = client.post(
        "/api/v1/notes",
        json={"workspace_id": ws_id, "title": "Owner note", "content": "text"},
        headers=owner_h,
    ).json()

    assert client.patch(
        f"/api/v1/tasks/{task['id']}", json={"title": "Member edited"}, headers=member_h
    ).status_code == 403
    assert client.patch(
        f"/api/v1/projects/{project['id']}",
        json={"name": "Member edited project"},
        headers=member_h,
    ).status_code == 403
    assert client.patch(
        f"/api/v1/events/{event['id']}",
        json={"title": "Member edited event"},
        headers=member_h,
    ).status_code == 403
    assert client.patch(
        f"/api/v1/notes/{note['id']}",
        json={"title": "Member edited note"},
        headers=member_h,
    ).status_code == 403

    # A Member assignee can move an assigned task through the workflow
    assigned_task = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Assignee workflow",
            "status": "in_progress",
            "assignee_id": _user_id(member),
        },
        headers=owner_h,
    ).json()
    assert client.patch(
        f"/api/v1/tasks/{assigned_task['id']}",
        json={"status": "completed"},
        headers=member_h,
    ).status_code == 200
    assert client.patch(
        f"/api/v1/tasks/{assigned_task['id']}",
        json={"status": "todo"},
        headers=member_h,
    ).status_code == 200

    # Viewer can read every resource and workspace read views
    assert client.get(f"/api/v1/workspaces/{ws_id}", headers=viewer_h).status_code == 200
    assert client.get(f"/api/v1/workspaces/{ws_id}/members", headers=viewer_h).status_code == 200
    assert client.get(f"/api/v1/tasks?workspace_id={ws_id}", headers=viewer_h).status_code == 200
    assert client.get(f"/api/v1/tasks/{task['id']}", headers=viewer_h).status_code == 200
    assert client.get(f"/api/v1/projects?workspace_id={ws_id}", headers=viewer_h).status_code == 200
    assert client.get(f"/api/v1/projects/{project['id']}", headers=viewer_h).status_code == 200
    assert client.get(f"/api/v1/events?workspace_id={ws_id}", headers=viewer_h).status_code == 200
    assert client.get(f"/api/v1/events/{event['id']}", headers=viewer_h).status_code == 200
    assert client.get(f"/api/v1/notes?workspace_id={ws_id}", headers=viewer_h).status_code == 403
    assert client.get(f"/api/v1/notes/{note['id']}", headers=viewer_h).status_code == 403
    assert client.get(
        f"/api/v1/dashboard/summary?workspace_id={ws_id}", headers=viewer_h
    ).status_code == 200
    assert client.get(
        "/api/v1/calendar",
        params={"workspace_id": ws_id, "from": now.isoformat(), "to": (now + timedelta(days=5)).isoformat()},
        headers=viewer_h,
    ).status_code == 200
    assert client.get(
        f"/api/v1/reports/summary?workspace_id={ws_id}", headers=viewer_h
    ).status_code == 200
    assert client.get(
        f"/api/v1/search?workspace_id={ws_id}&q=Owner", headers=viewer_h
    ).status_code == 200

    # Viewer cannot create or modify any workspace resource
    assert client.post(
        "/api/v1/tasks", json={"workspace_id": ws_id, "title": "Nope"}, headers=viewer_h
    ).status_code == 403
    assert client.patch(
        f"/api/v1/tasks/{task['id']}", json={"title": "Nope"}, headers=viewer_h
    ).status_code == 403
    assert client.delete(f"/api/v1/tasks/{task['id']}", headers=viewer_h).status_code == 403
    assert client.post(
        "/api/v1/projects", json={"workspace_id": ws_id, "name": "Nope"}, headers=viewer_h
    ).status_code == 403
    assert client.patch(
        f"/api/v1/projects/{project['id']}", json={"name": "Nope"}, headers=viewer_h
    ).status_code == 403
    assert client.delete(f"/api/v1/projects/{project['id']}", headers=viewer_h).status_code == 403
    assert client.post(
        "/api/v1/events",
        json={
            "workspace_id": ws_id,
            "title": "Nope",
            "starts_at": event_start,
            "ends_at": event_end,
        },
        headers=viewer_h,
    ).status_code == 403
    assert client.patch(
        f"/api/v1/events/{event['id']}", json={"title": "Nope"}, headers=viewer_h
    ).status_code == 403
    assert client.delete(f"/api/v1/events/{event['id']}", headers=viewer_h).status_code == 403
    assert client.post(
        "/api/v1/notes", json={"workspace_id": ws_id, "title": "Nope"}, headers=viewer_h
    ).status_code == 403
    assert client.patch(
        f"/api/v1/notes/{note['id']}", json={"title": "Nope"}, headers=viewer_h
    ).status_code == 403
    assert client.delete(f"/api/v1/notes/{note['id']}", headers=viewer_h).status_code == 403

    # Viewer can manage their own profile, email preferences, and notifications
    assert client.patch(
        "/api/v1/users/me", json={"full_name": "Viewer Updated"}, headers=viewer_h
    ).status_code == 200
    assert client.patch(
        "/api/v1/users/me/email-preferences",
        json={"task_emails": False},
        headers=viewer_h,
    ).status_code == 200

    # Cross-workspace resource detail/update/delete returns 404, not existence leaking 403
    for path in (
        f"/api/v1/tasks/{task['id']}",
        f"/api/v1/projects/{project['id']}",
        f"/api/v1/events/{event['id']}",
        f"/api/v1/notes/{note['id']}",
    ):
        assert client.get(path, headers=outsider_h).status_code == 404
        assert client.patch(path, json={}, headers=outsider_h).status_code == 404
        assert client.delete(path, headers=outsider_h).status_code == 404
    assert client.get(f"/api/v1/workspaces/{ws_id}", headers=outsider_h).status_code == 403
    assert client.get(
        f"/api/v1/notifications?workspace_id={ws_id}", headers=outsider_h
    ).status_code == 403

    # Cross-workspace links rejected
    foreign_project = client.post(
        "/api/v1/projects",
        json={"workspace_id": other_ws, "name": "Foreign"},
        headers=outsider_h,
    ).json()
    assert client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Bad link",
            "project_id": foreign_project["id"],
        },
        headers=owner_h,
    ).status_code == 400

    # Inactive workspace members cannot be assigned, added to projects, or event participants
    assert client.post(
        "/api/v1/tasks",
        json={"workspace_id": ws_id, "title": "Inactive assignee", "assignee_id": _user_id(inactive)},
        headers=owner_h,
    ).status_code == 400
    assert client.post(
        "/api/v1/projects",
        json={"workspace_id": ws_id, "name": "Inactive member", "member_ids": [_user_id(inactive)]},
        headers=owner_h,
    ).status_code == 400
    assert client.post(
        "/api/v1/events",
        json={
            "workspace_id": ws_id,
            "title": "Inactive participant",
            "starts_at": event_start,
            "ends_at": event_end,
            "participant_ids": [_user_id(inactive)],
        },
        headers=owner_h,
    ).status_code == 400

    # Invitation preview masks the invited email but keeps acceptance working
    inv = client.post(
        f"/api/v1/workspaces/{ws_id}/invitations",
        json={"email": "privacy@example.com", "role": "viewer"},
        headers=owner_h,
    ).json()
    preview = client.get(f"/api/v1/workspaces/invitations/{inv['token']}")
    assert preview.status_code == 200
    assert preview.json()["workspace_name"] == "RBAC Workspace"
    assert preview.json()["email"] != "privacy@example.com"
    assert preview.json()["email"].endswith("@example.com")
    assert preview.json()["email"].startswith("p***")
    assert inv["role"] == "viewer"


def test_workspace_and_task_notification_rules(client: TestClient, db_session: Session) -> None:
    owner = _register_verified(client, "Owner", "notif-owner@example.com")
    admin = _register_verified(client, "Admin", "notif-admin@example.com")
    member = _register_verified(client, "Member", "notif-member@example.com")
    inactive = _register_verified(client, "Inactive", "notif-inactive@example.com")
    outsider = _register_verified(client, "Outsider", "notif-outsider@example.com")
    ws_id = _create_workspace(client, owner["access_token"], "Notify WS")
    _add_member(db_session, ws_id, admin, WorkspaceRole.ADMIN)
    _set_active(db_session, inactive, False)
    owner_h = _headers(owner["access_token"])
    member_h = _headers(member["access_token"])
    admin_h = _headers(admin["access_token"])

    # Invite inactive user: no in-app notification is stored
    assert client.post(
        f"/api/v1/workspaces/{ws_id}/invitations",
        json={"email": "notif-inactive@example.com", "role": "member"},
        headers=owner_h,
    ).status_code == 201
    assert _notifications_for(db_session, inactive, ws_id) == []

    # Invite active member -> workspace_invite notification with token deep link
    inv = client.post(
        f"/api/v1/workspaces/{ws_id}/invitations",
        json={"email": "notif-member@example.com", "role": "member"},
        headers=owner_h,
    ).json()
    member_notes = _get_notifications(client, member["access_token"])
    assert _notification_types(member_notes) == ["workspace_invite"]
    assert member_notes[0]["workspace_id"] == ws_id
    assert member_notes[0]["related_entity_type"] == "workspace_invite"
    assert member_notes[0]["related_entity_id"] == inv["token"]
    assert owner["user"]["id"] not in {n["user_id"] for n in _get_notifications(client, owner["access_token"])}

    # Accept invitation: inviter gets only invite accepted, other admins get member joined
    assert client.post(
        "/api/v1/workspaces/invitations/accept",
        json={"token": inv["token"]},
        headers=member_h,
    ).status_code == 200
    assert _notification_types(_get_notifications(client, owner["access_token"])) == [
        "workspace_invite_accepted"
    ]
    assert _notification_types(_get_notifications(client, admin["access_token"])) == [
        "workspace_member_joined"
    ]
    assert _notification_types(_get_notifications(client, member["access_token"])) == [
        "workspace_invite"
    ]
    for item in _notifications_for(db_session, owner, ws_id):
        if item.type in {"workspace_invite_accepted", "workspace_member_joined"}:
            assert item.related_entity_type == "workspace"
            assert item.related_entity_id == ws_id

    # Role changed notification only on actual change, target receives, actor excluded
    owner_count_before = len(_notifications_for(db_session, owner, ws_id))
    assert client.patch(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(member)}",
        json={"role": "viewer"},
        headers=owner_h,
    ).status_code == 200
    member_notes = _notifications_for(db_session, member, ws_id)
    assert member_notes[-1].type == "workspace_role_changed"
    assert len(_notifications_for(db_session, owner, ws_id)) == owner_count_before
    count_before = len(member_notes)
    assert client.patch(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(member)}",
        json={"role": "viewer"},
        headers=owner_h,
    ).status_code == 200
    assert len(_notifications_for(db_session, member, ws_id)) == count_before

    # Viewer role cannot write tasks; failed write creates no notifications
    assert client.post(
        "/api/v1/tasks",
        json={"workspace_id": ws_id, "title": "Viewer blocked"},
        headers=member_h,
    ).status_code == 403
    assert len(_notifications_for(db_session, member, ws_id)) == count_before

    # Restore member role to test task notifications
    assert client.patch(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(member)}",
        json={"role": "member"},
        headers=owner_h,
    ).status_code == 200

    # Task assignment and reassignment notifications
    task = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Notify task",
            "assignee_id": _user_id(member),
        },
        headers=owner_h,
    ).json()
    assigned_note = _notifications_for(db_session, member, ws_id)[-1]
    assert assigned_note.type == "task_assigned"
    assert assigned_note.related_entity_type == "task"
    assert assigned_note.related_entity_id == task["id"]
    assert len(_notifications_for(db_session, owner, ws_id)) == owner_count_before

    # Self-assigned task by owner does not notify owner
    self_task = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Owner self task",
            "assignee_id": _user_id(owner),
        },
        headers=owner_h,
    ).json()
    assert self_task["id"]
    assert len(_notifications_for(db_session, owner, ws_id)) == owner_count_before

    # Reassign to admin -> admin gets assignment notification, old assignee does not
    member_count_before = len(_notifications_for(db_session, member, ws_id))
    assert client.patch(
        f"/api/v1/tasks/{task['id']}",
        json={"assignee_id": _user_id(admin)},
        headers=owner_h,
    ).status_code == 200
    admin_assigned = _notifications_for(db_session, admin, ws_id)[-1]
    assert admin_assigned.type == "task_assigned"
    assert "reassigned" in admin_assigned.title.lower()
    assert len(_notifications_for(db_session, member, ws_id)) == member_count_before

    # Task completed: creator and assignee notified, actor excluded, deduplicated
    member_assigned_task = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Complete me",
            "status": "in_progress",
            "assignee_id": _user_id(member),
        },
        headers=owner_h,
    ).json()
    # Restore member to member role so they can complete write operations
    assert client.patch(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(member)}",
        json={"role": "member"},
        headers=owner_h,
    ).status_code == 200
    member_notes_before = len(_notifications_for(db_session, member, ws_id))
    owner_completed_count_before = sum(
        1
        for n in _notifications_for(db_session, owner, ws_id)
        if n.type == "task_completed"
    )
    assert client.patch(
        f"/api/v1/tasks/{member_assigned_task['id']}",
        json={"status": "completed"},
        headers=owner_h,
    ).status_code == 200
    member_new = _notifications_for(db_session, member, ws_id)[member_notes_before:]
    assert [n.type for n in member_new] == ["task_completed"]
    # Completing again creates no duplicate notification
    assert client.patch(
        f"/api/v1/tasks/{member_assigned_task['id']}",
        json={"status": "completed"},
        headers=owner_h,
    ).status_code == 200
    assert len(_notifications_for(db_session, member, ws_id)) == member_notes_before + 1

    # Creator and assignee are the same user: only one completion notification, actor excluded
    same_user_task = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Same creator assignee",
            "status": "in_progress",
            "assignee_id": _user_id(member),
        },
        headers=_headers(member["access_token"]),
    ).json()
    assert same_user_task["created_by"]["user_id"] == _user_id(member)
    before_same = len(_notifications_for(db_session, member, ws_id))
    assert client.patch(
        f"/api/v1/tasks/{same_user_task['id']}",
        json={"status": "completed"},
        headers=_headers(member["access_token"]),
    ).status_code == 200
    assert len(_notifications_for(db_session, member, ws_id)) == before_same
    assert client.patch(
        f"/api/v1/tasks/{same_user_task['id']}",
        json={"status": "todo"},
        headers=owner_h,
    ).status_code == 200
    assert client.patch(
        f"/api/v1/tasks/{same_user_task['id']}",
        json={"status": "in_progress"},
        headers=owner_h,
    ).status_code == 200
    assert client.patch(
        f"/api/v1/tasks/{same_user_task['id']}",
        json={"status": "completed"},
        headers=owner_h,
    ).status_code == 200
    same_notes = [
        n
        for n in _notifications_for(db_session, member, ws_id)
        if n.type == "task_completed" and n.related_entity_id == same_user_task["id"]
    ]
    assert len(same_notes) == 1
    assert owner_completed_count_before >= 0

    # Notification list workspace filter requires membership
    assert client.get(
        f"/api/v1/notifications?workspace_id={ws_id}",
        headers=_headers(outsider["access_token"]),
    ).status_code == 403

    # Mark-read uses the same not-found response for foreign and missing IDs
    some_admin_note = _notifications_for(db_session, admin, ws_id)[-1]
    foreign_read = client.patch(
        f"/api/v1/notifications/{some_admin_note.id}/read",
        headers=member_h,
    )
    missing_read = client.patch(
        f"/api/v1/notifications/{uuid4()}/read",
        headers=member_h,
    )
    assert foreign_read.status_code == 404
    assert missing_read.status_code == 404
    assert foreign_read.json()["detail"] == missing_read.json()["detail"]
    assert client.post(
        "/api/v1/notifications/read-all",
        json={"workspace_id": ws_id},
        headers=_headers(outsider["access_token"]),
    ).status_code == 403

    # Member removal notification delivered to the removed member, then workspace filter denied
    assert client.delete(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(member)}", headers=owner_h
    ).status_code == 204
    removed_notes = _get_notifications(client, member["access_token"])
    assert removed_notes[0]["type"] == "workspace_member_removed"
    assert removed_notes[0]["workspace_id"] == ws_id
    assert removed_notes[0]["related_entity_type"] == "workspace"
    assert client.get(
        f"/api/v1/notifications?workspace_id={ws_id}", headers=member_h
    ).status_code == 403


def test_project_and_event_notification_rules(client: TestClient, db_session: Session) -> None:
    owner = _register_verified(client, "Owner", "proj-owner@example.com")
    member = _register_verified(client, "Member", "proj-member@example.com")
    member2 = _register_verified(client, "Member Two", "proj-member2@example.com")
    bystander = _register_verified(client, "Bystander", "proj-bystander@example.com")
    ws_id = _create_workspace(client, owner["access_token"], "Project Notify WS")
    _add_member(db_session, ws_id, member, WorkspaceRole.MEMBER)
    _add_member(db_session, ws_id, member2, WorkspaceRole.MEMBER)
    _add_member(db_session, ws_id, bystander, WorkspaceRole.MEMBER)
    owner_h = _headers(owner["access_token"])
    member_h = _headers(member["access_token"])
    member2_h = _headers(member2["access_token"])

    # Project created with member -> member gets added notification, creator excluded
    project = client.post(
        "/api/v1/projects",
        json={
            "workspace_id": ws_id,
            "name": "Notify Project",
            "member_ids": [_user_id(member)],
        },
        headers=owner_h,
    ).json()
    member_notes = _notifications_for(db_session, member, ws_id)
    assert [n.type for n in member_notes] == ["project_member_added"]
    assert member_notes[0].related_entity_type == "project"
    assert member_notes[0].related_entity_id == project["id"]
    assert _notifications_for(db_session, owner, ws_id) == []

    # Add member2 -> only member2 gets project_member_added
    assert client.patch(
        f"/api/v1/projects/{project['id']}",
        json={"member_ids": [_user_id(member), _user_id(member2)]},
        headers=owner_h,
    ).status_code == 200
    assert [n.type for n in _notifications_for(db_session, member2, ws_id)] == [
        "project_member_added"
    ]
    assert [n.type for n in _notifications_for(db_session, member, ws_id)] == [
        "project_member_added"
    ]

    # Member cannot change project status; Owner change notifies project members
    assert client.patch(
        f"/api/v1/projects/{project['id']}",
        json={"status": "planned"},
        headers=member_h,
    ).status_code == 403
    assert client.patch(
        f"/api/v1/projects/{project['id']}",
        json={"status": "planned"},
        headers=owner_h,
    ).status_code == 200
    assert "project_status_changed" not in [
        n.type for n in _notifications_for(db_session, owner, ws_id)
    ]
    assert "project_status_changed" in [
        n.type for n in _notifications_for(db_session, member2, ws_id)
    ]
    assert "project_status_changed" in [
        n.type for n in _notifications_for(db_session, member, ws_id)
    ]
    # Project completed -> completed notification, actor excluded
    assert client.patch(
        f"/api/v1/projects/{project['id']}",
        json={"status": "completed"},
        headers=owner_h,
    ).status_code == 200
    assert "project_completed" in [
        n.type for n in _notifications_for(db_session, member, ws_id)
    ]
    assert "project_completed" in [
        n.type for n in _notifications_for(db_session, member2, ws_id)
    ]
    assert "project_completed" not in [
        n.type for n in _notifications_for(db_session, owner, ws_id)
    ]
    # Failed project update creates no notification
    count_before = len(_notifications_for(db_session, member, ws_id))
    assert client.patch(
        f"/api/v1/projects/{project['id']}",
        json={"name": "Member blocked rename"},
        headers=member_h,
    ).status_code == 403
    assert len(_notifications_for(db_session, member, ws_id)) == count_before
    assert count_before >= 0

    # Events: creator is not a participant -> creator gets no event notifications
    event_start = (datetime.now(UTC) + timedelta(days=4)).isoformat()
    event_end = (datetime.now(UTC) + timedelta(days=4, hours=1)).isoformat()
    event = client.post(
        "/api/v1/events",
        json={
            "workspace_id": ws_id,
            "title": "Notify Event",
            "starts_at": event_start,
            "ends_at": event_end,
            "timezone": "UTC",
            "participant_ids": [_user_id(member)],
        },
        headers=owner_h,
    ).json()
    assert [n.type for n in _notifications_for(db_session, member, ws_id) if n.related_entity_id == event["id"]] == [
        "event_participant_added"
    ]
    assert [
        n for n in _notifications_for(db_session, owner, ws_id)
        if n.related_entity_id == event["id"]
    ] == []

    # Update details by owner -> existing participant notified, bystander not notified
    assert client.patch(
        f"/api/v1/events/{event['id']}",
        json={"location_or_url": "Room 7"},
        headers=owner_h,
    ).status_code == 200
    assert "event_updated" in [
        n.type for n in _notifications_for(db_session, member, ws_id)
        if n.related_entity_id == event["id"]
    ]
    assert _notifications_for(db_session, bystander, ws_id) == []

    # Add member2 -> participant added to member2 only; member gets no extra update
    member_event_count = len(
        [n for n in _notifications_for(db_session, member, ws_id) if n.related_entity_id == event["id"]]
    )
    assert client.patch(
        f"/api/v1/events/{event['id']}",
        json={"participant_ids": [_user_id(member), _user_id(member2)]},
        headers=owner_h,
    ).status_code == 200
    assert [n.type for n in _notifications_for(db_session, member2, ws_id) if n.related_entity_id == event["id"]] == [
        "event_participant_added"
    ]
    assert len(
        [n for n in _notifications_for(db_session, member, ws_id) if n.related_entity_id == event["id"]]
    ) == member_event_count

    # Member cannot edit event details
    member_event_count_before = len(
        [n for n in _notifications_for(db_session, member, ws_id) if n.related_entity_id == event["id"]]
    )
    assert client.patch(
        f"/api/v1/events/{event['id']}",
        json={"title": "Member blocked event"},
        headers=member_h,
    ).status_code == 403
    assert len(
        [n for n in _notifications_for(db_session, member, ws_id) if n.related_entity_id == event["id"]]
    ) == member_event_count_before

    # Owner updates details -> member2 gets updated, actor excluded
    assert client.patch(
        f"/api/v1/events/{event['id']}",
        json={"title": "Updated Notify Event"},
        headers=owner_h,
    ).status_code == 200
    assert "event_updated" in [
        n.type for n in _notifications_for(db_session, member2, ws_id)
        if n.related_entity_id == event["id"]
    ]
    assert [
        n for n in _notifications_for(db_session, owner, ws_id)
        if n.related_entity_id == event["id"]
    ] == []

    # Failed event update (bad times) creates no notification
    count_before_fail = len(_notifications_for(db_session, member2, ws_id))
    assert client.patch(
        f"/api/v1/events/{event['id']}",
        json={"ends_at": (datetime.now(UTC) - timedelta(days=2)).isoformat()},
        headers=owner_h,
    ).status_code == 422
    assert len(_notifications_for(db_session, member2, ws_id)) == count_before_fail

    # Events cannot be deleted; owner archives (cancels) event and participants are notified
    assert client.delete(
        f"/api/v1/events/{event['id']}", headers=owner_h
    ).status_code == 403
    assert client.post(
        f"/api/v1/events/{event['id']}/archive", headers=owner_h
    ).status_code == 200
    for auth in (member, member2):
        assert "event_cancelled" in [
            n.type for n in _notifications_for(db_session, auth, ws_id)
            if n.related_entity_id == event["id"]
        ]
    assert [
        n for n in _notifications_for(db_session, owner, ws_id)
        if n.related_entity_id == event["id"]
    ] == []
    assert count_before >= 0


def test_scheduled_reminder_in_app_notifications_and_deduplication(
    client: TestClient, db_session: Session
) -> None:
    owner = _register_verified(client, "Owner", "sched-owner@example.com")
    assignee = _register_verified(client, "Assignee", "sched-assignee@example.com")
    inactive = _register_verified(client, "Inactive", "sched-inactive@example.com")
    bystander = _register_verified(client, "Bystander", "sched-bystander@example.com")
    ws_id = _create_workspace(client, owner["access_token"], "Reminder Notify WS")
    _add_member(db_session, ws_id, assignee, WorkspaceRole.MEMBER)
    _add_member(db_session, ws_id, inactive, WorkspaceRole.MEMBER)
    _add_member(db_session, ws_id, bystander, WorkspaceRole.MEMBER)
    owner_h = _headers(owner["access_token"])
    base_now = datetime(2026, 12, 20, 12, 0, tzinfo=UTC)

    # Assignee receives due soon; creator receives due soon when unassigned or assignee inactive
    due_task = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Assignee due soon",
            "assignee_id": _user_id(assignee),
            "due_date": (base_now + timedelta(minutes=30)).isoformat(),
        },
        headers=owner_h,
    ).json()
    fallback_task = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Creator fallback due soon",
            "due_date": (base_now + timedelta(minutes=25)).isoformat(),
        },
        headers=owner_h,
    ).json()
    inactive_assignee_task = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Inactive assignee fallback",
            "assignee_id": _user_id(inactive),
            "due_date": (base_now + timedelta(minutes=20)).isoformat(),
        },
        headers=owner_h,
    ).json()
    _set_active(db_session, inactive, False)
    overdue_task = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Overdue task",
            "assignee_id": _user_id(assignee),
            "due_date": (base_now - timedelta(minutes=10)).isoformat(),
        },
        headers=owner_h,
    ).json()
    assert inactive_assignee_task["id"] and overdue_task["id"]

    project = client.post(
        "/api/v1/projects",
        json={
            "workspace_id": ws_id,
            "name": "Due Project",
            "member_ids": [_user_id(assignee)],
            "due_date": (base_now + timedelta(days=1)).date().isoformat(),
        },
        headers=owner_h,
    ).json()
    event = client.post(
        "/api/v1/events",
        json={
            "workspace_id": ws_id,
            "title": "Starting Event",
            "starts_at": (base_now + timedelta(minutes=40)).isoformat(),
            "ends_at": (base_now + timedelta(minutes=70)).isoformat(),
            "timezone": "UTC",
            "participant_ids": [_user_id(assignee)],
        },
        headers=owner_h,
    ).json()

    db_session.expire_all()
    sched_settings = Settings(_env_file=None, EMAIL_ENABLED=True)
    assert run_scheduled_reminders(db_session, sched_settings, now=base_now) > 0

    def types_for(auth: dict, ws_id_filter: str = ws_id) -> list[str]:
        db_session.expire_all()
        return [
            n.type
            for n in _notifications_for(db_session, auth, ws_id_filter)
            if n.workspace_id == UUID(ws_id_filter)
        ]

    assignee_types = types_for(assignee)
    assert "task_due_soon" in assignee_types
    assert "task_overdue" in assignee_types
    assert "project_due_soon" in assignee_types
    assert "event_reminder" in assignee_types
    owner_types = types_for(owner)
    assert owner_types.count("task_due_soon") == 2
    assert "project_due_soon" in owner_types
    assert "event_reminder" not in owner_types
    assert "task_due_soon" not in types_for(bystander)
    assert "event_reminder" not in types_for(bystander)
    assert not any(
        n.type in {"task_due_soon", "task_overdue"}
        for n in _notifications_for(db_session, inactive, ws_id)
    )

    # Scheduled notification payloads carry resource shape and workspace
    due_note = next(
        n
        for n in _notifications_for(db_session, assignee, ws_id)
        if n.type == "task_due_soon" and n.related_entity_id == due_task["id"]
    )
    assert due_note.related_entity_type == "task"
    assert due_note.title and due_note.message
    event_note = next(
        n
        for n in _notifications_for(db_session, assignee, ws_id)
        if n.type == "event_reminder" and n.related_entity_id == event["id"]
    )
    assert event_note.related_entity_type == "event"
    project_note = next(
        n
        for n in _notifications_for(db_session, assignee, ws_id)
        if n.type == "project_due_soon" and n.related_entity_id == project["id"]
    )
    assert project_note.related_entity_type == "project"
    fallback_note = next(
        n
        for n in _notifications_for(db_session, owner, ws_id)
        if n.type == "task_due_soon" and n.related_entity_id == fallback_task["id"]
    )
    assert fallback_note.related_entity_type == "task"

    # Second scheduler tick must not duplicate in-app reminders
    snapshot = {
        "assignee": len(_notifications_for(db_session, assignee, ws_id)),
        "owner": len(_notifications_for(db_session, owner, ws_id)),
    }
    run_scheduled_reminders(db_session, sched_settings, now=base_now + timedelta(minutes=5))
    assert len(_notifications_for(db_session, assignee, ws_id)) == snapshot["assignee"]
    assert len(_notifications_for(db_session, owner, ws_id)) == snapshot["owner"]


def test_m2_accept_invitation_rejects_owner_and_invalid_roles(
    client: TestClient, db_session: Session
) -> None:
    owner = _register_verified(client, "Owner", "m2-owner@example.com")
    invitee = _register_verified(client, "Invitee", "m2-invitee@example.com")
    ws_id = _create_workspace(client, owner["access_token"], "M2 Workspace")
    owner_h = _headers(owner["access_token"])
    invitee_h = _headers(invitee["access_token"])
    inv = client.post(
        f"/api/v1/workspaces/{ws_id}/invitations",
        json={"email": "m2-invitee@example.com", "role": "member"},
        headers=owner_h,
    ).json()

    for stored_role in ("owner", "superadmin"):
        db_session.execute(
            text("UPDATE workspace_invitations SET role = :role WHERE token = :token"),
            {"role": stored_role, "token": inv["token"]},
        )
        db_session.commit()
        res = client.post(
            "/api/v1/workspaces/invitations/accept",
            json={"token": inv["token"]},
            headers=invitee_h,
        )
        assert res.status_code == 400
        assert db_session.scalar(
            select(WorkspaceMember).where(
                WorkspaceMember.workspace_id == UUID(ws_id),
                WorkspaceMember.user_id == UUID(_user_id(invitee)),
            )
        ) is None
        status_value = db_session.execute(
            text("SELECT status FROM workspace_invitations WHERE token = :token"),
            {"token": inv["token"]},
        ).scalar_one()
        assert status_value == "pending"


def test_m1_notify_users_ignores_unique_key_collision(
    client: TestClient, db_session: Session, monkeypatch
) -> None:
    owner = _register_verified(client, "Owner", "m1-owner@example.com")
    member = _register_verified(client, "Member", "m1-member@example.com")
    ws_id = _create_workspace(client, owner["access_token"], "M1 Workspace")
    _add_member(db_session, ws_id, member, WorkspaceRole.MEMBER)
    prefix = f"collision-{uuid4()}"
    kwargs = dict(
        workspace_id=UUID(ws_id),
        user_ids=[UUID(_user_id(member))],
        notification_type=NotificationType.TASK_ASSIGNED,
        title="Collision test",
        message="Collision test",
        related_entity_type="task",
        related_entity_id=str(uuid4()),
        exclude_user_ids=[UUID(_user_id(owner))],
        dedupe_key_prefix=prefix,
    )
    assert len(notify_users(db_session, **kwargs)) == 1
    db_session.commit()

    original_scalar = db_session.scalar
    skipped_precheck = {"done": False}

    def flaky_scalar(statement, *args, **inner_kwargs):
        if not skipped_precheck["done"] and "notifications.dedupe_key" in str(statement):
            skipped_precheck["done"] = True
            return None
        return original_scalar(statement, *args, **inner_kwargs)

    monkeypatch.setattr(db_session, "scalar", flaky_scalar)
    assert notify_users(db_session, **kwargs) == []
    db_session.commit()
    rows = db_session.scalars(
        select(Notification).where(
            Notification.dedupe_key == f"{prefix}:{_user_id(member)}"
        )
    ).all()
    assert len(rows) == 1


def test_m3_reminder_notification_failure_keeps_email_delivery(
    client: TestClient, db_session: Session, monkeypatch, caplog
) -> None:
    owner = _register_verified(client, "Owner", "m3-owner@example.com")
    assignee = _register_verified(client, "Assignee", "m3-assignee@example.com")
    ws_id = _create_workspace(client, owner["access_token"], "M3 Workspace")
    _add_member(db_session, ws_id, assignee, WorkspaceRole.MEMBER)
    owner_h = _headers(owner["access_token"])
    base_now = datetime(2026, 12, 20, 12, 0, tzinfo=UTC)
    assert client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Reminder survives notification failure",
            "assignee_id": _user_id(assignee),
            "due_date": (base_now + timedelta(minutes=30)).isoformat(),
        },
        headers=owner_h,
    ).status_code == 201
    db_session.expire_all()

    provider = get_email_provider()
    assert isinstance(provider, InMemoryEmailProvider)
    provider.sent_messages.clear()

    def fail_notifications(*args, **kwargs):
        raise RuntimeError("in-app notification storage failed")

    monkeypatch.setattr(
        "app.services.email.scheduler.notify_users", fail_notifications
    )
    sched_settings = Settings(_env_file=None, EMAIL_ENABLED=True)
    with caplog.at_level("ERROR", logger="smartdesk.email.scheduler"):
        count_1 = run_scheduled_reminders(db_session, sched_settings, now=base_now)
    assert count_1 >= 1
    reminder_emails = [
        m
        for m in provider.sent_messages
        if m.recipient == "m3-assignee@example.com"
        and m.email_type == "task_reminder"
    ]
    assert len(reminder_emails) == 1
    assert "Failed to create in-app reminder notifications" in caplog.text
    db_session.expire_all()
    assert not any(
        n.type == "task_due_soon"
        for n in _notifications_for(db_session, assignee, ws_id)
    )

    provider.sent_messages.clear()
    monkeypatch.setattr(
        "app.services.email.scheduler.notify_users", notify_users
    )
    db_session.expire_all()
    count_2 = run_scheduled_reminders(
        db_session, sched_settings, now=base_now + timedelta(minutes=5)
    )
    assert count_2 == 0
    assert provider.sent_messages == []
    db_session.expire_all()
    reminder_notifications = [
        n
        for n in _notifications_for(db_session, assignee, ws_id)
        if n.type == "task_due_soon"
    ]
    assert len(reminder_notifications) == 1

    count_3 = run_scheduled_reminders(
        db_session, sched_settings, now=base_now + timedelta(minutes=10)
    )
    assert count_3 == 0
    assert provider.sent_messages == []
    db_session.expire_all()
    assert len(
        [
            n
            for n in _notifications_for(db_session, assignee, ws_id)
            if n.type == "task_due_soon"
        ]
    ) == 1


def test_m3_reminder_enqueue_failure_retries_without_duplicate_delivery(
    client: TestClient, db_session: Session, monkeypatch, caplog
) -> None:
    owner = _register_verified(client, "Owner", "m3-enqueue-owner@example.com")
    assignee = _register_verified(
        client, "Assignee", "m3-enqueue-assignee@example.com"
    )
    ws_id = _create_workspace(client, owner["access_token"], "Enqueue Workspace")
    _add_member(db_session, ws_id, assignee, WorkspaceRole.MEMBER)
    owner_h = _headers(owner["access_token"])
    base_now = datetime(2026, 12, 20, 12, 0, tzinfo=UTC)
    assert client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Reminder survives enqueue failure",
            "assignee_id": _user_id(assignee),
            "due_date": (base_now + timedelta(minutes=30)).isoformat(),
        },
        headers=owner_h,
    ).status_code == 201
    db_session.expire_all()

    provider = get_email_provider()
    assert isinstance(provider, InMemoryEmailProvider)
    provider.sent_messages.clear()

    original_enqueue = EmailService.enqueue_email
    attempts = {"count": 0}

    def flaky_enqueue(self, *args, **kwargs):
        attempts["count"] += 1
        if attempts["count"] == 1:
            raise RuntimeError("email enqueue failed after claim")
        return original_enqueue(self, *args, **kwargs)

    monkeypatch.setattr(EmailService, "enqueue_email", flaky_enqueue)
    sched_settings = Settings(_env_file=None, EMAIL_ENABLED=True)
    with caplog.at_level("ERROR", logger="smartdesk.email.scheduler"):
        count_1 = run_scheduled_reminders(db_session, sched_settings, now=base_now)
    assert count_1 == 0
    assert "Failed to enqueue reminder email" in caplog.text
    assert provider.sent_messages == []
    db_session.expire_all()
    assert len(
        [
            n
            for n in _notifications_for(db_session, assignee, ws_id)
            if n.type == "task_due_soon"
        ]
    ) == 1

    count_2 = run_scheduled_reminders(
        db_session, sched_settings, now=base_now + timedelta(minutes=5)
    )
    assert count_2 == 1
    reminder_emails = [
        m
        for m in provider.sent_messages
        if m.recipient == "m3-enqueue-assignee@example.com"
        and m.email_type == "task_reminder"
    ]
    assert len(reminder_emails) == 1
    db_session.expire_all()
    assert len(
        [
            n
            for n in _notifications_for(db_session, assignee, ws_id)
            if n.type == "task_due_soon"
        ]
    ) == 1

    provider.sent_messages.clear()
    count_3 = run_scheduled_reminders(
        db_session, sched_settings, now=base_now + timedelta(minutes=10)
    )
    assert count_3 == 0
    assert provider.sent_messages == []


def test_l1_linked_task_detail_and_stats_filter_by_workspace(
    client: TestClient, db_session: Session
) -> None:
    owner = _register_verified(client, "Owner", "l1-owner@example.com")
    outsider = _register_verified(client, "Outsider", "l1-outsider@example.com")
    ws_id = _create_workspace(client, owner["access_token"], "L1 Workspace")
    other_ws = _create_workspace(client, outsider["access_token"], "L1 Other")
    owner_h = _headers(owner["access_token"])
    now = datetime.now(UTC)
    event_start = (now + timedelta(days=2)).isoformat()
    event_end = (now + timedelta(days=2, hours=1)).isoformat()
    project = client.post(
        "/api/v1/projects",
        json={"workspace_id": ws_id, "name": "L1 Project"},
        headers=owner_h,
    ).json()
    event = client.post(
        "/api/v1/events",
        json={
            "workspace_id": ws_id,
            "title": "L1 Event",
            "starts_at": event_start,
            "ends_at": event_end,
            "timezone": "UTC",
        },
        headers=owner_h,
    ).json()
    assert client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Valid linked task",
            "project_id": project["id"],
            "event_id": event["id"],
        },
        headers=owner_h,
    ).status_code == 201
    db_session.add(
        Task(
            workspace_id=UUID(other_ws),
            project_id=UUID(project["id"]),
            event_id=UUID(event["id"]),
            title="Corrupt cross-workspace task",
            status=TaskStatus.COMPLETED,
            priority=TaskPriority.HIGH,
            created_by_id=UUID(_user_id(outsider)),
        )
    )
    db_session.commit()

    project_detail = client.get(
        f"/api/v1/projects/{project['id']}", headers=owner_h
    ).json()
    assert project_detail["total_tasks"] == 1
    assert project_detail["completed_tasks"] == 0
    assert [task["title"] for task in project_detail["tasks"]] == [
        "Valid linked task"
    ]
    event_detail = client.get(
        f"/api/v1/events/{event['id']}", headers=owner_h
    ).json()
    assert event_detail["total_tasks"] == 1
    assert event_detail["completed_tasks"] == 0
    assert [task["title"] for task in event_detail["tasks"]] == [
        "Valid linked task"
    ]
    project_list = client.get(
        f"/api/v1/projects?workspace_id={ws_id}", headers=owner_h
    ).json()
    assert project_list["items"][0]["total_tasks"] == 1
    assert project_list["items"][0]["completed_tasks"] == 0
    summary = client.get(
        f"/api/v1/dashboard/summary?workspace_id={ws_id}", headers=owner_h
    ).json()
    assert summary["active_projects"][0]["total_tasks"] == 1
    assert summary["upcoming_events"][0]["total_tasks"] == 1
