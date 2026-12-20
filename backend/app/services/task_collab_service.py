from datetime import UTC, datetime
from math import ceil
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session, selectinload

from app.models.notification import NotificationType
from app.models.task import Task, TaskStatus
from app.models.task_checklist_item import TaskChecklistItem
from app.models.task_comment import TaskComment
from app.models.task_dependency import TaskDependency
from app.models.user import User
from app.models.workspace import WorkspaceMember, WorkspaceRole
from app.schemas.task import (
    TaskChecklistItemCreateRequest,
    TaskChecklistItemResponse,
    TaskChecklistItemUpdateRequest,
    TaskCommentCreateRequest,
    TaskCommentListResponse,
    TaskCommentResponse,
    TaskCommentUpdateRequest,
    TaskDependencyCreateRequest,
    TaskDependencyListResponse,
    TaskUserSummary,
)
from app.services.audit_service import record_audit
from app.services.authorization import ensure_membership
from app.services.notification_service import notify_users
from app.services.task_service import (
    _load_task_for_user_or_404,
    ensure_utc,
    get_dependency_lists,
    user_summary,
)

MAX_DEPENDENCIES_PER_TASK = 50


def _task_people_ids(task: Task) -> list[UUID]:
    ids: list[UUID] = []
    if task.assignee_id is not None:
        ids.append(task.assignee_id)
    ids.append(task.created_by_id)
    return ids


def _permissions(
    task: Task, current_user: User, membership: WorkspaceMember
) -> tuple[bool, bool]:
    """Return (can_edit_details, can_change_status) matching task update rules."""
    role = membership.role
    if role == WorkspaceRole.VIEWER:
        return False, False
    is_owner_or_admin = role in (WorkspaceRole.OWNER, WorkspaceRole.ADMIN)
    is_creator = task.created_by_id == current_user.id
    is_assignee = task.assignee_id == current_user.id
    can_edit_details = is_owner_or_admin or (
        role == WorkspaceRole.MEMBER and is_creator
    )
    can_change_status = is_owner_or_admin or (
        role == WorkspaceRole.MEMBER and (is_creator or is_assignee)
    )
    return can_edit_details, can_change_status


def _load_task_and_membership(
    db: Session,
    task_id: UUID,
    current_user: User,
    *,
    for_update: bool = False,
) -> tuple[Task, WorkspaceMember]:
    task = _load_task_for_user_or_404(
        db, task_id, current_user, for_update=for_update
    )
    membership = ensure_membership(db, task.workspace_id, current_user.id)
    return task, membership


def _ensure_task_writable(
    task: Task, membership: WorkspaceMember
) -> None:
    if membership.role == WorkspaceRole.VIEWER:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Viewers cannot modify tasks.",
        )
    if task.archived_at is not None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Archived tasks cannot be modified.",
        )


def _ensure_task_readable(task: Task, membership: WorkspaceMember) -> None:
    if task.archived_at is not None and membership.role != WorkspaceRole.OWNER:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Task not found.",
        )


# ---------------------------------------------------------------------------
# Checklists
# ---------------------------------------------------------------------------


def _serialize_checklist_item(item: TaskChecklistItem) -> TaskChecklistItemResponse:
    now = datetime.now(UTC)
    return TaskChecklistItemResponse(
        id=item.id,
        task_id=item.task_id,
        title=item.title,
        is_done=item.is_done,
        position=item.position,
        created_by_id=item.created_by_id,
        created_at=ensure_utc(item.created_at) or now,
        updated_at=ensure_utc(item.updated_at) or now,
    )


def _find_checklist_item(
    db: Session, task: Task, item_id: UUID
) -> TaskChecklistItem:
    item = db.scalar(
        select(TaskChecklistItem).where(
            TaskChecklistItem.id == item_id,
            TaskChecklistItem.task_id == task.id,
        )
    )
    if item is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Checklist item not found.",
        )
    return item


def list_checklist(
    db: Session, task_id: UUID, current_user: User
) -> list[TaskChecklistItemResponse]:
    task, membership = _load_task_and_membership(db, task_id, current_user)
    _ensure_task_readable(task, membership)
    items = sorted(task.checklist_items, key=lambda item: (item.position, item.created_at))
    return [_serialize_checklist_item(item) for item in items]


def add_checklist_item(
    db: Session,
    task_id: UUID,
    current_user: User,
    payload: TaskChecklistItemCreateRequest,
) -> TaskChecklistItemResponse:
    task, membership = _load_task_and_membership(
        db, task_id, current_user, for_update=True
    )
    _ensure_task_writable(task, membership)
    can_edit_details, _ = _permissions(task, current_user, membership)
    if not can_edit_details:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to edit this task's checklist.",
        )
    max_position = (
        db.scalar(
            select(func.max(TaskChecklistItem.position)).where(
                TaskChecklistItem.task_id == task.id
            )
        )
        or 0
    )
    item = TaskChecklistItem(
        task_id=task.id,
        title=payload.title,
        is_done=False,
        position=int(max_position) + 1,
        created_by_id=current_user.id,
    )
    db.add(item)
    db.flush()
    record_audit(
        db,
        workspace_id=task.workspace_id,
        actor_id=current_user.id,
        action="task.checklist_item_added",
        entity_type="task",
        entity_id=str(task.id),
        summary=f'Added checklist item "{item.title}" to task "{task.title}"',
        details=f"Checklist item: {item.title}",
    )
    notify_users(
        db,
        workspace_id=task.workspace_id,
        user_ids=_task_people_ids(task),
        notification_type=NotificationType.TASK_CHECKLIST_UPDATED,
        title=f"Checklist updated: {task.title}",
        message=(
            f'{current_user.full_name} added checklist item "{item.title}" '
            f'to "{task.title}".'
        ),
        related_entity_type="task",
        related_entity_id=str(task.id),
        exclude_user_ids=[current_user.id],
        dedupe_key_prefix=f"task-checklist-added:{task.id}:{item.id}",
    )
    db.commit()
    db.refresh(item)
    return _serialize_checklist_item(item)


def update_checklist_item(
    db: Session,
    task_id: UUID,
    item_id: UUID,
    current_user: User,
    payload: TaskChecklistItemUpdateRequest,
) -> TaskChecklistItemResponse:
    task, membership = _load_task_and_membership(
        db, task_id, current_user, for_update=True
    )
    _ensure_task_writable(task, membership)
    can_edit_details, can_change_status = _permissions(task, current_user, membership)
    fields = payload.model_fields_set
    if "title" in fields and not can_edit_details:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to edit this task's checklist.",
        )
    if "is_done" in fields and not can_change_status:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to update checklist progress.",
        )
    item = _find_checklist_item(db, task, item_id)
    previous_title = item.title
    previous_done = item.is_done
    if "title" in fields:
        if payload.title is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Checklist item title cannot be null.",
            )
        item.title = payload.title
    if "is_done" in fields:
        if payload.is_done is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Checklist item status cannot be null.",
            )
        item.is_done = payload.is_done
    if item.title != previous_title:
        record_audit(
            db,
            workspace_id=task.workspace_id,
            actor_id=current_user.id,
            action="task.checklist_item_updated",
            entity_type="task",
            entity_id=str(task.id),
            summary=(
                f'Renamed checklist item on task "{task.title}" from '
                f'"{previous_title}" to "{item.title}"'
            ),
            details=f"Checklist item: {previous_title} -> {item.title}",
        )
    if item.is_done != previous_done:
        state = "completed" if item.is_done else "reopened"
        record_audit(
            db,
            workspace_id=task.workspace_id,
            actor_id=current_user.id,
            action="task.checklist_item_toggled",
            entity_type="task",
            entity_id=str(task.id),
            summary=(
                f'Marked checklist item "{item.title}" {state} on task '
                f'"{task.title}"'
            ),
            details=f"Checklist item {state}: {item.title}",
        )
        notify_users(
            db,
            workspace_id=task.workspace_id,
            user_ids=_task_people_ids(task),
            notification_type=NotificationType.TASK_CHECKLIST_UPDATED,
            title=f"Checklist updated: {task.title}",
            message=(
                f'{current_user.full_name} marked checklist item '
                f'"{item.title}" {state} on "{task.title}".'
            ),
            related_entity_type="task",
            related_entity_id=str(task.id),
            exclude_user_ids=[current_user.id],
            dedupe_key_prefix=(
                f"task-checklist-toggle:{task.id}:{item.id}:{int(item.is_done)}:"
                f"{ensure_utc(item.updated_at).isoformat() if item.updated_at else 'now'}"
            ),
        )
    db.add(item)
    db.commit()
    db.refresh(item)
    return _serialize_checklist_item(item)


def delete_checklist_item(
    db: Session, task_id: UUID, item_id: UUID, current_user: User
) -> None:
    task, membership = _load_task_and_membership(
        db, task_id, current_user, for_update=True
    )
    _ensure_task_writable(task, membership)
    can_edit_details, _ = _permissions(task, current_user, membership)
    if not can_edit_details:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to edit this task's checklist.",
        )
    item = _find_checklist_item(db, task, item_id)
    title = item.title
    db.delete(item)
    record_audit(
        db,
        workspace_id=task.workspace_id,
        actor_id=current_user.id,
        action="task.checklist_item_removed",
        entity_type="task",
        entity_id=str(task.id),
        summary=f'Removed checklist item "{title}" from task "{task.title}"',
        details=f"Checklist item removed: {title}",
    )
    db.commit()


# ---------------------------------------------------------------------------
# Dependencies
# ---------------------------------------------------------------------------


def list_dependencies(
    db: Session, task_id: UUID, current_user: User
) -> TaskDependencyListResponse:
    task, membership = _load_task_and_membership(db, task_id, current_user)
    _ensure_task_readable(task, membership)
    blocked_by, blocks = get_dependency_lists(db, task)
    return TaskDependencyListResponse(blocked_by=blocked_by, blocks=blocks)


def _has_dependency_path(
    db: Session, workspace_id: UUID, start_id: UUID, target_id: UUID
) -> bool:
    """Return True when target is reachable from start via depends_on edges."""
    if start_id == target_id:
        return True
    visited: set[UUID] = {start_id}
    frontier: list[UUID] = [start_id]
    while frontier and len(visited) < 1000:
        next_frontier: list[UUID] = []
        rows = db.scalars(
            select(TaskDependency.depends_on_task_id).where(
                TaskDependency.task_id.in_(frontier)
            )
        ).all()
        for next_id in rows:
            if next_id == target_id:
                return True
            if next_id not in visited:
                visited.add(next_id)
                next_frontier.append(next_id)
        frontier = next_frontier
    return False


def add_dependency(
    db: Session,
    task_id: UUID,
    current_user: User,
    payload: TaskDependencyCreateRequest,
) -> TaskDependencyListResponse:
    task, membership = _load_task_and_membership(
        db, task_id, current_user, for_update=True
    )
    _ensure_task_writable(task, membership)
    can_edit_details, _ = _permissions(task, current_user, membership)
    if not can_edit_details:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to manage task dependencies.",
        )
    if payload.depends_on_task_id == task.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="A task cannot depend on itself.",
        )
    blocker = db.scalar(
        select(Task).where(
            Task.id == payload.depends_on_task_id,
            Task.workspace_id == task.workspace_id,
        )
    )
    if blocker is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Dependency must belong to the active workspace.",
        )
    if blocker.archived_at is not None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Tasks cannot depend on archived tasks.",
        )
    existing = db.scalar(
        select(TaskDependency.id).where(
            TaskDependency.task_id == task.id,
            TaskDependency.depends_on_task_id == blocker.id,
        )
    )
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Dependency already exists.",
        )
    total = (
        db.scalar(
            select(func.count(TaskDependency.id)).where(
                TaskDependency.task_id == task.id
            )
        )
        or 0
    )
    if total >= MAX_DEPENDENCIES_PER_TASK:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"A task can have at most {MAX_DEPENDENCIES_PER_TASK} dependencies."
            ),
        )
    if _has_dependency_path(db, task.workspace_id, blocker.id, task.id):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Circular dependency detected.",
        )
    db.add(
        TaskDependency(
            task_id=task.id,
            depends_on_task_id=blocker.id,
            created_by_id=current_user.id,
        )
    )
    record_audit(
        db,
        workspace_id=task.workspace_id,
        actor_id=current_user.id,
        action="task.dependency_added",
        entity_type="task",
        entity_id=str(task.id),
        summary=(
            f'Task "{task.title}" now depends on "{blocker.title}"'
        ),
        details=f"Blocked by: {blocker.title}",
    )
    db.commit()
    blocked_by, blocks = get_dependency_lists(
        db, _load_task_for_user_or_404(db, task.id, current_user)
    )
    return TaskDependencyListResponse(blocked_by=blocked_by, blocks=blocks)


def remove_dependency(
    db: Session,
    task_id: UUID,
    depends_on_task_id: UUID,
    current_user: User,
) -> None:
    task, membership = _load_task_and_membership(
        db, task_id, current_user, for_update=True
    )
    _ensure_task_writable(task, membership)
    can_edit_details, _ = _permissions(task, current_user, membership)
    if not can_edit_details:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to manage task dependencies.",
        )
    dependency = db.scalar(
        select(TaskDependency).where(
            TaskDependency.task_id == task.id,
            TaskDependency.depends_on_task_id == depends_on_task_id,
        )
    )
    if dependency is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Dependency not found.",
        )
    blocker = db.get(Task, depends_on_task_id)
    blocker_title = blocker.title if blocker is not None else "task"
    db.delete(dependency)
    record_audit(
        db,
        workspace_id=task.workspace_id,
        actor_id=current_user.id,
        action="task.dependency_removed",
        entity_type="task",
        entity_id=str(task.id),
        summary=(
            f'Task "{task.title}" no longer depends on "{blocker_title}"'
        ),
        details=f"Removed dependency: {blocker_title}",
    )
    db.commit()


# ---------------------------------------------------------------------------
# Comments
# ---------------------------------------------------------------------------


def _serialize_comment(comment: TaskComment) -> TaskCommentResponse:
    now = datetime.now(UTC)
    return TaskCommentResponse(
        id=comment.id,
        workspace_id=comment.workspace_id,
        task_id=comment.task_id,
        body=comment.body,
        author=user_summary(comment.author),
        created_at=ensure_utc(comment.created_at) or now,
        updated_at=ensure_utc(comment.updated_at) or now,
        edited_at=ensure_utc(comment.edited_at),
    )


def list_comments(
    db: Session,
    task_id: UUID,
    current_user: User,
    *,
    page: int = 1,
    page_size: int = 20,
) -> TaskCommentListResponse:
    task, membership = _load_task_and_membership(db, task_id, current_user)
    _ensure_task_readable(task, membership)
    conditions = [
        TaskComment.task_id == task.id,
        TaskComment.workspace_id == task.workspace_id,
    ]
    total = db.scalar(select(func.count(TaskComment.id)).where(*conditions)) or 0
    total_pages = max(1, ceil(total / page_size)) if total > 0 else 1
    rows = list(
        db.scalars(
            select(TaskComment)
            .options(selectinload(TaskComment.author))
            .where(*conditions)
            .order_by(TaskComment.created_at.asc(), TaskComment.id.asc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        ).all()
    )
    return TaskCommentListResponse(
        items=[_serialize_comment(row) for row in rows],
        total=total,
        page=page,
        page_size=page_size,
        total_pages=total_pages,
    )


def _load_comment_for_user(
    db: Session, task: Task, comment_id: UUID, current_user: User
) -> TaskComment:
    comment = db.scalar(
        select(TaskComment)
        .options(selectinload(TaskComment.author))
        .where(
            TaskComment.id == comment_id,
            TaskComment.task_id == task.id,
            TaskComment.workspace_id == task.workspace_id,
        )
    )
    if comment is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Comment not found.",
        )
    if comment.author_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only change your own comments.",
        )
    return comment


def add_comment(
    db: Session,
    task_id: UUID,
    current_user: User,
    payload: TaskCommentCreateRequest,
) -> TaskCommentResponse:
    task, membership = _load_task_and_membership(db, task_id, current_user)
    _ensure_task_writable(task, membership)
    comment = TaskComment(
        workspace_id=task.workspace_id,
        task_id=task.id,
        author_id=current_user.id,
        body=payload.body,
    )
    db.add(comment)
    db.flush()
    record_audit(
        db,
        workspace_id=task.workspace_id,
        actor_id=current_user.id,
        action="task.comment_created",
        entity_type="task",
        entity_id=str(task.id),
        summary=f'Commented on task "{task.title}"',
        details=f"Comment: {payload.body[:120]}",
    )
    notify_users(
        db,
        workspace_id=task.workspace_id,
        user_ids=_task_people_ids(task),
        notification_type=NotificationType.TASK_COMMENT_ADDED,
        title=f"New comment on: {task.title}",
        message=(
            f'{current_user.full_name} commented on "{task.title}": '
            f"{payload.body[:160]}"
        ),
        related_entity_type="task",
        related_entity_id=str(task.id),
        exclude_user_ids=[current_user.id],
        dedupe_key_prefix=f"task-comment:{comment.id}",
    )
    db.commit()
    loaded = db.scalar(
        select(TaskComment)
        .options(selectinload(TaskComment.author))
        .where(TaskComment.id == comment.id)
    )
    assert loaded is not None
    return _serialize_comment(loaded)


def update_comment(
    db: Session,
    task_id: UUID,
    comment_id: UUID,
    current_user: User,
    payload: TaskCommentUpdateRequest,
) -> TaskCommentResponse:
    task, membership = _load_task_and_membership(db, task_id, current_user)
    _ensure_task_writable(task, membership)
    comment = _load_comment_for_user(db, task, comment_id, current_user)
    if comment.body == payload.body:
        return _serialize_comment(comment)
    previous_body = comment.body
    comment.body = payload.body
    comment.edited_at = datetime.now(UTC)
    record_audit(
        db,
        workspace_id=task.workspace_id,
        actor_id=current_user.id,
        action="task.comment_updated",
        entity_type="task",
        entity_id=str(task.id),
        summary=f'Edited a comment on task "{task.title}"',
        details=f"Previous: {previous_body[:80]} -> {payload.body[:80]}",
    )
    db.add(comment)
    db.commit()
    db.refresh(comment)
    return _serialize_comment(comment)


def delete_comment(
    db: Session, task_id: UUID, comment_id: UUID, current_user: User
) -> None:
    task, membership = _load_task_and_membership(db, task_id, current_user)
    _ensure_task_writable(task, membership)
    comment = _load_comment_for_user(db, task, comment_id, current_user)
    db.delete(comment)
    record_audit(
        db,
        workspace_id=task.workspace_id,
        actor_id=current_user.id,
        action="task.comment_deleted",
        entity_type="task",
        entity_id=str(task.id),
        summary=f'Deleted a comment on task "{task.title}"',
        details="Comment removed",
    )
    db.commit()
