from datetime import UTC, date, datetime
from math import ceil
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, selectinload

from app.models.audit_log import AuditLog
from app.models.event import Event
from app.models.note import Note
from app.models.project import Project
from app.models.task import Task
from app.models.user import User
from app.models.workspace import WorkspaceMember, WorkspaceRole
from app.schemas.audit import AuditLogListResponse, AuditLogResponse
from app.schemas.task import TaskUserSummary
from app.services.authorization import ensure_membership

AUDIT_CATEGORY_ENTITY_TYPES: dict[str, tuple[str, ...]] = {
    "task": ("task",),
    "project": ("project",),
    "event": ("event",),
    "note": ("note",),
    "workspace": ("workspace", "user", "workspace_invite"),
    "label": ("label",),
}


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def _utc_day_start(value: date) -> datetime:
    return datetime(value.year, value.month, value.day, tzinfo=UTC)


def _utc_day_end(value: date) -> datetime:
    return datetime(value.year, value.month, value.day, 23, 59, 59, 999999, tzinfo=UTC)


def _archived_entity_ids(
    db: Session, workspace_id: UUID
) -> tuple[list[str], list[str], list[str]]:
    project_ids = [
        str(item)
        for item in db.scalars(
            select(Project.id).where(
                Project.workspace_id == workspace_id,
                Project.archived_at.is_not(None),
            )
        ).all()
    ]
    event_ids = [
        str(item)
        for item in db.scalars(
            select(Event.id).where(
                Event.workspace_id == workspace_id,
                Event.archived_at.is_not(None),
            )
        ).all()
    ]
    task_ids = [
        str(item)
        for item in db.scalars(
            select(Task.id).where(
                Task.workspace_id == workspace_id,
                Task.archived_at.is_not(None),
            )
        ).all()
    ]
    return project_ids, event_ids, task_ids


def _visibility_conditions(
    db: Session,
    workspace_id: UUID,
    membership: WorkspaceMember,
) -> list:
    """Restrict audit rows to resources the current workspace role can view."""
    conditions = [AuditLog.workspace_id == workspace_id]

    if membership.role == WorkspaceRole.VIEWER:
        # Notes are not available to Viewers anywhere in the workspace.
        conditions.append(AuditLog.entity_type != "note")

    if membership.role != WorkspaceRole.OWNER:
        # Archived resources are visible to the Owner only. Hide archived action
        # records and any records that reference a currently archived resource.
        conditions.append(
            AuditLog.action.notin_(["project.archived", "event.archived"])
        )
        archived_projects, archived_events, archived_tasks = _archived_entity_ids(
            db, workspace_id
        )
        if archived_projects:
            conditions.append(
                or_(
                    AuditLog.entity_type != "project",
                    AuditLog.entity_id.is_(None),
                    AuditLog.entity_id.notin_(archived_projects),
                )
            )
        if archived_events:
            conditions.append(
                or_(
                    AuditLog.entity_type != "event",
                    AuditLog.entity_id.is_(None),
                    AuditLog.entity_id.notin_(archived_events),
                )
            )
        if archived_tasks:
            conditions.append(
                or_(
                    AuditLog.entity_type != "task",
                    AuditLog.entity_id.is_(None),
                    AuditLog.entity_id.notin_(archived_tasks),
                )
            )

    return conditions


def _resource_availability(
    db: Session,
    workspace_id: UUID,
    rows: list[AuditLog],
    membership: WorkspaceMember,
) -> set[tuple[str, str]]:
    """Return (entity_type, entity_id) pairs the user may open safely."""
    available: set[tuple[str, str]] = set()
    ids_by_type: dict[str, set[UUID]] = {
        "task": set(),
        "project": set(),
        "event": set(),
        "note": set(),
    }
    for row in rows:
        if row.entity_type not in ids_by_type or not row.entity_id:
            continue
        try:
            ids_by_type[row.entity_type].add(UUID(row.entity_id))
        except ValueError:
            continue

    is_owner = membership.role == WorkspaceRole.OWNER
    if ids_by_type["task"]:
        task_rows = db.execute(
            select(Task.id, Task.archived_at).where(
                Task.workspace_id == workspace_id,
                Task.id.in_(ids_by_type["task"]),
            )
        ).all()
        for task_id, archived_at in task_rows:
            if archived_at is None or is_owner:
                available.add(("task", str(task_id)))

    if ids_by_type["project"]:
        project_rows = db.execute(
            select(Project.id, Project.archived_at).where(
                Project.workspace_id == workspace_id,
                Project.id.in_(ids_by_type["project"]),
            )
        ).all()
        for project_id, archived_at in project_rows:
            if archived_at is None or is_owner:
                available.add(("project", str(project_id)))

    if ids_by_type["event"]:
        event_rows = db.execute(
            select(Event.id, Event.archived_at).where(
                Event.workspace_id == workspace_id,
                Event.id.in_(ids_by_type["event"]),
            )
        ).all()
        for event_id, archived_at in event_rows:
            if archived_at is None or is_owner:
                available.add(("event", str(event_id)))

    if ids_by_type["note"] and membership.role != WorkspaceRole.VIEWER:
        note_rows = db.scalars(
            select(Note.id).where(
                Note.workspace_id == workspace_id,
                Note.id.in_(ids_by_type["note"]),
            )
        ).all()
        for note_id in note_rows:
            available.add(("note", str(note_id)))

    return available


def record_audit(
    db: Session,
    *,
    workspace_id: UUID,
    actor_id: UUID | None,
    action: str,
    entity_type: str,
    entity_id: str | None,
    summary: str,
    details: str | None = None,
) -> AuditLog:
    """Queue an audit entry inside the caller's transaction."""
    entry = AuditLog(
        workspace_id=workspace_id,
        actor_id=actor_id,
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        summary=summary[:500],
        details=details,
    )
    db.add(entry)
    return entry


def serialize_audit_log(
    entry: AuditLog, *, resource_available: bool = False
) -> AuditLogResponse:
    actor = entry.actor
    return AuditLogResponse(
        id=entry.id,
        workspace_id=entry.workspace_id,
        action=entry.action,
        entity_type=entry.entity_type,
        entity_id=entry.entity_id,
        summary=entry.summary,
        details=entry.details,
        actor=(
            TaskUserSummary(
                user_id=actor.id,
                full_name=actor.full_name,
                email=actor.email,
            )
            if actor is not None
            else None
        ),
        created_at=_ensure_utc(entry.created_at),
        resource_available=resource_available,
    )


def list_audit_logs(
    db: Session,
    workspace_id: UUID,
    current_user: User,
    *,
    page: int = 1,
    page_size: int = 20,
    category: str | None = None,
    actor_id: UUID | None = None,
    from_date: date | None = None,
    to_date: date | None = None,
    entity_type: str | None = None,
    entity_id: str | None = None,
) -> AuditLogListResponse:
    """List workspace audit entries visible to the current workspace role."""
    membership = ensure_membership(db, workspace_id, current_user.id)

    if from_date and to_date and to_date < from_date:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="End date cannot be before start date.",
        )

    conditions = _visibility_conditions(db, workspace_id, membership)

    if category and category != "all":
        entity_types = AUDIT_CATEGORY_ENTITY_TYPES.get(category)
        if entity_types is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Unknown activity category.",
            )
        conditions.append(AuditLog.entity_type.in_(entity_types))

    if actor_id is not None:
        conditions.append(AuditLog.actor_id == actor_id)

    if entity_type:
        conditions.append(AuditLog.entity_type == entity_type)
    if entity_id:
        conditions.append(AuditLog.entity_id == entity_id)

    if from_date is not None:
        conditions.append(AuditLog.created_at >= _utc_day_start(from_date))
    if to_date is not None:
        conditions.append(AuditLog.created_at <= _utc_day_end(to_date))

    total = db.scalar(select(func.count(AuditLog.id)).where(*conditions)) or 0
    total_pages = max(1, ceil(total / page_size)) if total > 0 else 1
    rows = list(
        db.scalars(
            select(AuditLog)
            .options(selectinload(AuditLog.actor))
            .where(*conditions)
            .order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        ).all()
    )
    available = _resource_availability(db, workspace_id, rows, membership)
    return AuditLogListResponse(
        items=[
            serialize_audit_log(
                row,
                resource_available=(row.entity_type, row.entity_id or "") in available,
            )
            for row in rows
        ],
        total=int(total),
        page=page,
        page_size=page_size,
        total_pages=total_pages,
    )
