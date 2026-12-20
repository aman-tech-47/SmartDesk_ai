from datetime import UTC, datetime, timedelta
from math import ceil
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import case, func, or_, select
from sqlalchemy.orm import Session, selectinload

from app.core.permissions import Capability
from app.models.event import Event
from app.models.label import Label, TaskLabel
from app.models.notification import NotificationType
from app.models.project import Project
from app.models.task import Task, TaskPriority, TaskStatus
from app.models.task_checklist_item import TaskChecklistItem
from app.models.task_dependency import TaskDependency
from app.models.user import User
from app.models.workspace import Workspace, WorkspaceMember, WorkspaceRole
from app.schemas.task import (
    TaskChecklistItemResponse,
    TaskCreateRequest,
    TaskDependencySummary,
    TaskDueFilter,
    TaskEventSummary,
    TaskLabelSummary,
    TaskListResponse,
    TaskOrder,
    TaskProjectSummary,
    TaskResponse,
    TaskSort,
    TaskUpdateRequest,
    TaskUserSummary,
)
from app.services.audit_service import record_audit
from app.services.authorization import ensure_membership, ensure_workspace_capability
from app.services.email import EmailService
from app.services.email.formatting import format_datetime_label
from app.services.locking import acquire_sqlite_write_lock
from app.services.notification_service import (
    add_notification,
    authorized_email_recipient_ids,
    notify_users,
)


ALLOWED_TASK_STATUS_TRANSITIONS: dict[TaskStatus, set[TaskStatus]] = {
    TaskStatus.TODO: {TaskStatus.IN_PROGRESS},
    TaskStatus.IN_PROGRESS: {TaskStatus.BLOCKED, TaskStatus.COMPLETED},
    TaskStatus.BLOCKED: {TaskStatus.IN_PROGRESS},
    TaskStatus.COMPLETED: {TaskStatus.TODO},
}

INITIAL_TASK_STATUSES = frozenset({TaskStatus.TODO, TaskStatus.IN_PROGRESS})

PRIORITY_SORT_VALUES: dict[str, int] = {
    TaskPriority.LOW.value: 1,
    TaskPriority.MEDIUM.value: 2,
    TaskPriority.HIGH.value: 3,
    TaskPriority.CRITICAL.value: 4,
}

MAX_LABELS_PER_TASK = 10


def ensure_utc(dt: datetime | None) -> datetime | None:
    """Normalize datetimes returned from SQLite/Postgres to timezone-aware UTC."""
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def user_summary(user: User) -> TaskUserSummary:
    """Build a minimal TaskUserSummary from a User ORM record."""
    return TaskUserSummary(
        user_id=user.id,
        full_name=user.full_name,
        email=user.email,
    )


def _active_workspace_member_ids(
    db: Session, workspace_id: UUID, user_ids: set[UUID]
) -> set[UUID]:
    """Return the subset of user_ids that are active workspace members."""
    if not user_ids:
        return set()
    return set(
        db.scalars(
            select(WorkspaceMember.user_id)
            .join(User, User.id == WorkspaceMember.user_id)
            .where(
                WorkspaceMember.workspace_id == workspace_id,
                WorkspaceMember.user_id.in_(list(user_ids)),
                User.is_active.is_(True),
            )
        ).all()
    )


def _dependency_summary(task: Task) -> TaskDependencySummary:
    return TaskDependencySummary(
        id=task.id,
        workspace_id=task.workspace_id,
        title=task.title,
        status=task.status,
        is_archived=task.archived_at is not None,
    )


def dependency_summary_map(
    db: Session, tasks: list[Task]
) -> dict[UUID, tuple[list[TaskDependencySummary], list[TaskDependencySummary]]]:
    """Batch-load blocked-by and blocks lists for the given tasks."""
    if not tasks:
        return {}
    task_ids = [task.id for task in tasks]
    rows = list(
        db.scalars(
            select(TaskDependency).where(
                or_(
                    TaskDependency.task_id.in_(task_ids),
                    TaskDependency.depends_on_task_id.in_(task_ids),
                )
            )
        ).all()
    )
    related_ids = {row.task_id for row in rows} | {
        row.depends_on_task_id for row in rows
    }
    known: dict[UUID, Task] = {task.id: task for task in tasks}
    missing = [rid for rid in related_ids if rid not in known]
    if missing:
        for related in db.scalars(select(Task).where(Task.id.in_(missing))).all():
            known[related.id] = related

    result: dict[
        UUID, tuple[list[TaskDependencySummary], list[TaskDependencySummary]]
    ] = {tid: ([], []) for tid in task_ids}
    for row in rows:
        blocker = known.get(row.depends_on_task_id)
        dependent = known.get(row.task_id)
        if row.task_id in result and blocker is not None:
            owner = known.get(row.task_id)
            if owner is not None and blocker.workspace_id == owner.workspace_id:
                result[row.task_id][0].append(_dependency_summary(blocker))
        if row.depends_on_task_id in result and dependent is not None:
            owner = known.get(row.depends_on_task_id)
            if owner is not None and dependent.workspace_id == owner.workspace_id:
                result[row.depends_on_task_id][1].append(_dependency_summary(dependent))
    for blocked_by, blocks in result.values():
        blocked_by.sort(key=lambda item: item.title.lower())
        blocks.sort(key=lambda item: item.title.lower())
    return result


def get_dependency_lists(
    db: Session, task: Task
) -> tuple[list[TaskDependencySummary], list[TaskDependencySummary]]:
    """Return (blocked_by, blocks) for one task."""
    return dependency_summary_map(db, [task]).get(task.id, ([], []))


def open_blockers(db: Session, task: Task) -> list[Task]:
    """Return non-archived, incomplete tasks that block this task."""
    return list(
        db.scalars(
            select(Task)
            .join(TaskDependency, TaskDependency.depends_on_task_id == Task.id)
            .where(
                TaskDependency.task_id == task.id,
                Task.workspace_id == task.workspace_id,
                Task.archived_at.is_(None),
                Task.status != TaskStatus.COMPLETED,
            )
            .order_by(Task.title.asc())
        ).all()
    )


def serialize_task(
    task: Task,
    now_utc: datetime | None = None,
    *,
    db: Session | None = None,
    assignee_is_member: bool | None = None,
    dependency_lists: tuple[
        list[TaskDependencySummary], list[TaskDependencySummary]
    ]
    | None = None,
) -> TaskResponse:
    """Convert an ORM Task instance into a TaskResponse."""
    now = now_utc or datetime.now(UTC)
    due_utc = ensure_utc(task.due_date)
    is_overdue = (
        due_utc is not None
        and due_utc < now
        and task.status != TaskStatus.COMPLETED
    )

    if assignee_is_member is None and task.assignee is not None and db is not None:
        assignee_is_member = task.assignee.id in _active_workspace_member_ids(
            db, task.workspace_id, {task.assignee.id}
        )
    if dependency_lists is None and db is not None:
        dependency_lists = get_dependency_lists(db, task)
    blocked_by, blocks = dependency_lists or ([], [])

    labels = [
        TaskLabelSummary(
            id=link.label.id, name=link.label.name, color=link.label.color
        )
        for link in sorted(
            (link for link in task.label_links if link.label is not None),
            key=lambda link: link.label.name.lower(),
        )
    ]
    checklist_items = [
        TaskChecklistItemResponse(
            id=item.id,
            task_id=item.task_id,
            title=item.title,
            is_done=item.is_done,
            position=item.position,
            created_by_id=item.created_by_id,
            created_at=ensure_utc(item.created_at) or now,
            updated_at=ensure_utc(item.updated_at) or now,
        )
        for item in task.checklist_items
    ]

    return TaskResponse(
        id=task.id,
        workspace_id=task.workspace_id,
        title=task.title,
        description=task.description,
        status=task.status,
        priority=task.priority,
        due_date=due_utc,
        assignee=user_summary(task.assignee) if task.assignee is not None else None,
        assignee_is_workspace_member=(
            assignee_is_member if task.assignee is not None else None
        ),
        project=(
            TaskProjectSummary(id=task.project.id, name=task.project.name)
            if task.project is not None
            else None
        ),
        event=(
            TaskEventSummary(id=task.event.id, title=task.event.title)
            if task.event is not None
            else None
        ),
        created_by=user_summary(task.created_by),
        labels=labels,
        checklist_items=checklist_items,
        checklist_total=len(checklist_items),
        checklist_done=sum(1 for item in checklist_items if item.is_done),
        blocked_by=blocked_by,
        blocks=blocks,
        comment_count=len(task.comments),
        is_overdue=is_overdue,
        is_archived=task.archived_at is not None,
        archived_at=ensure_utc(task.archived_at),
        created_at=ensure_utc(task.created_at) or now,
        updated_at=ensure_utc(task.updated_at) or now,
    )


def validate_workspace_user_ids(
    db: Session, workspace_id: UUID, user_ids: list[UUID], *, label: str = "Member"
) -> list[UUID]:
    """Deduplicate and verify every user ID is an active workspace member."""
    unique_ids = list(dict.fromkeys(user_ids))
    if not unique_ids:
        return []
    found_ids = set(
        db.scalars(
            select(WorkspaceMember.user_id)
            .join(User, User.id == WorkspaceMember.user_id)
            .where(
                WorkspaceMember.workspace_id == workspace_id,
                WorkspaceMember.user_id.in_(unique_ids),
                User.is_active.is_(True),
            )
        ).all()
    )
    if len(found_ids) != len(unique_ids):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"{label} must be an active member of the active workspace.",
        )
    return unique_ids


def validate_assignee(db: Session, workspace_id: UUID, user_id: UUID) -> None:
    """Ensure a task assignee is an active non-viewer workspace member."""
    row = db.execute(
        select(WorkspaceMember.role)
        .join(User, User.id == WorkspaceMember.user_id)
        .where(
            WorkspaceMember.workspace_id == workspace_id,
            WorkspaceMember.user_id == user_id,
            User.is_active.is_(True),
        )
    ).scalar_one_or_none()
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Assignee must be an active member of the active workspace.",
        )
    if row == WorkspaceRole.VIEWER:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Viewers cannot be assigned tasks.",
        )


def validate_labels(
    db: Session, workspace_id: UUID, label_ids: list[UUID]
) -> list[Label]:
    """Validate workspace labels for attachment to a task."""
    unique_ids = list(dict.fromkeys(label_ids))
    if len(unique_ids) > MAX_LABELS_PER_TASK:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"A task can have at most {MAX_LABELS_PER_TASK} labels.",
        )
    if not unique_ids:
        return []
    labels = list(
        db.scalars(
            select(Label).where(
                Label.workspace_id == workspace_id, Label.id.in_(unique_ids)
            )
        ).all()
    )
    if len(labels) != len(unique_ids):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Labels must belong to the active workspace.",
        )
    by_id = {label.id: label for label in labels}
    return [by_id[label_id] for label_id in unique_ids]


def validate_project_and_event(
    db: Session,
    workspace_id: UUID,
    project_id: UUID | None,
    event_id: UUID | None,
) -> None:
    """Ensure optional project_id and event_id belong to the same workspace."""
    if project_id is not None:
        project = db.get(Project, project_id)
        if project is None or project.workspace_id != workspace_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Linked project must belong to the active workspace.",
            )
        if project.archived_at is not None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Tasks cannot be linked to an archived project.",
            )
    if event_id is not None:
        event = db.get(Event, event_id)
        if event is None or event.workspace_id != workspace_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Linked event must belong to the active workspace.",
            )
        if event.archived_at is not None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Tasks cannot be linked to an archived event.",
            )


def task_load_options():
    """Standard eager-loading options for Task serialization."""
    return (
        selectinload(Task.assignee),
        selectinload(Task.created_by),
        selectinload(Task.project),
        selectinload(Task.event),
        selectinload(Task.label_links).selectinload(TaskLabel.label),
        selectinload(Task.checklist_items),
        selectinload(Task.comments),
    )


def _load_task_for_user_or_404(
    db: Session,
    task_id: UUID,
    current_user: User,
    *,
    for_update: bool = False,
) -> Task:
    """Load a task only when the user belongs to its workspace (else 404)."""
    statement = (
        select(Task)
        .join(
            WorkspaceMember,
            WorkspaceMember.workspace_id == Task.workspace_id,
        )
        .options(*task_load_options())
        .where(
            Task.id == task_id,
            WorkspaceMember.user_id == current_user.id,
        )
    )
    if for_update:
        acquire_sqlite_write_lock(db, Task, task_id)
        statement = statement.with_for_update(of=Task).execution_options(
            populate_existing=True
        )
    task = db.scalar(statement)
    if task is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Task not found.",
        )
    return task


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _sort_clauses(
    sort: TaskSort, order: TaskOrder | None
) -> list:
    default_orders: dict[str, TaskOrder] = {
        "due_date": "asc",
        "priority": "desc",
        "title": "asc",
        "created_at": "desc",
        "updated_at": "desc",
    }
    direction = order or default_orders[sort]
    priority_expr = case(
        PRIORITY_SORT_VALUES,
        value=func.lower(Task.priority),
        else_=0,
    )
    if sort == "due_date":
        due_clause = Task.due_date.asc() if direction == "asc" else Task.due_date.desc()
        return [
            Task.due_date.is_(None),
            due_clause,
            Task.created_at.desc(),
            Task.id.asc(),
        ]
    if sort == "priority":
        priority_clause = (
            priority_expr.desc() if direction == "desc" else priority_expr.asc()
        )
        return [
            priority_clause,
            Task.due_date.is_(None),
            Task.due_date.asc(),
            Task.created_at.desc(),
            Task.id.asc(),
        ]
    if sort == "title":
        title_clause = (
            func.lower(Task.title).asc()
            if direction == "asc"
            else func.lower(Task.title).desc()
        )
        return [title_clause, Task.id.asc()]
    if sort == "created_at":
        clause = (
            Task.created_at.asc()
            if direction == "asc"
            else Task.created_at.desc()
        )
        return [clause, Task.id.asc()]
    clause = (
        Task.updated_at.asc()
        if direction == "asc"
        else Task.updated_at.desc()
    )
    return [clause, Task.id.asc()]


def list_tasks(
    db: Session,
    workspace_id: UUID,
    current_user: User,
    *,
    search: str | None = None,
    status_filter: TaskStatus | None = None,
    priority_filter: TaskPriority | None = None,
    assignee_id: UUID | None = None,
    assigned_to_me: bool = False,
    unassigned: bool = False,
    created_by_id: UUID | None = None,
    created_by_me: bool = False,
    label_id: UUID | None = None,
    project_id: UUID | None = None,
    event_id: UUID | None = None,
    due_filter: TaskDueFilter | None = None,
    timezone_offset_minutes: int | None = None,
    sort: TaskSort = "due_date",
    order: TaskOrder | None = None,
    page: int = 1,
    page_size: int = 20,
) -> TaskListResponse:
    """List paginated tasks within a workspace matching optional filters."""
    now_utc = datetime.now(UTC)
    conditions = [Task.workspace_id == workspace_id, Task.archived_at.is_(None)]

    if search and search.strip():
        pattern = f"%{_escape_like(search.strip())}%"
        conditions.append(
            or_(
                Task.title.ilike(pattern, escape="\\"),
                Task.description.ilike(pattern, escape="\\"),
            )
        )

    if status_filter is not None:
        conditions.append(Task.status == status_filter)

    if priority_filter is not None:
        conditions.append(Task.priority == priority_filter)

    if unassigned:
        conditions.append(Task.assignee_id.is_(None))
    elif assigned_to_me:
        conditions.append(Task.assignee_id == current_user.id)
    elif assignee_id is not None:
        conditions.append(Task.assignee_id == assignee_id)

    if created_by_me:
        conditions.append(Task.created_by_id == current_user.id)
    elif created_by_id is not None:
        conditions.append(Task.created_by_id == created_by_id)

    if label_id is not None:
        label = db.scalar(
            select(Label).where(
                Label.id == label_id, Label.workspace_id == workspace_id
            )
        )
        if label is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Label must belong to the active workspace.",
            )
        conditions.append(
            Task.id.in_(
                select(TaskLabel.task_id).where(TaskLabel.label_id == label_id)
            )
        )

    if project_id is not None:
        conditions.append(Task.project_id == project_id)

    if event_id is not None:
        conditions.append(Task.event_id == event_id)

    if due_filter == "overdue":
        conditions.extend(
            [
                Task.due_date.is_not(None),
                Task.due_date < now_utc,
                Task.status != TaskStatus.COMPLETED,
            ]
        )
    elif due_filter == "today":
        offset = timedelta(minutes=timezone_offset_minutes or 0)
        local_now = now_utc + offset
        day_start = local_now.replace(
            hour=0, minute=0, second=0, microsecond=0
        ) - offset
        day_end = day_start + timedelta(days=1)
        conditions.extend(
            [
                Task.due_date.is_not(None),
                Task.due_date >= day_start,
                Task.due_date < day_end,
                Task.status != TaskStatus.COMPLETED,
            ]
        )
    elif due_filter == "upcoming":
        conditions.extend(
            [
                Task.due_date.is_not(None),
                Task.due_date >= now_utc,
                Task.status != TaskStatus.COMPLETED,
            ]
        )
    elif due_filter == "no_due_date":
        conditions.append(Task.due_date.is_(None))

    total = db.scalar(select(func.count(Task.id)).where(*conditions)) or 0
    total_pages = max(1, ceil(total / page_size)) if total > 0 else 1

    rows = list(
        db.scalars(
            select(Task)
            .options(*task_load_options())
            .where(*conditions)
            .order_by(*_sort_clauses(sort, order))
            .offset((page - 1) * page_size)
            .limit(page_size)
        ).all()
    )
    assignee_ids = {task.assignee_id for task in rows if task.assignee_id}
    member_ids = _active_workspace_member_ids(db, workspace_id, assignee_ids)
    deps_map = dependency_summary_map(db, rows)

    return TaskListResponse(
        items=[
            serialize_task(
                task,
                now_utc,
                assignee_is_member=(
                    task.assignee_id in member_ids
                    if task.assignee_id is not None
                    else None
                ),
                dependency_lists=deps_map.get(task.id, ([], [])),
            )
            for task in rows
        ],
        total=total,
        page=page,
        page_size=page_size,
        total_pages=total_pages,
    )


def _task_people_ids(task: Task) -> list[UUID]:
    ids: list[UUID] = []
    if task.assignee_id is not None:
        ids.append(task.assignee_id)
    ids.append(task.created_by_id)
    return ids


def create_task(
    db: Session, current_user: User, payload: TaskCreateRequest
) -> TaskResponse:
    """Create a new task after validating workspace, assignee, project, and event."""
    ensure_workspace_capability(
        db, payload.workspace_id, current_user.id, Capability.TASK_CREATE
    )
    if payload.status == TaskStatus.COMPLETED:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=(
                "New tasks cannot be created as completed. Move the task to "
                "In Progress and complete it through a status transition."
            ),
        )
    if payload.status not in INITIAL_TASK_STATUSES | {TaskStatus.BLOCKED}:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Invalid initial task status.",
        )
    if payload.assignee_id is not None:
        validate_assignee(db, payload.workspace_id, payload.assignee_id)
    validate_project_and_event(
        db, payload.workspace_id, payload.project_id, payload.event_id
    )
    labels = validate_labels(db, payload.workspace_id, payload.label_ids)

    task = Task(
        workspace_id=payload.workspace_id,
        project_id=payload.project_id,
        event_id=payload.event_id,
        title=payload.title,
        description=payload.description,
        status=payload.status,
        priority=payload.priority,
        due_date=payload.due_date,
        assignee_id=payload.assignee_id,
        created_by_id=current_user.id,
    )
    db.add(task)
    db.flush()
    for label in labels:
        db.add(
            TaskLabel(
                task_id=task.id,
                label_id=label.id,
                created_by_id=current_user.id,
            )
        )
    record_audit(
        db,
        workspace_id=payload.workspace_id,
        actor_id=current_user.id,
        action="task.created",
        entity_type="task",
        entity_id=str(task.id),
        summary=f'Created task "{task.title}"',
    )
    if labels:
        label_names = ", ".join(sorted(label.name for label in labels))
        record_audit(
            db,
            workspace_id=payload.workspace_id,
            actor_id=current_user.id,
            action="task.labels_changed",
            entity_type="task",
            entity_id=str(task.id),
            summary=f'Added labels to task "{task.title}"',
            details=f"Added: {label_names}",
        )
    if payload.assignee_id is not None:
        assignee = db.get(User, payload.assignee_id)
        assignee_name = assignee.full_name if assignee is not None else "a member"
        record_audit(
            db,
            workspace_id=payload.workspace_id,
            actor_id=current_user.id,
            action="task.assigned",
            entity_type="task",
            entity_id=str(task.id),
            summary=f'Assigned task "{task.title}" to {assignee_name}',
            details=f"Assignee: {assignee_name}",
        )

    if payload.assignee_id is not None and payload.assignee_id != current_user.id:
        notify_users(
            db,
            workspace_id=payload.workspace_id,
            user_ids=[payload.assignee_id],
            notification_type=NotificationType.TASK_ASSIGNED,
            title=f"Task assigned: {payload.title}",
            message=f'{current_user.full_name} assigned you to "{payload.title}".',
            related_entity_type="task",
            related_entity_id=str(task.id),
            exclude_user_ids=[current_user.id],
            dedupe_key_prefix=f"task-assigned:{task.id}:created",
        )

    db.commit()

    loaded = _load_task_for_user_or_404(db, task.id, current_user)
    allowed_recipients = (
        authorized_email_recipient_ids(
            db,
            loaded.workspace_id,
            [loaded.assignee.id],
            task_notification=True,
        )
        if loaded.assignee is not None and loaded.assignee.id != current_user.id
        else []
    )
    if loaded.assignee is not None and allowed_recipients:
        workspace = db.get(Workspace, loaded.workspace_id)
        email_service = EmailService()
        rendered = email_service.build_task_assigned_email(
            recipient_name=loaded.assignee.full_name,
            task_id=str(loaded.id),
            task_title=loaded.title,
            task_description=loaded.description,
            assigned_by_name=current_user.full_name,
            due_date_label=format_datetime_label(loaded.due_date),
            workspace_name=workspace.name if workspace else "Workspace",
        )
        email_service.enqueue_email(
            db,
            recipient=loaded.assignee.email,
            rendered=rendered,
            category="task",
            user_id=loaded.assignee.id,
            idempotency_key=f"task-assigned:{loaded.id}:{loaded.assignee.id}",
        )

    return serialize_task(loaded, db=db)


def get_task(db: Session, task_id: UUID, current_user: User) -> TaskResponse:
    """Fetch a single task after verifying workspace membership."""
    task = _load_task_for_user_or_404(db, task_id, current_user)
    membership = ensure_membership(db, task.workspace_id, current_user.id)
    if task.archived_at is not None and membership.role != WorkspaceRole.OWNER:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Task not found.",
        )
    return serialize_task(task, db=db)


def update_task(
    db: Session, task_id: UUID, current_user: User, payload: TaskUpdateRequest
) -> TaskResponse:
    """Partially update a task after verifying workspace and relationship rules."""
    task = _load_task_for_user_or_404(
        db, task_id, current_user, for_update=True
    )
    membership = ensure_membership(db, task.workspace_id, current_user.id)
    role = membership.role
    if role == WorkspaceRole.VIEWER:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Viewers cannot modify tasks.",
        )
    if task.archived_at is not None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Archived tasks cannot be modified.",
        )

    fields = payload.model_fields_set
    previous_status = task.status
    previous_assignee_id = task.assignee_id
    previous_title = task.title
    previous_description = task.description
    previous_priority = task.priority
    previous_due_date = ensure_utc(task.due_date)
    previous_project_id = task.project_id
    previous_event_id = task.event_id
    previous_updated = ensure_utc(task.updated_at)
    state_key = previous_updated.isoformat() if previous_updated else "unknown"

    is_owner_or_admin = role in (WorkspaceRole.OWNER, WorkspaceRole.ADMIN)
    is_creator = task.created_by_id == current_user.id
    is_assignee = task.assignee_id == current_user.id
    can_edit_details = is_owner_or_admin or (
        role == WorkspaceRole.MEMBER and is_creator
    )
    can_change_status = is_owner_or_admin or (
        role == WorkspaceRole.MEMBER and (is_creator or is_assignee)
    )
    can_reassign = is_owner_or_admin or (
        role == WorkspaceRole.MEMBER and is_creator
    )

    detail_fields = {
        "title",
        "description",
        "priority",
        "due_date",
        "project_id",
        "event_id",
        "label_ids",
    }
    if "status" in fields and not can_change_status:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to change this task's status.",
        )
    if "assignee_id" in fields and not can_reassign:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to reassign this task.",
        )
    if (fields & detail_fields) and not can_edit_details:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to edit this task's details.",
        )

    if "title" in fields:
        if payload.title is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Task title cannot be empty.",
            )
        task.title = payload.title

    if "description" in fields:
        task.description = payload.description

    if "status" in fields:
        if payload.status is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Task status cannot be null.",
            )
        if payload.status != previous_status:
            allowed = ALLOWED_TASK_STATUS_TRANSITIONS.get(previous_status, set())
            if payload.status not in allowed:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail=(
                        f"Invalid task status transition from {previous_status.value} "
                        f"to {payload.status.value}."
                    ),
                )
            if payload.status == TaskStatus.COMPLETED:
                blockers = open_blockers(db, task)
                if blockers:
                    titles = ", ".join(f'"{item.title}"' for item in blockers)
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail=(
                            "Task cannot be completed while blocking tasks are "
                            f"incomplete: {titles}."
                        ),
                    )
            task.status = payload.status

    if "priority" in fields:
        if payload.priority is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Task priority cannot be null.",
            )
        task.priority = payload.priority

    if "due_date" in fields:
        task.due_date = payload.due_date

    if "assignee_id" in fields:
        if (
            payload.assignee_id is not None
            and payload.assignee_id != previous_assignee_id
        ):
            validate_assignee(db, task.workspace_id, payload.assignee_id)
        task.assignee_id = payload.assignee_id

    if "project_id" in fields:
        if payload.project_id != previous_project_id:
            validate_project_and_event(db, task.workspace_id, payload.project_id, None)
        task.project_id = payload.project_id

    if "event_id" in fields:
        if payload.event_id != previous_event_id:
            validate_project_and_event(db, task.workspace_id, None, payload.event_id)
        task.event_id = payload.event_id

    added_labels: list[str] = []
    removed_labels: list[str] = []
    if "label_ids" in fields:
        if payload.label_ids is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Task labels cannot be null.",
            )
        desired = validate_labels(db, task.workspace_id, payload.label_ids)
        current_links = {link.label_id: link for link in task.label_links}
        desired_ids = {label.id for label in desired}
        for label in desired:
            if label.id not in current_links:
                db.add(
                    TaskLabel(
                        task_id=task.id,
                        label_id=label.id,
                        created_by_id=current_user.id,
                    )
                )
                added_labels.append(label.name)
        for label_id, link in current_links.items():
            if label_id not in desired_ids:
                if link.label is not None:
                    removed_labels.append(link.label.name)
                task.label_links.remove(link)
        added_labels.sort()
        removed_labels.sort()

    if (
        "assignee_id" in fields
        and task.assignee_id is not None
        and task.assignee_id != previous_assignee_id
        and task.assignee_id != current_user.id
    ):
        is_reassignment = previous_assignee_id is not None
        notify_users(
            db,
            workspace_id=task.workspace_id,
            user_ids=[task.assignee_id],
            notification_type=NotificationType.TASK_ASSIGNED,
            title=(
                f"Task reassigned: {task.title}"
                if is_reassignment
                else f"Task assigned: {task.title}"
            ),
            message=(
                f'{current_user.full_name} reassigned you to "{task.title}".'
                if is_reassignment
                else f'{current_user.full_name} assigned you to "{task.title}".'
            ),
            related_entity_type="task",
            related_entity_id=str(task.id),
            exclude_user_ids=[current_user.id],
            dedupe_key_prefix=f"task-assigned:{task.id}:{state_key}",
        )

    status_changed = task.status != previous_status
    became_completed = (
        previous_status != TaskStatus.COMPLETED
        and task.status == TaskStatus.COMPLETED
    )
    became_reopened = (
        previous_status == TaskStatus.COMPLETED
        and task.status == TaskStatus.TODO
    )

    if became_completed:
        notify_users(
            db,
            workspace_id=task.workspace_id,
            user_ids=[task.created_by_id, task.assignee_id or task.created_by_id],
            notification_type=NotificationType.TASK_COMPLETED,
            title=f"Task completed: {task.title}",
            message=f'{current_user.full_name} completed "{task.title}".',
            related_entity_type="task",
            related_entity_id=str(task.id),
            exclude_user_ids=[current_user.id],
            dedupe_key_prefix=f"task-completed:{task.id}:{state_key}",
        )
    elif became_reopened:
        notify_users(
            db,
            workspace_id=task.workspace_id,
            user_ids=[task.created_by_id, task.assignee_id or task.created_by_id],
            notification_type=NotificationType.TASK_REOPENED,
            title=f"Task reopened: {task.title}",
            message=f'{current_user.full_name} reopened "{task.title}".',
            related_entity_type="task",
            related_entity_id=str(task.id),
            exclude_user_ids=[current_user.id],
            dedupe_key_prefix=f"task-reopened:{task.id}:{state_key}",
        )

    if task.priority != previous_priority:
        notify_users(
            db,
            workspace_id=task.workspace_id,
            user_ids=[task.created_by_id, task.assignee_id or task.created_by_id],
            notification_type=NotificationType.TASK_PRIORITY_CHANGED,
            title=f"Priority changed: {task.title}",
            message=(
                f"{current_user.full_name} changed priority of "
                f'"{task.title}" from {previous_priority.value} to '
                f"{task.priority.value}."
            ),
            related_entity_type="task",
            related_entity_id=str(task.id),
            exclude_user_ids=[current_user.id],
            dedupe_key_prefix=f"task-priority:{task.id}:{state_key}",
        )

    if ensure_utc(task.due_date) != previous_due_date:
        notify_users(
            db,
            workspace_id=task.workspace_id,
            user_ids=[task.created_by_id, task.assignee_id or task.created_by_id],
            notification_type=NotificationType.TASK_DUE_DATE_CHANGED,
            title=f"Due date changed: {task.title}",
            message=(
                f"{current_user.full_name} changed the due date of "
                f'"{task.title}".'
            ),
            related_entity_type="task",
            related_entity_id=str(task.id),
            exclude_user_ids=[current_user.id],
            dedupe_key_prefix=f"task-due-date:{task.id}:{state_key}",
        )

    if became_completed:
        _notify_dependents_on_completion(
            db,
            task=task,
            actor=current_user,
            state_key=state_key,
        )

    changed_details: list[str] = []
    if task.title != previous_title:
        changed_details.append("title")
    if task.description != previous_description:
        changed_details.append("description")
    if task.project_id != previous_project_id:
        changed_details.append("project")
    if task.event_id != previous_event_id:
        changed_details.append("event")
    if changed_details:
        record_audit(
            db,
            workspace_id=task.workspace_id,
            actor_id=current_user.id,
            action="task.updated",
            entity_type="task",
            entity_id=str(task.id),
            summary=f'Updated task "{task.title}"',
            details=", ".join(changed_details),
        )
    if task.priority != previous_priority:
        record_audit(
            db,
            workspace_id=task.workspace_id,
            actor_id=current_user.id,
            action="task.priority_changed",
            entity_type="task",
            entity_id=str(task.id),
            summary=(
                f'Changed task "{task.title}" priority from '
                f"{previous_priority.value} to {task.priority.value}"
            ),
            details=f"Priority: {previous_priority.value} -> {task.priority.value}",
        )
    if ensure_utc(task.due_date) != previous_due_date:
        old_due = previous_due_date.isoformat() if previous_due_date else "None"
        new_due_obj = ensure_utc(task.due_date)
        new_due = new_due_obj.isoformat() if new_due_obj else "None"
        record_audit(
            db,
            workspace_id=task.workspace_id,
            actor_id=current_user.id,
            action="task.due_date_changed",
            entity_type="task",
            entity_id=str(task.id),
            summary=f'Changed task "{task.title}" due date',
            details=f"Due date: {old_due} -> {new_due}",
        )
    if added_labels or removed_labels:
        parts: list[str] = []
        if added_labels:
            parts.append(f"Added: {', '.join(added_labels)}")
        if removed_labels:
            parts.append(f"Removed: {', '.join(removed_labels)}")
        record_audit(
            db,
            workspace_id=task.workspace_id,
            actor_id=current_user.id,
            action="task.labels_changed",
            entity_type="task",
            entity_id=str(task.id),
            summary=f'Changed labels for task "{task.title}"',
            details="; ".join(parts),
        )
    if status_changed:
        if task.status == TaskStatus.COMPLETED:
            status_action = "task.completed"
            status_summary = f'Completed task "{task.title}"'
        elif previous_status == TaskStatus.COMPLETED:
            status_action = "task.reopened"
            status_summary = f'Reopened task "{task.title}"'
        else:
            status_action = "task.status_changed"
            status_summary = (
                f'Changed task "{task.title}" status from '
                f"{previous_status.value} to {task.status.value}"
            )
        record_audit(
            db,
            workspace_id=task.workspace_id,
            actor_id=current_user.id,
            action=status_action,
            entity_type="task",
            entity_id=str(task.id),
            summary=status_summary,
            details=(
                f"Status: {previous_status.value} -> {task.status.value}"
            ),
        )
    if "assignee_id" in fields and task.assignee_id != previous_assignee_id:
        if task.assignee_id is not None:
            current_assignee = db.get(User, task.assignee_id)
            assignee_name = (
                current_assignee.full_name
                if current_assignee is not None
                else "a member"
            )
        else:
            assignee_name = "Unassigned"
        if previous_assignee_id is not None:
            previous_assignee = db.get(User, previous_assignee_id)
            previous_assignee_name = (
                previous_assignee.full_name
                if previous_assignee is not None
                else "another member"
            )
        else:
            previous_assignee_name = "Unassigned"
        if task.assignee_id is None:
            assignment_summary = f'Unassigned task "{task.title}"'
        elif previous_assignee_id is None:
            assignment_summary = (
                f'Assigned task "{task.title}" to {assignee_name}'
            )
        else:
            assignment_summary = (
                f'Reassigned task "{task.title}" to {assignee_name}'
            )
        record_audit(
            db,
            workspace_id=task.workspace_id,
            actor_id=current_user.id,
            action="task.reassigned",
            entity_type="task",
            entity_id=str(task.id),
            summary=assignment_summary,
            details=(
                f"Assignee: {previous_assignee_name} -> {assignee_name}"
            ),
        )

    db.add(task)
    db.commit()

    refreshed = _load_task_for_user_or_404(db, task.id, current_user)
    workspace = db.get(Workspace, refreshed.workspace_id)
    workspace_name = workspace.name if workspace else "Workspace"
    email_service = EmailService()

    if (
        "assignee_id" in fields
        and refreshed.assignee is not None
        and refreshed.assignee.id != previous_assignee_id
        and refreshed.assignee.id != current_user.id
        and authorized_email_recipient_ids(
            db,
            refreshed.workspace_id,
            [refreshed.assignee.id],
            task_notification=True,
        )
    ):
        due_label = format_datetime_label(refreshed.due_date)
        if previous_assignee_id is None:
            assign_mail = email_service.build_task_assigned_email(
                recipient_name=refreshed.assignee.full_name,
                task_id=str(refreshed.id),
                task_title=refreshed.title,
                task_description=refreshed.description,
                assigned_by_name=current_user.full_name,
                due_date_label=due_label,
                workspace_name=workspace_name,
            )
        else:
            assign_mail = email_service.build_task_reassigned_email(
                recipient_name=refreshed.assignee.full_name,
                task_id=str(refreshed.id),
                task_title=refreshed.title,
                task_description=refreshed.description,
                assigned_by_name=current_user.full_name,
                due_date_label=due_label,
                workspace_name=workspace_name,
            )
        email_service.enqueue_email(
            db,
            recipient=refreshed.assignee.email,
            rendered=assign_mail,
            category="task",
            user_id=refreshed.assignee.id,
            idempotency_key=(
                f"task-assigned:{refreshed.id}:{state_key}:"
                f"{refreshed.assignee.id}"
            ),
        )

    if became_completed:
        recipients: dict[UUID, User] = {}
        for candidate in (refreshed.created_by, refreshed.assignee):
            if (
                candidate is not None
                and candidate.is_active
                and candidate.id != current_user.id
            ):
                recipients[candidate.id] = candidate
        allowed_ids = set(
            authorized_email_recipient_ids(
                db,
                refreshed.workspace_id,
                list(recipients.keys()),
                task_notification=True,
            )
        )
        recipients = {
            uid: user for uid, user in recipients.items() if uid in allowed_ids
        }
        for recipient_user in recipients.values():
            completed_mail = email_service.build_task_completed_email(
                recipient_name=recipient_user.full_name,
                task_id=str(refreshed.id),
                task_title=refreshed.title,
                completed_by_name=current_user.full_name,
                workspace_name=workspace_name,
            )
            email_service.enqueue_email(
                db,
                recipient=recipient_user.email,
                rendered=completed_mail,
                category="task",
                user_id=recipient_user.id,
                idempotency_key=(
                    f"task-completed:{refreshed.id}:{state_key}:"
                    f"{recipient_user.id}"
                ),
            )

    return serialize_task(refreshed, db=db)


def _notify_dependents_on_completion(
    db: Session,
    *,
    task: Task,
    actor: User,
    state_key: str,
) -> None:
    """Notify assignees/creators of tasks that depend on a completed task."""
    dependent_ids = list(
        db.scalars(
            select(TaskDependency.task_id).where(
                TaskDependency.depends_on_task_id == task.id
            )
        ).all()
    )
    if not dependent_ids:
        return
    dependents = list(
        db.scalars(
            select(Task)
            .options(selectinload(Task.assignee), selectinload(Task.created_by))
            .where(
                Task.id.in_(dependent_ids),
                Task.workspace_id == task.workspace_id,
                Task.archived_at.is_(None),
                Task.status != TaskStatus.COMPLETED,
            )
        ).all()
    )
    for dependent in dependents:
        remaining = open_blockers(db, dependent)
        if remaining:
            title = f"Dependency completed: {dependent.title}"
            message = (
                f'{actor.full_name} completed "{task.title}", which '
                f'"{dependent.title}" depends on.'
            )
        else:
            title = f"Task unblocked: {dependent.title}"
            message = (
                f'{actor.full_name} completed "{task.title}". '
                f'"{dependent.title}" is now unblocked.'
            )
        notify_users(
            db,
            workspace_id=task.workspace_id,
            user_ids=_task_people_ids(dependent),
            notification_type=NotificationType.TASK_DEPENDENCY_COMPLETED,
            title=title,
            message=message,
            related_entity_type="task",
            related_entity_id=str(dependent.id),
            exclude_user_ids=[actor.id],
            dedupe_key_prefix=(
                f"task-dependency-completed:{task.id}:{dependent.id}:{state_key}"
            ),
        )


def delete_task(db: Session, task_id: UUID, current_user: User) -> None:
    """Tasks can never be deleted by any role."""
    _load_task_for_user_or_404(db, task_id, current_user)
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Tasks cannot be deleted.",
    )
