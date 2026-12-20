from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from urllib.parse import parse_qs
from uuid import UUID

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models.workspace import WorkspaceMember, WorkspaceRole
from app.services.email.provider import InMemoryEmailProvider, get_email_provider


def _register_verified(
    client: TestClient,
    full_name: str,
    email: str,
    password: str = "StrongPass123!",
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
        if msg.recipient == email.strip().lower():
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
        "/api/v1/workspaces",
        json={"name": name},
        headers=_headers(token),
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _add_member(
    db_session: Session, workspace_id: str, auth: dict, role: WorkspaceRole
) -> None:
    db_session.add(
        WorkspaceMember(
            workspace_id=UUID(workspace_id),
            user_id=UUID(_user_id(auth)),
            role=role,
        )
    )
    db_session.commit()


def _activity(
    client: TestClient, workspace_id: str, headers: dict, **params
) -> dict:
    response = client.get(
        "/api/v1/audit",
        params={"workspace_id": workspace_id, **params},
        headers=headers,
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_dashboard_overview_my_work_filters_and_workspace_isolation(
    client: TestClient, db_session: Session
) -> None:
    owner = _register_verified(client, "Owner One", "p6-owner@example.com")
    member = _register_verified(client, "Member Two", "p6-member@example.com")
    outsider = _register_verified(client, "Outsider", "p6-outsider@example.com")
    owner_h = _headers(owner["access_token"])
    member_h = _headers(member["access_token"])
    outsider_h = _headers(outsider["access_token"])

    ws_id = _create_workspace(client, owner["access_token"], "Phase 6 Desk")
    other_ws_id = _create_workspace(
        client, outsider["access_token"], "Other Phase 6 Desk"
    )
    _add_member(db_session, ws_id, member, WorkspaceRole.MEMBER)

    now = datetime.now(UTC)
    owner_id = _user_id(owner)
    member_id = _user_id(member)

    project = client.post(
        "/api/v1/projects",
        json={
            "workspace_id": ws_id,
            "name": "Atlas Project",
            "description": "Dashboard project detail",
            "status": "active",
            "due_date": (now + timedelta(days=20)).date().isoformat(),
        },
        headers=owner_h,
    )
    assert project.status_code == 201
    project_id = project.json()["id"]

    event = client.post(
        "/api/v1/events",
        json={
            "workspace_id": ws_id,
            "title": "Atlas Event",
            "location_or_url": "https://meet.example.com/atlas",
            "starts_at": (now + timedelta(days=2)).isoformat(),
            "ends_at": (now + timedelta(days=2, hours=1)).isoformat(),
            "timezone": "UTC",
        },
        headers=owner_h,
    )
    assert event.status_code == 201
    event_id = event.json()["id"]

    # Self-assigned overdue task must appear under Assigned and Overdue, but not
    # under Created as well.
    overdue_self = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Overdue self task",
            "status": "todo",
            "priority": "high",
            "due_date": (now - timedelta(days=1)).isoformat(),
            "assignee_id": owner_id,
            "project_id": project_id,
        },
        headers=owner_h,
    )
    assert overdue_self.status_code == 201

    # Created by Owner, assigned to Member, due later than the due-soon window.
    owner_created = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Owner created for member",
            "status": "todo",
            "due_date": (now + timedelta(days=10)).isoformat(),
            "assignee_id": member_id,
        },
        headers=owner_h,
    )
    assert owner_created.status_code == 201

    # Created by Member, assigned to Owner, due soon.
    due_soon = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Due soon task",
            "status": "in_progress",
            "priority": "medium",
            "due_date": (now + timedelta(days=2)).isoformat(),
            "assignee_id": owner_id,
        },
        headers=member_h,
    )
    assert due_soon.status_code == 201

    recent_done = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Recent completed task",
            "status": "in_progress",
            "priority": "low",
            "due_date": (now - timedelta(days=2)).isoformat(),
            "assignee_id": owner_id,
        },
        headers=owner_h,
    )
    assert recent_done.status_code == 201
    assert client.patch(
        f"/api/v1/tasks/{recent_done.json()['id']}",
        json={"status": "completed"},
        headers=owner_h,
    ).status_code == 200

    later_task = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Later owner task",
            "status": "todo",
            "due_date": (now + timedelta(days=25)).isoformat(),
            "assignee_id": owner_id,
        },
        headers=owner_h,
    )
    assert later_task.status_code == 201

    # Task in another workspace must never appear in this workspace's dashboard.
    other_task = client.post(
        "/api/v1/tasks",
        json={"workspace_id": other_ws_id, "title": "Foreign task"},
        headers=outsider_h,
    )
    assert other_task.status_code == 201

    summary_res = client.get(
        f"/api/v1/dashboard/summary?workspace_id={ws_id}", headers=owner_h
    )
    assert summary_res.status_code == 200
    summary = summary_res.json()
    assert summary["counts"] == {
        "total": 5,
        "todo": 3,
        "in_progress": 1,
        "blocked": 0,
        "completed": 1,
        "overdue": 1,
    }
    assert summary["overview"] == {
        "members": 2,
        "active_projects": 1,
        "upcoming_events": 1,
    }
    assert [p["id"] for p in summary["active_projects"]] == [project_id]
    assert [e["id"] for e in summary["upcoming_events"]] == [event_id]
    assert summary["upcoming_deadlines"][0]["title"] == "Due soon task"
    assert [t["title"] for t in summary["overdue_deadlines"]] == [
        "Overdue self task"
    ]

    my_work = summary["my_work"]
    assigned_titles = [task["title"] for task in my_work["assigned"]]
    assert assigned_titles == [
        "Overdue self task",
        "Due soon task",
        "Later owner task",
    ]
    assert [task["title"] for task in my_work["created"]] == [
        "Owner created for member"
    ]
    assert [task["title"] for task in my_work["overdue"]] == [
        "Overdue self task"
    ]
    assert [task["title"] for task in my_work["due_soon"]] == ["Due soon task"]
    assert [task["title"] for task in my_work["recently_completed"]] == [
        "Recent completed task"
    ]
    assert all(
        task["project"] is not None or task["title"] != "Overdue self task"
        for task in my_work["assigned"]
    )
    assert summary["recent_activity"], "Dashboard should reuse recent activity"
    assert all(
        entry["workspace_id"] == ws_id for entry in summary["recent_activity"]
    )

    # Member's My Work is scoped to the member's own tasks.
    member_summary = client.get(
        f"/api/v1/dashboard/summary?workspace_id={ws_id}", headers=member_h
    ).json()
    assert [task["title"] for task in member_summary["my_work"]["assigned"]] == [
        "Owner created for member"
    ]
    assert [task["title"] for task in member_summary["my_work"]["created"]] == [
        "Due soon task"
    ]

    # Shared date range filters apply to deadlines and events.
    week_summary = client.get(
        f"/api/v1/dashboard/summary?workspace_id={ws_id}&range=week",
        headers=owner_h,
    ).json()
    assert [t["title"] for t in week_summary["upcoming_deadlines"]] == [
        "Due soon task"
    ]
    assert [e["id"] for e in week_summary["upcoming_events"]] == [event_id]
    assert week_summary["overview"]["upcoming_events"] == 1

    month_summary = client.get(
        f"/api/v1/dashboard/summary?workspace_id={ws_id}&range=month",
        headers=owner_h,
    ).json()
    assert [t["title"] for t in month_summary["upcoming_deadlines"]] == [
        "Due soon task",
        "Owner created for member",
        "Later owner task",
    ]

    today_summary = client.get(
        f"/api/v1/dashboard/summary?workspace_id={ws_id}&range=today",
        headers=owner_h,
    ).json()
    assert all(
        datetime.fromisoformat(task["due_date"]).date() == now.date()
        for task in today_summary["upcoming_deadlines"]
    )
    assert [
        t["title"] for t in today_summary["upcoming_deadlines"]
    ] != ["Later owner task"]

    # Unknown range is rejected.
    assert (
        client.get(
            f"/api/v1/dashboard/summary?workspace_id={ws_id}&range=decade",
            headers=owner_h,
        ).status_code
        == 422
    )

    # Each workspace dashboard returns only its own data.
    other_summary = client.get(
        f"/api/v1/dashboard/summary?workspace_id={other_ws_id}",
        headers=outsider_h,
    ).json()
    assert other_summary["counts"]["total"] == 1
    assert "Foreign task" in [
        task["title"]
        for task in other_summary["my_work"]["created"]
    ]
    assert "Overdue self task" not in [
        task["title"]
        for task in other_summary["my_work"]["assigned"]
    ]
    assert (
        client.get(
            f"/api/v1/dashboard/summary?workspace_id={ws_id}",
            headers=outsider_h,
        ).status_code
        == 403
    )

    # Viewer can read the dashboard in read-only mode.
    viewer = _register_verified(client, "Viewer", "p6-viewer@example.com")
    _add_member(db_session, ws_id, viewer, WorkspaceRole.VIEWER)
    viewer_h = _headers(viewer["access_token"])
    viewer_summary = client.get(
        f"/api/v1/dashboard/summary?workspace_id={ws_id}", headers=viewer_h
    )
    assert viewer_summary.status_code == 200
    assert viewer_summary.json()["my_work"] == {
        "assigned": [],
        "created": [],
        "recently_completed": [],
        "overdue": [],
        "due_soon": [],
    }


def test_activity_visibility_filters_pagination_and_cross_workspace(
    client: TestClient, db_session: Session
) -> None:
    owner = _register_verified(client, "Owner", "p6a-owner@example.com")
    admin = _register_verified(client, "Admin", "p6a-admin@example.com")
    member = _register_verified(client, "Member", "p6a-member@example.com")
    viewer = _register_verified(client, "Viewer", "p6a-viewer@example.com")
    outsider = _register_verified(client, "Outsider", "p6a-outsider@example.com")
    ws_id = _create_workspace(client, owner["access_token"], "Activity Desk")
    other_ws = _create_workspace(
        client, outsider["access_token"], "Other Activity Desk"
    )
    _add_member(db_session, ws_id, admin, WorkspaceRole.ADMIN)
    _add_member(db_session, ws_id, member, WorkspaceRole.MEMBER)
    _add_member(db_session, ws_id, viewer, WorkspaceRole.VIEWER)
    owner_h = _headers(owner["access_token"])
    admin_h = _headers(admin["access_token"])
    member_h = _headers(member["access_token"])
    viewer_h = _headers(viewer["access_token"])
    outsider_h = _headers(outsider["access_token"])

    note = client.post(
        "/api/v1/notes",
        json={
            "workspace_id": ws_id,
            "title": "Secret Roadmap Note",
            "content": "Sensitive planning details",
        },
        headers=owner_h,
    )
    assert note.status_code == 201

    visible_project = client.post(
        "/api/v1/projects",
        json={"workspace_id": ws_id, "name": "Visible Project"},
        headers=owner_h,
    ).json()
    archived_project = client.post(
        "/api/v1/projects",
        json={"workspace_id": ws_id, "name": "Hidden Archived Project"},
        headers=owner_h,
    ).json()
    archived_project_task = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Hidden Archived Task",
            "project_id": archived_project["id"],
        },
        headers=owner_h,
    )
    assert archived_project_task.status_code == 201
    assert client.post(
        f"/api/v1/projects/{archived_project['id']}/archive", headers=owner_h
    ).status_code == 200

    now = datetime.now(UTC)
    archived_event = client.post(
        "/api/v1/events",
        json={
            "workspace_id": ws_id,
            "title": "Hidden Archived Event",
            "starts_at": (now + timedelta(days=2)).isoformat(),
            "ends_at": (now + timedelta(days=2, hours=1)).isoformat(),
        },
        headers=owner_h,
    ).json()
    assert client.post(
        f"/api/v1/events/{archived_event['id']}/archive", headers=owner_h
    ).status_code == 200

    visible_task = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Visible Task",
            "project_id": visible_project["id"],
            "assignee_id": _user_id(member),
        },
        headers=owner_h,
    )
    assert visible_task.status_code == 201

    # Member action gives the actor filter a second actor.
    for index in range(4):
        assert (
            client.post(
                "/api/v1/tasks",
                json={"workspace_id": ws_id, "title": f"Member Task {index}"},
                headers=member_h,
            ).status_code
            == 201
        )

    invitation = client.post(
        f"/api/v1/workspaces/{ws_id}/invitations",
        json={"email": "private-invite@example.com", "role": "viewer"},
        headers=owner_h,
    )
    assert invitation.status_code == 201

    # Owner sees all activity including notes and archived resources.
    owner_activity = _activity(
        client, ws_id, owner_h, page_size=100
    )
    owner_actions = {item["action"] for item in owner_activity["items"]}
    assert "note.created" in owner_actions
    assert "project.archived" in owner_actions
    assert "event.archived" in owner_actions
    assert "workspace.member_invited" in owner_actions
    owner_summaries = " ".join(
        item["summary"] for item in owner_activity["items"]
    )
    assert "Hidden Archived Project" in owner_summaries
    assert "Hidden Archived Event" in owner_summaries
    assert "Secret Roadmap Note" in owner_summaries

    # Owner can open archived resources, notes, and active resources.
    archived_project_entries = [
        item
        for item in owner_activity["items"]
        if item["entity_type"] == "project"
        and item["entity_id"] == archived_project["id"]
    ]
    assert archived_project_entries
    assert archived_project_entries[0]["resource_available"] is True
    note_entries = [
        item
        for item in owner_activity["items"]
        if item["entity_type"] == "note"
    ]
    assert note_entries and note_entries[0]["resource_available"] is True

    # Viewer: Activity remains visible, but notes and archived resources are not.
    viewer_activity = _activity(client, ws_id, viewer_h, page_size=100)
    assert viewer_activity["total"] > 0
    viewer_types = {item["entity_type"] for item in viewer_activity["items"]}
    viewer_actions = {item["action"] for item in viewer_activity["items"]}
    viewer_text = " ".join(
        f"{item['summary']} {item['details'] or ''}"
        for item in viewer_activity["items"]
    )
    assert "note" not in viewer_types
    assert "note.created" not in viewer_actions
    assert "project.archived" not in viewer_actions
    assert "event.archived" not in viewer_actions
    assert "Secret Roadmap Note" not in viewer_text
    assert "Hidden Archived Project" not in viewer_text
    assert "Hidden Archived Event" not in viewer_text
    assert "Hidden Archived Task" not in viewer_text
    assert "private-invite@example.com" not in viewer_text
    assert "Visible Task" in viewer_text
    assert "workspace.member_invited" in viewer_actions
    assert any(
        item["entity_type"] == "task" and item["resource_available"]
        for item in viewer_activity["items"]
    )

    # Admin and Member can see notes, but not archived project/event/task activity.
    for headers in (admin_h, member_h):
        activity = _activity(client, ws_id, headers, page_size=100)
        types = {item["entity_type"] for item in activity["items"]}
        actions = {item["action"] for item in activity["items"]}
        text = " ".join(
            f"{item['summary']} {item['details'] or ''}"
            for item in activity["items"]
        )
        assert "note" in types
        assert "note.created" in actions
        assert "project.archived" not in actions
        assert "event.archived" not in actions
        assert "Hidden Archived Project" not in text
        assert "Hidden Archived Event" not in text
        assert "Hidden Archived Task" not in text

    # Category filters work server-side.
    note_filter = _activity(
        client, ws_id, owner_h, category="note", page_size=100
    )
    assert note_filter["total"] >= 1
    assert all(item["entity_type"] == "note" for item in note_filter["items"])

    workspace_filter = _activity(
        client, ws_id, owner_h, category="workspace", page_size=100
    )
    assert workspace_filter["total"] >= 1
    assert all(
        item["entity_type"] in {"workspace", "user", "workspace_invite"}
        for item in workspace_filter["items"]
    )

    # Actor filter works server-side.
    member_filter = _activity(
        client, ws_id, owner_h, actor_id=_user_id(member), page_size=100
    )
    assert member_filter["total"] >= 4
    assert all(
        item["actor"] and item["actor"]["user_id"] == _user_id(member)
        for item in member_filter["items"]
    )

    # Date filters are inclusive and invalid ranges are rejected.
    today = datetime.now(UTC).date()
    today_filter = _activity(
        client,
        ws_id,
        owner_h,
        from_date=today.isoformat(),
        to_date=today.isoformat(),
        page_size=100,
    )
    assert today_filter["total"] > 0
    yesterday = (today - timedelta(days=1)).isoformat()
    older_filter = _activity(
        client,
        ws_id,
        owner_h,
        from_date=yesterday,
        to_date=yesterday,
        page_size=100,
    )
    assert older_filter["total"] == 0
    invalid_range = client.get(
        "/api/v1/audit",
        params={
            "workspace_id": ws_id,
            "from_date": today.isoformat(),
            "to_date": (today - timedelta(days=2)).isoformat(),
        },
        headers=owner_h,
    )
    assert invalid_range.status_code == 422
    invalid_category = client.get(
        "/api/v1/audit",
        params={"workspace_id": ws_id, "category": "unknown"},
        headers=owner_h,
    )
    assert invalid_category.status_code == 422

    # Server-side pagination keeps filters and does not repeat records.
    page_one = _activity(
        client, ws_id, owner_h, category="task", page=1, page_size=2
    )
    page_two = _activity(
        client, ws_id, owner_h, category="task", page=2, page_size=2
    )
    assert len(page_one["items"]) == 2
    assert page_one["total"] >= 4
    assert page_one["total_pages"] >= 2
    assert page_two["page"] == 2
    assert page_two["total"] == page_one["total"]
    assert all(item["entity_type"] == "task" for item in page_one["items"])
    assert all(item["entity_type"] == "task" for item in page_two["items"])
    assert {item["id"] for item in page_one["items"]}.isdisjoint(
        {item["id"] for item in page_two["items"]}
    )

    # Cross-workspace access is denied.
    assert (
        client.get(
            f"/api/v1/audit?workspace_id={ws_id}", headers=outsider_h
        ).status_code
        == 403
    )
    assert (
        client.get(
            f"/api/v1/audit?workspace_id={other_ws}", headers=owner_h
        ).status_code
        == 403
    )


def test_archived_task_progress_and_audit_logging_gaps(
    client: TestClient, db_session: Session
) -> None:
    owner = _register_verified(client, "Owner", "p6g-owner@example.com")
    member = _register_verified(client, "Member User", "p6g-member@example.com")
    viewer = _register_verified(client, "Viewer User", "p6g-viewer@example.com")
    ws_id = _create_workspace(client, owner["access_token"], "Progress Desk")
    _add_member(db_session, ws_id, member, WorkspaceRole.MEMBER)
    _add_member(db_session, ws_id, viewer, WorkspaceRole.VIEWER)
    owner_h = _headers(owner["access_token"])
    member_h = _headers(member["access_token"])
    viewer_h = _headers(viewer["access_token"])
    owner_id = _user_id(owner)
    member_id = _user_id(member)
    viewer_id = _user_id(viewer)

    now = datetime.now(UTC)

    # Project progress excludes tasks archived by an archived event.
    project = client.post(
        "/api/v1/projects",
        json={
            "workspace_id": ws_id,
            "name": "Progress Project",
            "member_ids": [member_id],
        },
        headers=owner_h,
    ).json()
    event = client.post(
        "/api/v1/events",
        json={
            "workspace_id": ws_id,
            "title": "Progress Event",
            "starts_at": (now + timedelta(days=3)).isoformat(),
            "ends_at": (now + timedelta(days=3, hours=1)).isoformat(),
            "participant_ids": [member_id, viewer_id],
        },
        headers=owner_h,
    ).json()
    shared_completed = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Shared completed task",
            "status": "in_progress",
            "project_id": project["id"],
            "event_id": event["id"],
        },
        headers=owner_h,
    )
    assert shared_completed.status_code == 201
    assert client.patch(
        f"/api/v1/tasks/{shared_completed.json()['id']}",
        json={"status": "completed"},
        headers=owner_h,
    ).status_code == 200
    active_project_task = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Active project task",
            "project_id": project["id"],
        },
        headers=owner_h,
    )
    assert active_project_task.status_code == 201

    assert client.post(
        f"/api/v1/events/{event['id']}/archive", headers=owner_h
    ).status_code == 200
    project_detail = client.get(
        f"/api/v1/projects/{project['id']}", headers=owner_h
    ).json()
    assert project_detail["total_tasks"] == 1
    assert project_detail["completed_tasks"] == 0
    assert project_detail["progress_percent"] == 0
    assert [task["title"] for task in project_detail["tasks"]] == [
        "Active project task"
    ]
    assert client.post(
        f"/api/v1/events/{event['id']}/restore", headers=owner_h
    ).status_code == 200
    restored_project = client.get(
        f"/api/v1/projects/{project['id']}", headers=owner_h
    ).json()
    assert restored_project["total_tasks"] == 2
    assert restored_project["completed_tasks"] == 1
    assert restored_project["progress_percent"] == 50

    # Event readiness excludes tasks archived by an archived project.
    project_two = client.post(
        "/api/v1/projects",
        json={"workspace_id": ws_id, "name": "Archived Parent Project"},
        headers=owner_h,
    ).json()
    event_two = client.post(
        "/api/v1/events",
        json={
            "workspace_id": ws_id,
            "title": "Active Readiness Event",
            "starts_at": (now + timedelta(days=4)).isoformat(),
            "ends_at": (now + timedelta(days=4, hours=1)).isoformat(),
        },
        headers=owner_h,
    ).json()
    completed_event_task = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Event completed task",
            "status": "in_progress",
            "project_id": project_two["id"],
            "event_id": event_two["id"],
        },
        headers=owner_h,
    )
    assert completed_event_task.status_code == 201
    assert client.patch(
        f"/api/v1/tasks/{completed_event_task.json()['id']}",
        json={"status": "completed"},
        headers=owner_h,
    ).status_code == 200
    open_event_task = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Event open task",
            "event_id": event_two["id"],
        },
        headers=owner_h,
    )
    assert open_event_task.status_code == 201
    assert client.post(
        f"/api/v1/projects/{project_two['id']}/archive", headers=owner_h
    ).status_code == 200
    event_two_detail = client.get(
        f"/api/v1/events/{event_two['id']}", headers=owner_h
    ).json()
    assert event_two_detail["total_tasks"] == 1
    assert event_two_detail["completed_tasks"] == 0
    assert event_two_detail["readiness_percent"] == 0
    assert [task["title"] for task in event_two_detail["tasks"]] == [
        "Event open task"
    ]
    assert client.post(
        f"/api/v1/projects/{project_two['id']}/restore", headers=owner_h
    ).status_code == 200
    restored_event = client.get(
        f"/api/v1/events/{event_two['id']}", headers=owner_h
    ).json()
    assert restored_event["total_tasks"] == 2
    assert restored_event["completed_tasks"] == 1
    assert restored_event["readiness_percent"] == 50

    # Task assignment, status, completion, and reopen actions are recorded.
    assigned_task = client.post(
        "/api/v1/tasks",
        json={
            "workspace_id": ws_id,
            "title": "Audit workflow task",
            "assignee_id": member_id,
        },
        headers=owner_h,
    ).json()
    assigned_id = assigned_task["id"]
    assert client.patch(
        f"/api/v1/tasks/{assigned_id}",
        json={"status": "in_progress"},
        headers=member_h,
    ).status_code == 200
    assert client.patch(
        f"/api/v1/tasks/{assigned_id}",
        json={"status": "completed"},
        headers=member_h,
    ).status_code == 200
    assert client.patch(
        f"/api/v1/tasks/{assigned_id}",
        json={"status": "todo"},
        headers=member_h,
    ).status_code == 200
    assert client.patch(
        f"/api/v1/tasks/{assigned_id}",
        json={"assignee_id": owner_id},
        headers=owner_h,
    ).status_code == 200

    # Project membership add/remove actions are recorded with names.
    project_members = client.patch(
        f"/api/v1/projects/{project['id']}",
        json={"member_ids": [viewer_id]},
        headers=owner_h,
    )
    assert project_members.status_code == 200

    # Event participant add/remove actions are recorded with names.
    assert client.patch(
        f"/api/v1/events/{event['id']}",
        json={"participant_ids": [viewer_id]},
        headers=owner_h,
    ).status_code == 200

    # Workspace invitation, role change, joined member, and removal are recorded.
    invite = client.post(
        f"/api/v1/workspaces/{ws_id}/invitations",
        json={"email": "private-invite@example.com", "role": "viewer"},
        headers=owner_h,
    )
    assert invite.status_code == 201
    assert client.patch(
        f"/api/v1/workspaces/{ws_id}/members/{member_id}",
        json={"role": "viewer"},
        headers=owner_h,
    ).status_code == 200

    # Failed operations do not add audit records.
    total_before_failed = _activity(client, ws_id, owner_h, page_size=100)[
        "total"
    ]
    assert (
        client.post(
            "/api/v1/tasks",
            json={"workspace_id": ws_id, "title": "Viewer cannot create"},
            headers=viewer_h,
        ).status_code
        == 403
    )
    total_after_failed = _activity(client, ws_id, owner_h, page_size=100)[
        "total"
    ]
    assert total_after_failed == total_before_failed

    activity = _activity(client, ws_id, owner_h, page_size=100)
    items = activity["items"]
    actions = [item["action"] for item in items]
    for expected in (
        "task.created",
        "task.assigned",
        "task.status_changed",
        "task.completed",
        "task.reopened",
        "task.reassigned",
        "project.member_added",
        "project.member_removed",
        "event.participant_added",
        "event.participant_removed",
        "workspace.member_invited",
        "workspace.role_changed",
    ):
        assert expected in actions, expected

    assert (
        client.post(
            f"/api/v1/workspaces/{ws_id}/invitations", headers=owner_h,
            json={"email": "another-invite@example.com", "role": "member"},
        ).status_code
        == 201
    )
    entries = _activity(client, ws_id, owner_h, page_size=100)["items"]
    invite_entries = [
        item for item in entries if item["action"] == "workspace.member_invited"
    ]
    assert invite_entries
    assert all(
        "private-invite@example.com" not in item["summary"]
        and "another-invite@example.com" not in item["summary"]
        and "private-invite@example.com" not in (item["details"] or "")
        and "another-invite@example.com" not in (item["details"] or "")
        for item in invite_entries
    )

    role_entries = [
        item for item in entries if item["action"] == "workspace.role_changed"
    ]
    assert role_entries
    assert "Member User" in role_entries[0]["summary"]

    member_added = [
        item for item in entries if item["action"] == "project.member_added"
    ]
    project_removed = [
        item for item in entries if item["action"] == "project.member_removed"
    ]
    assert any("Member User" in item["summary"] for item in member_added) or any(
        "Viewer User" in item["summary"] for item in member_added
    )
    assert any("Member User" in item["summary"] for item in project_removed)

    event_added = [
        item for item in entries if item["action"] == "event.participant_added"
    ]
    event_removed = [
        item for item in entries if item["action"] == "event.participant_removed"
    ]
    assert any("Member User" in item["summary"] for item in event_added)
    assert any("Member User" in item["summary"] for item in event_removed)

    task_assigned = [
        item for item in entries if item["action"] == "task.assigned"
    ]
    assert any("Member User" in item["summary"] for item in task_assigned)

    # Viewer cannot perform task-management actions and gets no notes in activity.
    assert (
        client.patch(
            f"/api/v1/tasks/{assigned_id}",
            json={"status": "in_progress"},
            headers=viewer_h,
        ).status_code
        == 403
    )
