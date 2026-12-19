from __future__ import annotations

from pathlib import Path
from threading import Barrier, Lock, Thread
from uuid import UUID, uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.db.base import Base
from app.models.notification import Notification, NotificationType
from app.models.task import Task, TaskPriority, TaskStatus
from app.models.user import User
from app.models.workspace import (
    InvitationStatus,
    Workspace,
    WorkspaceInvitation,
    WorkspaceMember,
    WorkspaceRole,
)
from app.schemas.task import TaskUpdateRequest
from app.schemas.workspace import (
    WorkspaceInviteCreateRequest,
    WorkspaceMemberRoleUpdateRequest,
    WorkspaceOwnershipTransferRequest,
    WorkspaceUpdateRequest,
)
from app.services.email.provider import InMemoryEmailProvider, get_email_provider
from app.services.task_service import update_task
from app.services.workspace_service import (
    create_workspace_invitation,
    delete_workspace,
    remove_workspace_member,
    revoke_workspace_invitation,
    transfer_workspace_ownership,
    update_member_role,
    update_workspace,
)


def _make_file_db(tmp_path: Path):
    engine = create_engine(
        f"sqlite:///{tmp_path / 'concurrency.db'}",
        connect_args={"check_same_thread": False, "timeout": 30},
    )
    Base.metadata.create_all(engine)
    factory = sessionmaker(
        bind=engine, autocommit=False, autoflush=False, class_=Session
    )
    return engine, factory


def _seed_workspace(
    factory, roles: list[WorkspaceRole]
) -> tuple[UUID, list[UUID]]:
    with factory() as db:
        batch = uuid4().hex[:8]
        users = [
            User(
                full_name=f"User {index}",
                email=f"race-{batch}-{index}@example.com",
                password_hash="not-used",
                is_active=True,
                is_email_verified=True,
            )
            for index in range(len(roles))
        ]
        db.add_all(users)
        db.flush()
        workspace = Workspace(name="Concurrency Workspace", owner_id=users[0].id)
        db.add(workspace)
        db.flush()
        for user, role in zip(users, roles, strict=True):
            db.add(
                WorkspaceMember(
                    workspace_id=workspace.id,
                    user_id=user.id,
                    role=role,
                )
            )
        db.commit()
        return workspace.id, [user.id for user in users]


def _run_threads(targets) -> list[tuple[str, object]]:
    barrier = Barrier(len(targets))
    results: list[tuple[str, object]] = []
    results_lock = Lock()

    def runner(target):
        barrier.wait(timeout=10)
        try:
            value = target()
            with results_lock:
                results.append(("ok", value))
        except HTTPException as exc:
            with results_lock:
                results.append(("http", exc.status_code))
        except Exception as exc:  # pragma: no cover - diagnostic for test races
            with results_lock:
                results.append(("error", repr(exc)))

    threads = [Thread(target=runner, args=(target,)) for target in targets]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)
        assert not thread.is_alive()
    return results


def test_workspace_single_owner_database_index(tmp_path: Path) -> None:
    _, factory = _make_file_db(tmp_path)
    workspace_id, user_ids = _seed_workspace(
        factory, [WorkspaceRole.OWNER, WorkspaceRole.MEMBER]
    )
    with factory() as db:
        member = db.scalar(
            select(WorkspaceMember).where(
                WorkspaceMember.workspace_id == workspace_id,
                WorkspaceMember.user_id == user_ids[1],
            )
        )
        assert member is not None
        member.role = WorkspaceRole.OWNER
        db.add(member)
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()


def test_h1_concurrent_ownership_transfers_keep_single_owner(tmp_path: Path) -> None:
    _, factory = _make_file_db(tmp_path)
    workspace_id, user_ids = _seed_workspace(
        factory,
        [WorkspaceRole.OWNER, WorkspaceRole.MEMBER, WorkspaceRole.MEMBER],
    )
    owner_id, first_target, second_target = user_ids

    def transfer_to(target_id: UUID):
        with factory() as db:
            actor_membership = db.scalar(
                select(WorkspaceMember).where(
                    WorkspaceMember.workspace_id == workspace_id,
                    WorkspaceMember.user_id == owner_id,
                )
            )
            assert actor_membership is not None
            db.expunge(actor_membership)
            db.commit()
            try:
                response = transfer_workspace_ownership(
                    db,
                    actor_membership,
                    WorkspaceOwnershipTransferRequest(new_owner_id=target_id),
                )
                return target_id if response.owner_id == target_id else None
            except Exception:
                db.rollback()
                raise

    results = _run_threads(
        [
            lambda: transfer_to(first_target),
            lambda: transfer_to(second_target),
        ]
    )
    successes = [value for status, value in results if status == "ok"]
    failures = [value for status, value in results if status != "ok"]
    assert len(successes) == 1
    assert successes[0] in {first_target, second_target}
    assert len(failures) == 1
    assert failures[0] in {400, 403, 409}

    with factory() as db:
        workspace = db.get(Workspace, workspace_id)
        assert workspace is not None
        assert workspace.owner_id == successes[0]
        owner_rows = db.scalars(
            select(WorkspaceMember).where(
                WorkspaceMember.workspace_id == workspace_id,
                WorkspaceMember.role == WorkspaceRole.OWNER,
            )
        ).all()
        assert len(owner_rows) == 1
        assert owner_rows[0].user_id == workspace.owner_id
        previous_owner = db.scalar(
            select(WorkspaceMember).where(
                WorkspaceMember.workspace_id == workspace_id,
                WorkspaceMember.user_id == owner_id,
            )
        )
        assert previous_owner is not None
        assert previous_owner.role == WorkspaceRole.ADMIN


def test_h1_concurrent_duplicate_role_change_notifies_once(tmp_path: Path) -> None:
    _, factory = _make_file_db(tmp_path)
    workspace_id, user_ids = _seed_workspace(
        factory, [WorkspaceRole.OWNER, WorkspaceRole.MEMBER]
    )
    owner_id, target_id = user_ids

    def change_role():
        with factory() as db:
            actor_membership = db.scalar(
                select(WorkspaceMember).where(
                    WorkspaceMember.workspace_id == workspace_id,
                    WorkspaceMember.user_id == owner_id,
                )
            )
            assert actor_membership is not None
            db.expunge(actor_membership)
            db.commit()
            try:
                return update_member_role(
                    db,
                    actor_membership,
                    target_id,
                    WorkspaceMemberRoleUpdateRequest(role=WorkspaceRole.VIEWER),
                ).role
            except Exception:
                db.rollback()
                raise

    results = _run_threads([change_role, change_role])
    assert all(status == "ok" for status, _ in results)
    assert all(value == WorkspaceRole.VIEWER for _, value in results)
    with factory() as db:
        target = db.scalar(
            select(WorkspaceMember).where(
                WorkspaceMember.workspace_id == workspace_id,
                WorkspaceMember.user_id == target_id,
            )
        )
        assert target is not None and target.role == WorkspaceRole.VIEWER
        notes = db.scalars(
            select(Notification).where(
                Notification.workspace_id == workspace_id,
                Notification.user_id == target_id,
                Notification.type == NotificationType.WORKSPACE_ROLE_CHANGED,
            )
        ).all()
        assert len(notes) == 1


def test_h1_concurrent_duplicate_removal_and_stale_actor_recheck(
    tmp_path: Path,
) -> None:
    _, factory = _make_file_db(tmp_path)
    workspace_id, user_ids = _seed_workspace(
        factory, [WorkspaceRole.OWNER, WorkspaceRole.MEMBER]
    )
    owner_id, target_id = user_ids

    def remove_target():
        with factory() as db:
            actor_membership = db.scalar(
                select(WorkspaceMember).where(
                    WorkspaceMember.workspace_id == workspace_id,
                    WorkspaceMember.user_id == owner_id,
                )
            )
            assert actor_membership is not None
            db.expunge(actor_membership)
            db.commit()
            try:
                remove_workspace_member(db, actor_membership, target_id)
                return "removed"
            except Exception:
                db.rollback()
                raise

    results = _run_threads([remove_target, remove_target])
    assert sorted(status for status, _ in results) == ["http", "ok"]
    assert [value for status, value in results if status == "http"] == [404]
    with factory() as db:
        assert db.scalar(
            select(WorkspaceMember).where(
                WorkspaceMember.workspace_id == workspace_id,
                WorkspaceMember.user_id == target_id,
            )
        ) is None
        notes = db.scalars(
            select(Notification).where(
                Notification.workspace_id == workspace_id,
                Notification.user_id == target_id,
                Notification.type == NotificationType.WORKSPACE_MEMBER_REMOVED,
            )
        ).all()
        assert len(notes) == 1

    # A stale admin membership must not authorize removal after demotion.
    stale_ws, stale_users = _seed_workspace(
        factory,
        [WorkspaceRole.OWNER, WorkspaceRole.ADMIN, WorkspaceRole.MEMBER],
    )
    _, stale_admin_id, stale_member_id = stale_users
    with factory() as db:
        stale_membership = db.scalar(
            select(WorkspaceMember).where(
                WorkspaceMember.workspace_id == stale_ws,
                WorkspaceMember.user_id == stale_admin_id,
            )
        )
        assert stale_membership is not None
        assert stale_membership.role == WorkspaceRole.ADMIN
        db.expunge(stale_membership)
        db.commit()
    with factory() as db:
        admin_row = db.scalar(
            select(WorkspaceMember).where(
                WorkspaceMember.workspace_id == stale_ws,
                WorkspaceMember.user_id == stale_admin_id,
            )
        )
        assert admin_row is not None
        admin_row.role = WorkspaceRole.VIEWER
        db.commit()
    with factory() as db:
        with pytest.raises(HTTPException) as exc_info:
            remove_workspace_member(db, stale_membership, stale_member_id)
        assert exc_info.value.status_code == 403
        db.rollback()
        assert db.scalar(
            select(WorkspaceMember).where(
                WorkspaceMember.workspace_id == stale_ws,
                WorkspaceMember.user_id == stale_member_id,
            )
        ) is not None


def test_m1_concurrent_task_completion_creates_one_notification(
    tmp_path: Path,
) -> None:
    _, factory = _make_file_db(tmp_path)
    workspace_id, user_ids = _seed_workspace(
        factory, [WorkspaceRole.OWNER, WorkspaceRole.MEMBER]
    )
    owner_id, assignee_id = user_ids
    with factory() as db:
        task = Task(
            workspace_id=workspace_id,
            title="Concurrent completion",
            status=TaskStatus.IN_PROGRESS,
            priority=TaskPriority.MEDIUM,
            assignee_id=assignee_id,
            created_by_id=owner_id,
        )
        db.add(task)
        db.commit()
        task_id = task.id

    def complete_task():
        with factory() as db:
            actor = db.get(User, owner_id)
            assert actor is not None
            db.expunge(actor)
            db.commit()
            try:
                updated = update_task(
                    db,
                    task_id,
                    actor,
                    TaskUpdateRequest(status=TaskStatus.COMPLETED),
                )
                return updated.status
            except Exception:
                db.rollback()
                raise

    results = _run_threads([complete_task, complete_task])
    assert all(status == "ok" for status, _ in results)
    assert all(value == TaskStatus.COMPLETED for _, value in results)
    with factory() as db:
        task = db.get(Task, task_id)
        assert task is not None and task.status == TaskStatus.COMPLETED
        notes = db.scalars(
            select(Notification).where(
                Notification.workspace_id == workspace_id,
                Notification.user_id == assignee_id,
                Notification.type == NotificationType.TASK_COMPLETED,
            )
        ).all()
        assert len(notes) == 1
        assert notes[0].related_entity_id == str(task_id)


def test_medium_concurrent_invitation_creation_produces_single_invite(
    tmp_path: Path,
) -> None:
    _, factory = _make_file_db(tmp_path)
    workspace_id, user_ids = _seed_workspace(factory, [WorkspaceRole.OWNER])
    owner_id = user_ids[0]
    with factory() as db:
        invitee = User(
            full_name='Invitee',
            email='race-invitee@example.com',
            password_hash='not-used',
            is_active=True,
            is_email_verified=True,
        )
        db.add(invitee)
        db.commit()
        invitee_id = invitee.id

    provider = get_email_provider()
    assert isinstance(provider, InMemoryEmailProvider)
    provider.sent_messages.clear()

    def create_invite():
        with factory() as db:
            actor_membership = db.scalar(
                select(WorkspaceMember).where(
                    WorkspaceMember.workspace_id == workspace_id,
                    WorkspaceMember.user_id == owner_id,
                )
            )
            actor_user = db.get(User, owner_id)
            assert actor_membership is not None
            assert actor_user is not None
            db.expunge(actor_membership)
            db.expunge(actor_user)
            db.commit()
            try:
                response = create_workspace_invitation(
                    db,
                    actor_membership,
                    actor_user,
                    WorkspaceInviteCreateRequest(
                        email='Race-Invitee@Example.com',
                        role=WorkspaceRole.MEMBER,
                    ),
                )
                return response.email
            except Exception:
                db.rollback()
                raise

    results = _run_threads([create_invite, create_invite])
    assert [status for status, _ in results].count('ok') == 1
    assert [status for status, _ in results].count('http') == 1
    assert ('http', 409) in results
    assert ('ok', 'race-invitee@example.com') in results

    with factory() as db:
        invites = db.scalars(
            select(WorkspaceInvitation).where(
                WorkspaceInvitation.workspace_id == workspace_id,
                WorkspaceInvitation.status == InvitationStatus.PENDING,
            )
        ).all()
        assert len(invites) == 1
        assert invites[0].email == 'race-invitee@example.com'
        notes = db.scalars(
            select(Notification).where(
                Notification.workspace_id == workspace_id,
                Notification.user_id == invitee_id,
                Notification.type == NotificationType.WORKSPACE_INVITE,
            )
        ).all()
        assert len(notes) == 1

    invitation_emails = [
        message
        for message in provider.sent_messages
        if message.recipient == 'race-invitee@example.com'
        and message.email_type == 'workspace_invitation'
    ]
    assert len(invitation_emails) == 1


def test_medium_stale_owner_cannot_delete_after_ownership_transfer(
    tmp_path: Path,
) -> None:
    _, factory = _make_file_db(tmp_path)
    workspace_id, user_ids = _seed_workspace(
        factory, [WorkspaceRole.OWNER, WorkspaceRole.MEMBER]
    )
    owner_id, new_owner_id = user_ids
    with factory() as db:
        stale_membership = db.scalar(
            select(WorkspaceMember).where(
                WorkspaceMember.workspace_id == workspace_id,
                WorkspaceMember.user_id == owner_id,
            )
        )
        assert stale_membership is not None
        db.expunge(stale_membership)
        db.commit()

    with factory() as db:
        current_owner = db.scalar(
            select(WorkspaceMember).where(
                WorkspaceMember.workspace_id == workspace_id,
                WorkspaceMember.user_id == owner_id,
            )
        )
        assert current_owner is not None
        transfer_workspace_ownership(
            db,
            current_owner,
            WorkspaceOwnershipTransferRequest(new_owner_id=new_owner_id),
        )

    with factory() as db:
        with pytest.raises(HTTPException) as exc_info:
            delete_workspace(db, stale_membership)
        assert exc_info.value.status_code == 403
        db.rollback()
        workspace = db.get(Workspace, workspace_id)
        assert workspace is not None
        assert workspace.owner_id == new_owner_id


def test_medium_stale_admin_cannot_update_or_invite_after_demotion(
    tmp_path: Path,
) -> None:
    _, factory = _make_file_db(tmp_path)
    workspace_id, user_ids = _seed_workspace(
        factory,
        [WorkspaceRole.OWNER, WorkspaceRole.ADMIN, WorkspaceRole.MEMBER],
    )
    owner_id, admin_id, _ = user_ids
    with factory() as db:
        pending_invite = WorkspaceInvitation(
            workspace_id=workspace_id,
            email='pending-target@example.com',
            role=WorkspaceRole.MEMBER,
            token=uuid4().hex,
            invited_by_id=owner_id,
            status=InvitationStatus.PENDING,
        )
        db.add(pending_invite)
        db.commit()
        pending_invite_id = pending_invite.id

    with factory() as db:
        stale_membership = db.scalar(
            select(WorkspaceMember).where(
                WorkspaceMember.workspace_id == workspace_id,
                WorkspaceMember.user_id == admin_id,
            )
        )
        stale_user = db.get(User, admin_id)
        assert stale_membership is not None
        assert stale_membership.role == WorkspaceRole.ADMIN
        assert stale_user is not None
        db.expunge(stale_membership)
        db.expunge(stale_user)
        db.commit()

    with factory() as db:
        admin_row = db.scalar(
            select(WorkspaceMember).where(
                WorkspaceMember.workspace_id == workspace_id,
                WorkspaceMember.user_id == admin_id,
            )
        )
        assert admin_row is not None
        admin_row.role = WorkspaceRole.VIEWER
        db.commit()

    with factory() as db:
        with pytest.raises(HTTPException) as exc_info:
            update_workspace(
                db,
                stale_membership,
                WorkspaceUpdateRequest(name='Blocked update'),
            )
        assert exc_info.value.status_code == 403
        db.rollback()

        with pytest.raises(HTTPException) as exc_info:
            create_workspace_invitation(
                db,
                stale_membership,
                stale_user,
                WorkspaceInviteCreateRequest(
                    email='blocked-target@example.com',
                    role=WorkspaceRole.MEMBER,
                ),
            )
        assert exc_info.value.status_code == 403
        db.rollback()

        with pytest.raises(HTTPException) as exc_info:
            revoke_workspace_invitation(db, stale_membership, pending_invite_id)
        assert exc_info.value.status_code == 403
        db.rollback()

        workspace = db.get(Workspace, workspace_id)
        assert workspace is not None
        assert workspace.name == 'Concurrency Workspace'
        pending_invite = db.get(WorkspaceInvitation, pending_invite_id)
        assert pending_invite is not None
        assert pending_invite.status == InvitationStatus.PENDING
        assert (
            db.scalar(
                select(WorkspaceInvitation).where(
                    WorkspaceInvitation.workspace_id == workspace_id,
                    WorkspaceInvitation.email == 'blocked-target@example.com',
                )
            )
            is None
        )
