from __future__ import annotations

from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs
from uuid import UUID

from fastapi.testclient import TestClient
from sqlalchemy import inspect, select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.models.notification import Notification, NotificationType
from app.models.workspace import WorkspaceMember, WorkspaceRole
from app.services.email.provider import InMemoryEmailProvider, get_email_provider
from app.services.email.scheduler import run_scheduled_reminders


def _register_verified(
    client: TestClient, full_name: str, email: str, password: str = "StrongPass123!"
) -> dict:
    response = client.post(
        "/api/v1/auth/register",
        json={"full_name": full_name, "email": email, "password": password},
    )
    assert response.status_code == 201, response.text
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
    assert client.post("/api/v1/auth/verify-email", json={"token": token}).status_code == 200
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
    assert res.status_code == 201, res.text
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


def _create_task(
    client: TestClient,
    ws_id: str,
    headers: dict,
    *,
    title: str,
    status: str = "todo",
    expected: int = 201,
    **extra,
) -> dict:
    payload = {"workspace_id": ws_id, "title": title, "status": status, **extra}
    res = client.post("/api/v1/tasks", json=payload, headers=headers)
    assert res.status_code == expected, res.text
    return res.json()


def _emails_for(provider: InMemoryEmailProvider, email_type: str) -> list:
    return [m for m in provider.sent_messages if m.email_type == email_type]


def _notifications_for(db_session: Session, user_id: str, notif_type: NotificationType) -> list:
    db_session.expire_all()
    return list(
        db_session.scalars(
            select(Notification).where(
                Notification.user_id == UUID(user_id),
                Notification.type == notif_type,
            )
        ).all()
    )


def _audit_for_task(
    client: TestClient, ws_id: str, task_id: str, headers: dict
) -> list[dict]:
    res = client.get(
        f"/api/v1/audit?workspace_id={ws_id}&entity_type=task&entity_id={task_id}&page_size=100",
        headers=headers,
    )
    assert res.status_code == 200, res.text
    return res.json()["items"]


def test_phase7_security_workflow_priority_filters_and_sorting(
    client: TestClient, db_session: Session
) -> None:
    owner = _register_verified(client, "Owner", "p7-owner@example.com")
    member = _register_verified(client, "Member", "p7-member@example.com")
    viewer = _register_verified(client, "Viewer", "p7-viewer@example.com")
    ws_id = _create_workspace(client, owner["access_token"], "Phase 7 Core")
    owner_h = _headers(owner["access_token"])
    member_h = _headers(member["access_token"])
    viewer_h = _headers(viewer["access_token"])
    _add_member(db_session, ws_id, member, WorkspaceRole.MEMBER)
    _add_member(db_session, ws_id, viewer, WorkspaceRole.VIEWER)
    provider = get_email_provider()
    assert isinstance(provider, InMemoryEmailProvider)

    now = datetime.now(UTC)

    # Direct creation as Completed must fail and leave no audit row.
    blocked_create = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Cannot start completed",
            "status": "completed",
        },
        headers=owner_h,
    )
    assert blocked_create.status_code == 422
    audit_res = client.get(
        f"/api/v1/audit?workspace_id={ws_id}&page_size=100", headers=owner_h
    )
    assert "task.created" not in [item["action"] for item in audit_res.json()["items"]]

    # Completed tasks must not appear in Due Today.
    today_task = _create_task(
        client,
        ws_id,
        member_h,
        title="Open due today",
        status="in_progress",
        due_date=now.isoformat(),
        assignee_id=_user_id(member),
        priority="high",
    )
    done_task = _create_task(
        client,
        ws_id,
        owner_h,
        title="Completed due today",
        status="in_progress",
        due_date=now.isoformat(),
        assignee_id=_user_id(member),
        priority="low",
    )
    provider.sent_messages.clear()
    complete_res = client.patch(
        f"/api/v1/tasks/{done_task['id']}",
        json={"status": "completed"},
        headers=member_h,
    )
    assert complete_res.status_code == 200
    # Completion creates audit, in-app notification, and existing email.
    task_audits = [a["action"] for a in _audit_for_task(client, ws_id, done_task["id"], owner_h)]
    assert "task.completed" in task_audits
    assert _notifications_for(db_session, _user_id(owner), NotificationType.TASK_COMPLETED)
    assert _emails_for(provider, "task_completed")

    today_res = client.get(
        f"/api/v1/tasks?workspace_id={ws_id}&due_filter=today", headers=owner_h
    )
    assert today_res.status_code == 200
    today_titles = [t["title"] for t in today_res.json()["items"]]
    assert "Open due today" in today_titles
    assert "Completed due today" not in today_titles

    overdue_res = client.get(
        f"/api/v1/tasks?workspace_id={ws_id}&due_filter=overdue", headers=owner_h
    )
    assert "Completed due today" not in [t["title"] for t in overdue_res.json()["items"]]
    upcoming_res = client.get(
        f"/api/v1/tasks?workspace_id={ws_id}&due_filter=upcoming", headers=owner_h
    )
    assert upcoming_res.status_code == 200

    # Timezone offset shifts the Due Today day boundary consistently.
    day_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    boundary_due = day_start + timedelta(minutes=30)
    boundary_task = _create_task(
        client,
        ws_id,
        owner_h,
        title="Timezone boundary task",
        status="in_progress",
        due_date=boundary_due.isoformat(),
    )
    offset_found = None
    for candidate in range(-840, 841, 30):
        shifted_now = now + timedelta(minutes=candidate)
        shifted_due = boundary_due + timedelta(minutes=candidate)
        if shifted_now.date() != shifted_due.date():
            offset_found = candidate
            break
    if offset_found is not None:
        filtered = client.get(
            f"/api/v1/tasks?workspace_id={ws_id}&due_filter=today&timezone_offset_minutes={offset_found}",
            headers=owner_h,
        )
        assert boundary_task["id"] not in [t["id"] for t in filtered.json()["items"]]

    # Critical priority update, audit, notification, filter, and sorting.
    provider.sent_messages.clear()
    priority_res = client.patch(
        f"/api/v1/tasks/{today_task['id']}",
        json={"priority": "critical"},
        headers=owner_h,
    )
    assert priority_res.status_code == 200
    assert priority_res.json()["priority"] == "critical"
    actions = _audit_for_task(client, ws_id, today_task["id"], owner_h)
    priority_audit = [a for a in actions if a["action"] == "task.priority_changed"]
    assert priority_audit
    assert "high -> critical" in (priority_audit[0]["details"] or "")
    assert _notifications_for(
        db_session, _user_id(member), NotificationType.TASK_PRIORITY_CHANGED
    )
    assert _emails_for(provider, "task_priority_changed") == []

    # Viewer cannot change priority.
    assert (
        client.patch(
            f"/api/v1/tasks/{today_task['id']}",
            json={"priority": "low"},
            headers=viewer_h,
        ).status_code
        == 403
    )

    critical_filter = client.get(
        f"/api/v1/tasks?workspace_id={ws_id}&priority=critical", headers=owner_h
    )
    assert critical_filter.status_code == 200
    assert [t["title"] for t in critical_filter.json()["items"]] == ["Open due today"]

    # Priority sorting puts critical first.
    priority_sorted = client.get(
        f"/api/v1/tasks?workspace_id={ws_id}&sort=priority&order=desc",
        headers=owner_h,
    )
    assert priority_sorted.status_code == 200
    priorities = [t["priority"] for t in priority_sorted.json()["items"]]
    assert priorities[0] == "critical"

    # Title sort, created/updated sort, unassigned and creator filters.
    title_sorted = client.get(
        f"/api/v1/tasks?workspace_id={ws_id}&sort=title&order=asc", headers=owner_h
    )
    titles = [t["title"] for t in title_sorted.json()["items"]]
    assert titles == sorted(titles, key=str.lower)

    unassigned_task = _create_task(
        client, ws_id, owner_h, title="Nobody owns this", status="todo"
    )
    unassigned_res = client.get(
        f"/api/v1/tasks?workspace_id={ws_id}&unassigned=true", headers=owner_h
    )
    unassigned_items = unassigned_res.json()["items"]
    assert unassigned_task["id"] in [t["id"] for t in unassigned_items]
    assert all(t["assignee"] is None for t in unassigned_items)

    creator_res = client.get(
        f"/api/v1/tasks?workspace_id={ws_id}&created_by_me=true", headers=member_h
    )
    assert creator_res.status_code == 200
    assert all(
        t["created_by"]["user_id"] == _user_id(member)
        for t in creator_res.json()["items"]
    )
    assert "Open due today" in [t["title"] for t in creator_res.json()["items"]]

    # Search safely escapes SQL wildcard characters.
    special = _create_task(
        client, ws_id, owner_h, title="100% _plan_ review", status="todo"
    )
    special_res = client.get(
        f"/api/v1/tasks?workspace_id={ws_id}&search=100%25%20_plan_",
        headers=owner_h,
    )
    assert special_res.status_code == 200
    assert [t["id"] for t in special_res.json()["items"]] == [special["id"]]


def test_phase7_removed_member_assignee_and_email_blocking(
    client: TestClient, db_session: Session
) -> None:
    owner = _register_verified(client, "Owner", "p7rm-owner@example.com")
    removed = _register_verified(client, "Removed", "p7rm-removed@example.com")
    ws_id = _create_workspace(client, owner["access_token"], "Removal Desk")
    owner_h = _headers(owner["access_token"])
    _add_member(db_session, ws_id, removed, WorkspaceRole.MEMBER)
    provider = get_email_provider()
    assert isinstance(provider, InMemoryEmailProvider)

    now = datetime.now(UTC)
    completing = _create_task(
        client,
        ws_id,
        owner_h,
        title="Finish after removal",
        status="in_progress",
        assignee_id=_user_id(removed),
        due_date=(now + timedelta(minutes=20)).isoformat(),
    )
    open_task = _create_task(
        client,
        ws_id,
        owner_h,
        title="Reminder after removal",
        status="in_progress",
        assignee_id=_user_id(removed),
        due_date=(now + timedelta(minutes=30)).isoformat(),
    )

    remove_res = client.delete(
        f"/api/v1/workspaces/{ws_id}/members/{_user_id(removed)}",
        headers=owner_h,
    )
    assert remove_res.status_code == 204, remove_res.text
    provider.sent_messages.clear()

    detail = client.get(f"/api/v1/tasks/{completing['id']}", headers=owner_h).json()
    assert detail["assignee"]["user_id"] == _user_id(removed)
    assert detail["assignee_is_workspace_member"] is False

    complete_res = client.patch(
        f"/api/v1/tasks/{completing['id']}",
        json={"status": "completed"},
        headers=owner_h,
    )
    assert complete_res.status_code == 200
    assert not any(
        msg.recipient == "p7rm-removed@example.com"
        for msg in _emails_for(provider, "task_completed")
    )
    assert not _notifications_for(
        db_session, _user_id(removed), NotificationType.TASK_COMPLETED
    )

    provider.sent_messages.clear()
    sched_settings = Settings(_env_file=None, EMAIL_ENABLED=True)
    run_scheduled_reminders(db_session, sched_settings, now=now)
    reminder_recipients = {
        msg.recipient
        for msg in provider.sent_messages
        if msg.email_type in ("task_reminder", "task_overdue")
    }
    assert "p7rm-removed@example.com" not in reminder_recipients
    assert "p7rm-owner@example.com" in reminder_recipients
    assert open_task["id"]


def test_phase7_checklists_and_comments(
    client: TestClient, db_session: Session
) -> None:
    owner = _register_verified(client, "Owner", "p7lc-owner@example.com")
    creator = _register_verified(client, "Creator", "p7lc-creator@example.com")
    assignee = _register_verified(client, "Assignee", "p7lc-assignee@example.com")
    viewer = _register_verified(client, "Viewer", "p7lc-viewer@example.com")
    outsider = _register_verified(client, "Outsider", "p7lc-outsider@example.com")
    ws_id = _create_workspace(client, owner["access_token"], "Collab Desk")
    other_ws = _create_workspace(client, outsider["access_token"], "Other Desk")
    owner_h = _headers(owner["access_token"])
    creator_h = _headers(creator["access_token"])
    assignee_h = _headers(assignee["access_token"])
    viewer_h = _headers(viewer["access_token"])
    outsider_h = _headers(outsider["access_token"])
    _add_member(db_session, ws_id, creator, WorkspaceRole.MEMBER)
    _add_member(db_session, ws_id, assignee, WorkspaceRole.MEMBER)
    _add_member(db_session, ws_id, viewer, WorkspaceRole.VIEWER)

    task = _create_task(
        client,
        ws_id,
        creator_h,
        title="Checklist and comment task",
        status="in_progress",
        assignee_id=_user_id(assignee),
    )

    # Checklist permissions, progress, and audit.
    item1 = client.post(
        f"/api/v1/tasks/{task['id']}/checklist",
        json={"title": "Prepare content"},
        headers=creator_h,
    )
    assert item1.status_code == 201, item1.text
    item2 = client.post(
        f"/api/v1/tasks/{task['id']}/checklist",
        json={"title": "Design homepage"},
        headers=creator_h,
    )
    assert item2.status_code == 201
    assert (
        client.post(
            f"/api/v1/tasks/{task['id']}/checklist",
            json={"title": "Assignee cannot add"},
            headers=assignee_h,
        ).status_code
        == 403
    )
    assert (
        client.patch(
            f"/api/v1/tasks/{task['id']}/checklist/{item1.json()['id']}",
            json={"is_done": True},
            headers=viewer_h,
        ).status_code
        == 403
    )
    toggled = client.patch(
        f"/api/v1/tasks/{task['id']}/checklist/{item1.json()['id']}",
        json={"is_done": True},
        headers=assignee_h,
    )
    assert toggled.status_code == 200
    assert toggled.json()["is_done"] is True
    assert (
        client.patch(
            f"/api/v1/tasks/{task['id']}/checklist/{item2.json()['id']}",
            json={"title": "Updated design"},
            headers=creator_h,
        ).status_code
        == 200
    )
    refreshed = client.get(f"/api/v1/tasks/{task['id']}", headers=viewer_h).json()
    assert refreshed["checklist_total"] == 2
    assert refreshed["checklist_done"] == 1
    assert client.get(f"/api/v1/tasks/{task['id']}/checklist", headers=viewer_h).status_code == 200
    assert (
        client.delete(
            f"/api/v1/tasks/{task['id']}/checklist/{item2.json()['id']}",
            headers=assignee_h,
        ).status_code
        == 403
    )
    assert (
        client.delete(
            f"/api/v1/tasks/{task['id']}/checklist/{item2.json()['id']}",
            headers=creator_h,
        ).status_code
        == 204
    )

    # Comments: create/list/edit/delete, ownership, viewer restriction, isolation.
    provider = get_email_provider()
    assert isinstance(provider, InMemoryEmailProvider)
    provider.sent_messages.clear()
    comment1 = client.post(
        f"/api/v1/tasks/{task['id']}/comments",
        json={"body": "First comment"},
        headers=creator_h,
    )
    assert comment1.status_code == 201, comment1.text
    comment2 = client.post(
        f"/api/v1/tasks/{task['id']}/comments",
        json={"body": "Second comment"},
        headers=owner_h,
    )
    assert comment2.status_code == 201
    assert (
        client.post(
            f"/api/v1/tasks/{task['id']}/comments",
            json={"body": "Viewer cannot comment"},
            headers=viewer_h,
        ).status_code
        == 403
    )
    comments_res = client.get(
        f"/api/v1/tasks/{task['id']}/comments", headers=viewer_h
    )
    assert comments_res.status_code == 200
    bodies = [c["body"] for c in comments_res.json()["items"]]
    assert bodies == ["First comment", "Second comment"]
    assert comments_res.json()["items"][0]["author"]["full_name"] == "Creator"
    assert (
        client.patch(
            f"/api/v1/tasks/{task['id']}/comments/{comment1.json()['id']}",
            json={"body": "Hijack"},
            headers=assignee_h,
        ).status_code
        == 403
    )
    edited = client.patch(
        f"/api/v1/tasks/{task['id']}/comments/{comment1.json()['id']}",
        json={"body": "Edited comment"},
        headers=creator_h,
    )
    assert edited.status_code == 200
    assert edited.json()["edited_at"] is not None
    assert (
        client.get(
            f"/api/v1/tasks/{task['id']}/comments", headers=outsider_h
        ).status_code
        == 404
    )
    assert (
        client.delete(
            f"/api/v1/tasks/{task['id']}/comments/{comment1.json()['id']}",
            headers=owner_h,
        ).status_code
        == 403
    )
    assert (
        client.delete(
            f"/api/v1/tasks/{task['id']}/comments/{comment1.json()['id']}",
            headers=creator_h,
        ).status_code
        == 204
    )
    assert _notifications_for(
        db_session, _user_id(assignee), NotificationType.TASK_COMMENT_ADDED
    )
    assert _emails_for(provider, "task_comment_added") == []

    actions = [a["action"] for a in _audit_for_task(client, ws_id, task["id"], owner_h)]
    for expected in (
        "task.checklist_item_added",
        "task.checklist_item_toggled",
        "task.checklist_item_updated",
        "task.checklist_item_removed",
        "task.comment_created",
        "task.comment_updated",
        "task.comment_deleted",
    ):
        assert expected in actions, expected


def test_phase7_dependencies_archive_restore_and_history(
    client: TestClient, db_session: Session
) -> None:
    owner = _register_verified(client, "Owner", "p7dp-owner@example.com")
    creator = _register_verified(client, "Creator", "p7dp-creator@example.com")
    assignee = _register_verified(client, "Assignee", "p7dp-assignee@example.com")
    viewer = _register_verified(client, "Viewer", "p7dp-viewer@example.com")
    outsider = _register_verified(client, "Outsider", "p7dp-outsider@example.com")
    ws_id = _create_workspace(client, owner["access_token"], "Dependency Desk")
    other_ws = _create_workspace(client, outsider["access_token"], "Foreign Desk")
    owner_h = _headers(owner["access_token"])
    creator_h = _headers(creator["access_token"])
    assignee_h = _headers(assignee["access_token"])
    viewer_h = _headers(viewer["access_token"])
    outsider_h = _headers(outsider["access_token"])
    _add_member(db_session, ws_id, creator, WorkspaceRole.MEMBER)
    _add_member(db_session, ws_id, assignee, WorkspaceRole.MEMBER)
    _add_member(db_session, ws_id, viewer, WorkspaceRole.VIEWER)

    project = client.post(
        "/api/v1/projects",
        json={"workspace_id": ws_id, "name": "Dependency Project"},
        headers=owner_h,
    ).json()

    blocker = _create_task(
        client,
        ws_id,
        creator_h,
        title="Blocker task",
        status="in_progress",
        project_id=project["id"],
    )
    dependent = _create_task(
        client,
        ws_id,
        creator_h,
        title="Dependent task",
        status="in_progress",
        assignee_id=_user_id(assignee),
        project_id=project["id"],
    )
    foreign = _create_task(
        client,
        other_ws,
        outsider_h,
        title="Foreign task",
        status="in_progress",
    )

    assert (
        client.post(
            f"/api/v1/tasks/{dependent['id']}/dependencies",
            json={"depends_on_task_id": dependent["id"]},
            headers=creator_h,
        ).status_code
        == 400
    )
    assert (
        client.post(
            f"/api/v1/tasks/{dependent['id']}/dependencies",
            json={"depends_on_task_id": foreign["id"]},
            headers=creator_h,
        ).status_code
        == 400
    )
    assert (
        client.post(
            f"/api/v1/tasks/{dependent['id']}/dependencies",
            json={"depends_on_task_id": blocker["id"]},
            headers=viewer_h,
        ).status_code
        == 403
    )
    assert (
        client.post(
            f"/api/v1/tasks/{dependent['id']}/dependencies",
            json={"depends_on_task_id": blocker["id"]},
            headers=assignee_h,
        ).status_code
        == 403
    )
    added = client.post(
        f"/api/v1/tasks/{dependent['id']}/dependencies",
        json={"depends_on_task_id": blocker["id"]},
        headers=creator_h,
    )
    assert added.status_code == 200, added.text
    assert [item["id"] for item in added.json()["blocked_by"]] == [blocker["id"]]
    duplicate = client.post(
        f"/api/v1/tasks/{dependent['id']}/dependencies",
        json={"depends_on_task_id": blocker["id"]},
        headers=creator_h,
    )
    assert duplicate.status_code == 409
    # Reverse edge creates a cycle.
    assert (
        client.post(
            f"/api/v1/tasks/{blocker['id']}/dependencies",
            json={"depends_on_task_id": dependent["id"]},
            headers=creator_h,
        ).status_code
        == 400
    )
    deps = client.get(
        f"/api/v1/tasks/{blocker['id']}/dependencies", headers=viewer_h
    )
    assert deps.status_code == 200
    assert [item["id"] for item in deps.json()["blocks"]] == [dependent["id"]]

    # Completing a task with an open blocker is rejected.
    assert (
        client.patch(
            f"/api/v1/tasks/{dependent['id']}",
            json={"status": "completed"},
            headers=creator_h,
        ).status_code
        == 409
    )
    # Completing the blocker unblocks and notifies the dependent task's people.
    complete_blocker = client.patch(
        f"/api/v1/tasks/{blocker['id']}",
        json={"status": "completed"},
        headers=owner_h,
    )
    assert complete_blocker.status_code == 200
    unblocked_notes = _notifications_for(
        db_session, _user_id(assignee), NotificationType.TASK_DEPENDENCY_COMPLETED
    )
    assert any("Task unblocked" in item.title for item in unblocked_notes)
    assert (
        client.patch(
            f"/api/v1/tasks/{dependent['id']}",
            json={"status": "completed"},
            headers=creator_h,
        ).status_code
        == 200
    )

    # Archive/restore through project preserves checklist and dependency data.
    archived_item = client.post(
        f"/api/v1/tasks/{dependent['id']}/checklist",
        json={"title": "Preserved item"},
        headers=creator_h,
    )
    assert archived_item.status_code == 201
    assert (
        client.post(f"/api/v1/projects/{project['id']}/archive", headers=owner_h).status_code
        == 200
    )
    assert (
        client.patch(
            f"/api/v1/tasks/{dependent['id']}",
            json={"priority": "low"},
            headers=owner_h,
        ).status_code
        == 403
    )
    assert (
        client.post(f"/api/v1/projects/{project['id']}/restore", headers=owner_h).status_code
        == 200
    )
    restored = client.get(f"/api/v1/tasks/{dependent['id']}", headers=owner_h).json()
    assert [item["title"] for item in restored["checklist_items"]] == ["Preserved item"]
    assert [item["id"] for item in restored["blocked_by"]] == [blocker["id"]]

    # Per-task history uses the existing audit API with entity filters.
    history = _audit_for_task(client, ws_id, dependent["id"], owner_h)
    assert history
    assert all(item["entity_id"] == dependent["id"] for item in history)
    history_actions = {item["action"] for item in history}
    assert {"task.created", "task.dependency_added", "task.checklist_item_added"} <= history_actions
    assert all(item["actor"] is not None for item in history)
    other_history = _audit_for_task(client, ws_id, blocker["id"], owner_h)
    assert all(item["entity_id"] == blocker["id"] for item in other_history)
    viewer_history = _audit_for_task(client, ws_id, dependent["id"], viewer_h)
    assert viewer_history

    # Remove dependency works and is audited.
    remove_task = _create_task(
        client, ws_id, creator_h, title="Remove dependency task", status="todo"
    )
    remove_blocker = _create_task(
        client, ws_id, creator_h, title="To be removed blocker", status="todo"
    )
    assert (
        client.post(
            f"/api/v1/tasks/{remove_task['id']}/dependencies",
            json={"depends_on_task_id": remove_blocker["id"]},
            headers=creator_h,
        ).status_code
        == 200
    )
    assert (
        client.delete(
            f"/api/v1/tasks/{remove_task['id']}/dependencies/{remove_blocker['id']}",
            headers=creator_h,
        ).status_code
        == 204
    )
    after_remove = client.get(
        f"/api/v1/tasks/{remove_task['id']}/dependencies", headers=viewer_h
    ).json()
    assert after_remove["blocked_by"] == []
    remove_actions = [
        a["action"] for a in _audit_for_task(client, ws_id, remove_task["id"], owner_h)
    ]
    assert "task.dependency_removed" in remove_actions

    # Archived task history is hidden from non-Owners by existing visibility rules.
    assert (
        client.post(f"/api/v1/projects/{project['id']}/archive", headers=owner_h).status_code
        == 200
    )
    member_history = _audit_for_task(client, ws_id, dependent["id"], creator_h)
    assert member_history == []
    owner_history = _audit_for_task(client, ws_id, dependent["id"], owner_h)
    assert owner_history


def test_phase7_labels_removed_from_api_schema_and_database(
    client: TestClient, db_session: Session
) -> None:
    owner = _register_verified(client, "Owner", "p7nolabel-owner@example.com")
    ws_id = _create_workspace(client, owner["access_token"], "No Labels Desk")
    headers = _headers(owner["access_token"])

    # Label endpoints no longer exist.
    assert (
        client.get(f"/api/v1/labels?workspace_id={ws_id}", headers=headers).status_code
        == 404
    )
    assert (
        client.post(
            "/api/v1/labels",
            json={"workspace_id": ws_id, "name": "Urgent"},
            headers=headers,
        ).status_code
        == 404
    )
    assert (
        client.patch(
            "/api/v1/labels/00000000-0000-0000-0000-000000000000",
            json={"name": "Renamed"},
            headers=headers,
        ).status_code
        == 404
    )
    assert (
        client.delete(
            "/api/v1/labels/00000000-0000-0000-0000-000000000000",
            headers=headers,
        ).status_code
        == 404
    )

    # Label routes, schemas, and fields are absent from the OpenAPI contract.
    openapi = client.get("/openapi.json").json()
    assert not any("label" in path.lower() for path in openapi["paths"])
    schemas = openapi["components"]["schemas"]
    assert "TaskLabelSummary" not in schemas
    assert "LabelResponse" not in schemas
    assert "LabelCreateRequest" not in schemas
    assert "labels" not in schemas["TaskResponse"].get("properties", {})
    assert "label_ids" not in schemas["TaskCreateRequest"].get("properties", {})
    assert "label_ids" not in schemas["TaskUpdateRequest"].get("properties", {})
    task_list_params = openapi["paths"]["/api/v1/tasks"]["get"].get("parameters", [])
    assert "label_id" not in {param["name"] for param in task_list_params}

    # Existing task create, list, and update flows stay intact.
    task = _create_task(
        client,
        ws_id,
        headers,
        title="Task without labels",
        label_ids=["00000000-0000-0000-0000-000000000000"],
    )
    assert "labels" not in task
    assert task["title"] == "Task without labels"
    listed = client.get(
        f"/api/v1/tasks?workspace_id={ws_id}", headers=headers
    )
    assert listed.status_code == 200
    assert [item["id"] for item in listed.json()["items"]] == [task["id"]]
    updated = client.patch(
        f"/api/v1/tasks/{task['id']}",
        json={"title": "Renamed task", "label_ids": []},
        headers=headers,
    )
    assert updated.status_code == 200
    assert updated.json()["title"] == "Renamed task"
    assert "labels" not in updated.json()

    # Label tables are gone from the application schema.
    table_names = set(inspect(db_session.get_bind()).get_table_names())
    assert "labels" not in table_names
    assert "task_labels" not in table_names
