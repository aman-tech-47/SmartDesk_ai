from __future__ import annotations

from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs
from uuid import UUID

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.notification import Notification, NotificationType
from app.models.workspace import WorkspaceMember, WorkspaceRole
from app.services.email.provider import InMemoryEmailProvider, get_email_provider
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


def _audit_actions(client: TestClient, ws_id: str, headers: dict) -> list[str]:
    res = client.get(
        f"/api/v1/audit?workspace_id={ws_id}&page_size=100", headers=headers
    )
    assert res.status_code == 200, res.text
    return [item["action"] for item in res.json()["items"]]


def test_phase45_roles_task_workflow_projects_events_notes_and_audit(
    client: TestClient, db_session: Session
) -> None:
    owner = _register_verified(client, "Owner", "p45-owner@example.com")
    admin = _register_verified(client, "Admin", "p45-admin@example.com")
    creator = _register_verified(client, "Creator", "p45-creator@example.com")
    assignee = _register_verified(client, "Assignee", "p45-assignee@example.com")
    other = _register_verified(client, "Other", "p45-other@example.com")
    viewer = _register_verified(client, "Viewer", "p45-viewer@example.com")
    outsider = _register_verified(client, "Outsider", "p45-outsider@example.com")

    ws_id = _create_workspace(client, owner["access_token"], "Phase 45 WS")
    other_ws = _create_workspace(client, outsider["access_token"], "Outsider WS")
    _add_member(db_session, ws_id, admin, WorkspaceRole.ADMIN)
    _add_member(db_session, ws_id, creator, WorkspaceRole.MEMBER)
    _add_member(db_session, ws_id, assignee, WorkspaceRole.MEMBER)
    _add_member(db_session, ws_id, other, WorkspaceRole.VIEWER)
    _add_member(db_session, ws_id, viewer, WorkspaceRole.VIEWER)

    owner_h = _headers(owner["access_token"])
    admin_h = _headers(admin["access_token"])
    creator_h = _headers(creator["access_token"])
    assignee_h = _headers(assignee["access_token"])
    other_h = _headers(other["access_token"])
    viewer_h = _headers(viewer["access_token"])
    outsider_h = _headers(outsider["access_token"])

    # Workspace membership revocation works immediately.
    assert client.get(
        f"/api/v1/tasks?workspace_id={ws_id}", headers=outsider_h
    ).status_code == 403

    # Role change creates an audit entry (viewer -> member -> viewer).
    assert client.patch(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(other)}",
        json={"role": "member"},
        headers=owner_h,
    ).status_code == 200
    other_h = other_h  # token remains valid for the new role
    assert client.patch(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(other)}",
        json={"role": "viewer"},
        headers=owner_h,
    ).status_code == 200

    # Viewer: read tasks/events/projects/audit, but not notes or any writes.
    assert client.get(
        f"/api/v1/tasks?workspace_id={ws_id}", headers=viewer_h
    ).status_code == 200
    assert client.get(
        f"/api/v1/audit?workspace_id={ws_id}", headers=viewer_h
    ).status_code == 200
    assert client.get(
        f"/api/v1/notes?workspace_id={ws_id}", headers=viewer_h
    ).status_code == 403
    assert client.get("/api/v1/audit", headers=outsider_h).status_code == 422
    assert client.get(
        f"/api/v1/audit?workspace_id={ws_id}", headers=outsider_h
    ).status_code == 403
    assert client.post(
        "/api/v1/tasks", json={"workspace_id": ws_id, "title": "Viewer task"}, headers=viewer_h
    ).status_code == 403

    # Viewers cannot be assigned tasks.
    assert client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Viewer assignee",
            "assignee_id": _user_id(viewer),
        },
        headers=owner_h,
    ).status_code == 400

    # Owner task assigned to another member: assignee can move status only.
    task = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Workflow task",
            "assignee_id": _user_id(assignee),
        },
        headers=owner_h,
    ).json()
    task_id = task["id"]
    assert client.patch(
        f"/api/v1/tasks/{task_id}", json={"status": "completed"}, headers=assignee_h
    ).status_code == 422  # todo -> completed is not allowed
    assert client.patch(
        f"/api/v1/tasks/{task_id}", json={"title": "Blocked edit"}, headers=assignee_h
    ).status_code == 403
    assert client.patch(
        f"/api/v1/tasks/{task_id}",
        json={"assignee_id": _user_id(creator)},
        headers=assignee_h,
    ).status_code == 403
    assert client.patch(
        f"/api/v1/tasks/{task_id}", json={"status": "in_progress"}, headers=assignee_h
    ).status_code == 200
    assert client.patch(
        f"/api/v1/tasks/{task_id}", json={"status": "blocked"}, headers=assignee_h
    ).status_code == 200
    assert client.patch(
        f"/api/v1/tasks/{task_id}", json={"status": "completed"}, headers=assignee_h
    ).status_code == 422  # blocked -> completed is not allowed
    assert client.patch(
        f"/api/v1/tasks/{task_id}", json={"status": "in_progress"}, headers=assignee_h
    ).status_code == 200
    assert client.patch(
        f"/api/v1/tasks/{task_id}", json={"status": "completed"}, headers=assignee_h
    ).status_code == 200
    # Assignee can reopen a completed task.
    assert client.patch(
        f"/api/v1/tasks/{task_id}", json={"status": "todo"}, headers=assignee_h
    ).status_code == 200

    # Another member cannot change status, edit, or reassign.
    assert client.patch(
        f"/api/v1/tasks/{task_id}", json={"status": "in_progress"}, headers=creator_h
    ).status_code == 403
    assert client.patch(
        f"/api/v1/tasks/{task_id}", json={"title": "Other edit"}, headers=creator_h
    ).status_code == 403

    # Member-created task: creator edits details, reassigns, and manages status.
    own_task = client.post(
        "/api/v1/tasks",
        json={"workspace_id": ws_id, "title": "Member own task"},
        headers=creator_h,
    )
    assert own_task.status_code == 201
    own_task_id = own_task.json()["id"]
    assert client.patch(
        f"/api/v1/tasks/{own_task_id}",
        json={"title": "Member own task v2", "assignee_id": _user_id(assignee)},
        headers=creator_h,
    ).status_code == 200
    assert client.patch(
        f"/api/v1/tasks/{own_task_id}", json={"status": "in_progress"}, headers=creator_h
    ).status_code == 200
    assert client.patch(
        f"/api/v1/tasks/{own_task_id}", json={"status": "completed"}, headers=assignee_h
    ).status_code == 200
    assert client.patch(
        f"/api/v1/tasks/{own_task_id}", json={"status": "todo"}, headers=creator_h
    ).status_code == 200

    # Task deletion is prohibited for every role.
    for headers in (owner_h, admin_h, creator_h, assignee_h, viewer_h):
        assert client.delete(f"/api/v1/tasks/{own_task_id}", headers=headers).status_code == 403

    # Notes: creator-only edit/delete; Owner and Admin cannot edit another user's note.
    note_res = client.post(
        "/api/v1/notes",
        json={"workspace_id": ws_id, "title": "Creator note", "content": "v1"},
        headers=creator_h,
    )
    assert note_res.status_code == 201
    note_id = note_res.json()["id"]
    assert client.get(
        f"/api/v1/notes/{note_id}", headers=owner_h
    ).status_code == 200
    assert client.get(
        f"/api/v1/notes/{note_id}", headers=admin_h
    ).status_code == 200
    assert client.get(
        f"/api/v1/notes/{note_id}", headers=assignee_h
    ).status_code == 200
    assert client.get(
        f"/api/v1/notes/{note_id}", headers=viewer_h
    ).status_code == 403
    assert client.patch(
        f"/api/v1/notes/{note_id}", json={"title": "Owner edit"}, headers=owner_h
    ).status_code == 403
    assert client.patch(
        f"/api/v1/notes/{note_id}", json={"title": "Admin edit"}, headers=admin_h
    ).status_code == 403
    assert client.patch(
        f"/api/v1/notes/{note_id}", json={"title": "Other edit"}, headers=assignee_h
    ).status_code == 403
    assert client.patch(
        f"/api/v1/notes/{note_id}", json={"title": "Creator edit"}, headers=creator_h
    ).status_code == 200
    assert client.delete(f"/api/v1/notes/{note_id}", headers=owner_h).status_code == 403
    assert client.delete(f"/api/v1/notes/{note_id}", headers=admin_h).status_code == 403
    assert client.delete(f"/api/v1/notes/{note_id}", headers=creator_h).status_code == 204
    search_res = client.get(
        f"/api/v1/search?workspace_id={ws_id}&q=Creator", headers=viewer_h
    )
    assert search_res.status_code == 200
    assert all(item["entity_type"] != "note" for item in search_res.json()["results"])

    # Projects: only Owner creates/edits details/archives/restores; Admin manages status/members.
    assert client.post(
        "/api/v1/projects", json={"workspace_id": ws_id, "name": "Admin project"}, headers=admin_h
    ).status_code == 403
    assert client.post(
        "/api/v1/projects", json={"workspace_id": ws_id, "name": "Member project"}, headers=creator_h
    ).status_code == 403
    project = client.post(
        "/api/v1/projects",
        json={
            "workspace_id": ws_id,
            "name": "Lifecycle project",
            "status": "active",
            "member_ids": [_user_id(creator)],
        },
        headers=owner_h,
    )
    assert project.status_code == 201
    project_id = project.json()["id"]
    assert client.patch(
        f"/api/v1/projects/{project_id}",
        json={"status": "planned", "member_ids": [_user_id(assignee)]},
        headers=admin_h,
    ).status_code == 200
    assert client.patch(
        f"/api/v1/projects/{project_id}", json={"name": "Admin rename"}, headers=admin_h
    ).status_code == 403
    assert client.patch(
        f"/api/v1/projects/{project_id}", json={"status": "completed"}, headers=creator_h
    ).status_code == 403
    proj_task = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Project member task",
            "status": "in_progress",
            "project_id": project_id,
        },
        headers=creator_h,
    )
    assert proj_task.status_code == 201
    proj_task_id = proj_task.json()["id"]
    for headers in (admin_h, creator_h, viewer_h):
        assert client.post(
            f"/api/v1/projects/{project_id}/archive", headers=headers
        ).status_code == 403
    assert client.post(
        f"/api/v1/projects/{project_id}/archive", headers=owner_h
    ).status_code == 200
    assert client.get(
        f"/api/v1/projects/{project_id}", headers=creator_h
    ).status_code == 403
    assert client.get(
        f"/api/v1/projects?workspace_id={ws_id}&status=archived", headers=creator_h
    ).status_code == 403
    assert client.get(
        f"/api/v1/tasks/{proj_task_id}", headers=creator_h
    ).status_code == 404
    assert client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Task in archived project",
            "project_id": project_id,
        },
        headers=owner_h,
    ).status_code == 400
    assert client.patch(
        f"/api/v1/projects/{project_id}", json={"name": "Locked"}, headers=owner_h
    ).status_code == 403
    assert client.post(
        f"/api/v1/projects/{project_id}/restore", headers=admin_h
    ).status_code == 403
    restored_project = client.post(
        f"/api/v1/projects/{project_id}/restore", headers=owner_h
    )
    assert restored_project.status_code == 200
    restored_task = client.get(f"/api/v1/tasks/{proj_task_id}", headers=owner_h).json()
    assert restored_task["is_archived"] is False
    assert restored_task["status"] == "in_progress"

    # Events: only Owner edits details and archives; Admin manages participants only.
    start = (datetime.now(UTC) + timedelta(days=3)).isoformat()
    end = (datetime.now(UTC) + timedelta(days=3, hours=1)).isoformat()
    assert client.post(
        "/api/v1/events",
        json={
            "workspace_id": ws_id,
            "title": "Member event",
            "starts_at": start,
            "ends_at": end,
        },
        headers=creator_h,
    ).status_code == 403
    event_res = client.post(
        "/api/v1/events",
        json={
            "workspace_id": ws_id,
            "title": "Lifecycle event",
            "starts_at": start,
            "ends_at": end,
            "timezone": "UTC",
            "participant_ids": [_user_id(viewer)],
        },
        headers=owner_h,
    )
    assert event_res.status_code == 201
    event_id = event_res.json()["id"]
    # Viewer receives event participant notification.
    viewer_notes = client.get("/api/v1/notifications", headers=viewer_h).json()["items"]
    assert any(
        item["type"] == "event_participant_added"
        and item["related_entity_id"] == event_id
        for item in viewer_notes
    )
    assert client.patch(
        f"/api/v1/events/{event_id}",
        json={"participant_ids": [_user_id(viewer), _user_id(assignee)]},
        headers=admin_h,
    ).status_code == 200
    assert client.patch(
        f"/api/v1/events/{event_id}", json={"title": "Admin edit"}, headers=admin_h
    ).status_code == 403
    assert client.patch(
        f"/api/v1/events/{event_id}", json={"title": "Member edit"}, headers=creator_h
    ).status_code == 403
    assert client.post(
        f"/api/v1/events/{event_id}/archive", headers=admin_h
    ).status_code == 403
    assert client.post(
        f"/api/v1/events/{event_id}/archive", headers=owner_h
    ).status_code == 200
    assert client.get(
        f"/api/v1/events/{event_id}", headers=viewer_h
    ).status_code == 403
    assert client.get(
        f"/api/v1/events?workspace_id={ws_id}&archived=true", headers=viewer_h
    ).status_code == 403
    assert client.post(
        f"/api/v1/events/{event_id}/restore", headers=owner_h
    ).status_code == 200

    # Multi-parent archive: a task stays archived while any parent is archived.
    multi_project = client.post(
        "/api/v1/projects",
        json={"workspace_id": ws_id, "name": "Multi parent project"},
        headers=owner_h,
    ).json()
    multi_event = client.post(
        "/api/v1/events",
        json={
            "workspace_id": ws_id,
            "title": "Multi parent event",
            "starts_at": start,
            "ends_at": end,
        },
        headers=owner_h,
    ).json()
    multi_task = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Shared task",
            "status": "in_progress",
            "project_id": multi_project["id"],
            "event_id": multi_event["id"],
        },
        headers=owner_h,
    ).json()
    multi_task_id = multi_task["id"]
    assert client.post(
        f"/api/v1/projects/{multi_project['id']}/archive", headers=owner_h
    ).status_code == 200
    assert client.post(
        f"/api/v1/events/{multi_event['id']}/archive", headers=owner_h
    ).status_code == 200
    assert client.get(
        f"/api/v1/tasks/{multi_task_id}", headers=owner_h
    ).json()["is_archived"] is True
    assert client.post(
        f"/api/v1/projects/{multi_project['id']}/restore", headers=owner_h
    ).status_code == 200
    still_archived = client.get(
        f"/api/v1/tasks/{multi_task_id}", headers=owner_h
    ).json()
    assert still_archived["is_archived"] is True
    assert still_archived["status"] == "in_progress"
    assert client.post(
        f"/api/v1/events/{multi_event['id']}/restore", headers=owner_h
    ).status_code == 200
    final_task = client.get(
        f"/api/v1/tasks/{multi_task_id}", headers=owner_h
    ).json()
    assert final_task["is_archived"] is False
    assert final_task["status"] == "in_progress"

    # Audit history records the required actions for all workspace roles.
    actions = _audit_actions(client, ws_id, owner_h)
    for expected_action in (
        "task.created",
        "task.updated",
        "task.status_changed",
        "task.reassigned",
        "project.created",
        "project.updated",
        "project.archived",
        "project.restored",
        "event.created",
        "event.updated",
        "event.archived",
        "event.restored",
        "workspace.role_changed",
        "note.created",
        "note.updated",
        "note.deleted",
    ):
        assert expected_action in actions, expected_action
    assert set(actions) == {
        action for action in actions if isinstance(action, str)
    }

    # Viewer notification rules: no task notifications, event/workspace updates allowed.
    db_session.expire_all()
    viewer_uuid = UUID(_user_id(viewer))
    assignee_uuid = UUID(_user_id(assignee))
    notify_users(
        db_session,
        workspace_id=UUID(ws_id),
        user_ids=[viewer_uuid, assignee_uuid],
        notification_type=NotificationType.TASK_ASSIGNED,
        title="Task assigned filter test",
        message="Task assignment should skip viewers.",
        related_entity_type="task",
        related_entity_id=str(own_task_id),
        dedupe_key_prefix="p45-viewer-task-assignment",
    )
    db_session.commit()
    task_notifications = db_session.scalars(
        select(Notification).where(
            Notification.workspace_id == UUID(ws_id),
            Notification.title == "Task assigned filter test",
        )
    ).all()
    assert {row.user_id for row in task_notifications} == {assignee_uuid}

    notify_users(
        db_session,
        workspace_id=UUID(ws_id),
        user_ids=[viewer_uuid],
        notification_type=NotificationType.EVENT_UPDATED,
        title="Event update for viewer",
        message="Viewers receive event updates.",
        related_entity_type="event",
        related_entity_id=event_id,
        dedupe_key_prefix="p45-viewer-event-update",
    )
    db_session.commit()
    viewer_event_notes = db_session.scalars(
        select(Notification).where(
            Notification.user_id == viewer_uuid,
            Notification.title == "Event update for viewer",
        )
    ).all()
    assert len(viewer_event_notes) == 1

    # Workspace role change notification reaches a viewer.
    assert client.patch(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(viewer)}",
        json={"role": "member"},
        headers=owner_h,
    ).status_code == 200
    assert client.patch(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(viewer)}",
        json={"role": "viewer"},
        headers=owner_h,
    ).status_code == 200
    viewer_all = client.get("/api/v1/notifications", headers=viewer_h).json()["items"]
    assert "workspace_role_changed" in [item["type"] for item in viewer_all]

    # Removing a member revokes access immediately.
    assert client.delete(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(assignee)}", headers=owner_h
    ).status_code == 204
    assert client.get(
        f"/api/v1/tasks?workspace_id={ws_id}", headers=assignee_h
    ).status_code == 403
    assert client.get(
        f"/api/v1/audit?workspace_id={ws_id}", headers=assignee_h
    ).status_code == 403

    # Cross-workspace isolation remains enforced for the new resources.
    assert client.get(
        f"/api/v1/audit?workspace_id={other_ws}", headers=owner_h
    ).status_code == 403
