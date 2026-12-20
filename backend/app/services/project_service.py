from datetime import UTC, datetime
from math import ceil
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import case, func, or_, select, update
from sqlalchemy.orm import Session, selectinload

from app.core.permissions import Capability
from app.models.event import Event
from app.models.note import Note
from app.models.notification import NotificationType
from app.models.project import Project, ProjectMember, ProjectStatus
from app.models.task import Task, TaskStatus
from app.models.user import User
from app.models.workspace import Workspace, WorkspaceMember, WorkspaceRole
from app.schemas.project import (
    ProjectCreateRequest,
    ProjectDetailResponse,
    ProjectListResponse,
    ProjectResponse,
    ProjectUpdateRequest,
)
from app.services.audit_service import record_audit
from app.services.authorization import ensure_membership, ensure_workspace_capability
from app.services.email import EmailService
from app.services.email.formatting import format_date_label
from app.services.locking import acquire_sqlite_write_lock
from app.services.notification_service import (
    authorized_email_recipient_ids,
    notify_users,
)
from app.services.task_service import (
    ensure_utc,
    serialize_task,
    task_load_options,
    user_summary,
    validate_workspace_user_ids,
)


def project_task_stats_map(
    db: Session,
    project_ids: list[UUID],
    *,
    workspace_id: UUID | None = None,
) -> dict[UUID, tuple[int, int]]:
    """Return {project_id: (total_tasks, completed_tasks)} in one aggregated query."""
    if not project_ids:
        return {}
    conditions = [
        Task.project_id.in_(project_ids),
        Task.archived_at.is_(None),
    ]
    if workspace_id is not None:
        conditions.append(Task.workspace_id == workspace_id)
    rows = db.execute(
        select(
            Task.project_id,
            func.count(Task.id),
            func.coalesce(
                func.sum(case((Task.status == TaskStatus.COMPLETED, 1), else_=0)), 0
            ),
        )
        .where(*conditions)
        .group_by(Task.project_id)
    ).all()
    return {
        project_id: (int(total or 0), int(completed or 0))
        for project_id, total, completed in rows
        if project_id is not None
    }


def serialize_project(
    project: Project, stats_map: dict[UUID, tuple[int, int]]
) -> ProjectResponse:
    """Convert an ORM Project instance and task stats into a ProjectResponse."""
    total_tasks, completed_tasks = stats_map.get(project.id, (0, 0))
    progress_percent = (
        round((completed_tasks / total_tasks) * 100) if total_tasks > 0 else 0
    )
    members = [user_summary(member.user) for member in project.members]
    now = datetime.now(UTC)
    return ProjectResponse(
        id=project.id,
        workspace_id=project.workspace_id,
        name=project.name,
        description=project.description,
        status=project.status,
        start_date=project.start_date,
        due_date=project.due_date,
        member_count=len(members),
        members=members,
        total_tasks=total_tasks,
        completed_tasks=completed_tasks,
        progress_percent=progress_percent,
        created_by=user_summary(project.created_by),
        is_archived=project.archived_at is not None,
        archived_at=ensure_utc(project.archived_at),
        created_at=ensure_utc(project.created_at) or now,
        updated_at=ensure_utc(project.updated_at) or now,
    )


def _project_load_options():
    return (
        selectinload(Project.created_by),
        selectinload(Project.members).selectinload(ProjectMember.user),
    )


def _load_project_for_user_or_404(
    db: Session,
    project_id: UUID,
    current_user: User,
    *,
    for_update: bool = False,
) -> Project:
    """Load a project only when the user belongs to its workspace (else 404)."""
    statement = (
        select(Project)
        .join(
            WorkspaceMember,
            WorkspaceMember.workspace_id == Project.workspace_id,
        )
        .options(*_project_load_options())
        .where(
            Project.id == project_id,
            WorkspaceMember.user_id == current_user.id,
        )
    )
    if for_update:
        acquire_sqlite_write_lock(db, Project, project_id)
        statement = statement.with_for_update(of=Project).execution_options(
            populate_existing=True
        )
    project = db.scalar(statement)
    if project is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Project not found.",
        )
    return project


def list_projects(
    db: Session,
    workspace_id: UUID,
    current_user: User,
    *,
    search: str | None = None,
    status_filter: ProjectStatus | None = None,
    page: int = 1,
    page_size: int = 20,
) -> ProjectListResponse:
    """List paginated projects in a workspace with derived task progress."""
    membership = ensure_membership(db, workspace_id, current_user.id)
    is_owner = membership.role == WorkspaceRole.OWNER
    conditions = [Project.workspace_id == workspace_id]
    if search and search.strip():
        pattern = f"%{search.strip()}%"
        conditions.append(
            or_(Project.name.ilike(pattern), Project.description.ilike(pattern))
        )
    if status_filter == ProjectStatus.ARCHIVED:
        if not is_owner:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only the workspace owner can view archived projects.",
            )
        conditions.append(Project.archived_at.is_not(None))
    else:
        conditions.extend(
            [
                Project.archived_at.is_(None),
                Project.status != ProjectStatus.ARCHIVED,
            ]
        )
        if status_filter is not None:
            conditions.append(Project.status == status_filter)

    total = db.scalar(select(func.count(Project.id)).where(*conditions)) or 0
    total_pages = max(1, ceil(total / page_size)) if total > 0 else 1

    rows = db.scalars(
        select(Project)
        .options(*_project_load_options())
        .where(*conditions)
        .order_by(
            Project.due_date.is_(None),
            Project.due_date.asc(),
            Project.created_at.desc(),
        )
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()

    stats_map = project_task_stats_map(
        db, [project.id for project in rows], workspace_id=workspace_id
    )
    return ProjectListResponse(
        items=[serialize_project(project, stats_map) for project in rows],
        total=total,
        page=page,
        page_size=page_size,
        total_pages=total_pages,
    )


def create_project(
    db: Session, current_user: User, payload: ProjectCreateRequest
) -> ProjectResponse:
    """Create a project and link validated workspace members."""
    ensure_workspace_capability(
        db, payload.workspace_id, current_user.id, Capability.PROJECT_CREATE
    )
    member_ids = validate_workspace_user_ids(
        db, payload.workspace_id, payload.member_ids, label="Project members"
    )

    project = Project(
        workspace_id=payload.workspace_id,
        name=payload.name,
        description=payload.description,
        status=payload.status,
        start_date=payload.start_date,
        due_date=payload.due_date,
        created_by_id=current_user.id,
    )
    db.add(project)
    db.flush()
    record_audit(
        db,
        workspace_id=payload.workspace_id,
        actor_id=current_user.id,
        action="project.created",
        entity_type="project",
        entity_id=str(project.id),
        summary=f'Created project "{project.name}"',
    )

    for user_id in member_ids:
        db.add(ProjectMember(project_id=project.id, user_id=user_id))

    initial_member_ids = [uid for uid in member_ids if uid != current_user.id]
    if initial_member_ids:
        initial_members = {
            user.id: user
            for user in db.scalars(
                select(User).where(User.id.in_(initial_member_ids))
            ).all()
        }
        for member_id in initial_member_ids:
            member = initial_members.get(member_id)
            member_name = member.full_name if member is not None else "a member"
            record_audit(
                db,
                workspace_id=payload.workspace_id,
                actor_id=current_user.id,
                action="project.member_added",
                entity_type="project",
                entity_id=str(project.id),
                summary=f'Added {member_name} to project "{project.name}"',
                details=f"Member: {member_name}",
            )

    notify_users(
        db,
        workspace_id=payload.workspace_id,
        user_ids=member_ids,
        notification_type=NotificationType.PROJECT_MEMBER_ADDED,
        title=f"Added to project: {payload.name}",
        message=f"{current_user.full_name} added you to project \"{payload.name}\".",
        related_entity_type="project",
        related_entity_id=str(project.id),
        exclude_user_ids=[current_user.id],
        dedupe_key_prefix=f"project-member-added:{project.id}:created",
    )

    db.commit()
    loaded = _load_project_for_user_or_404(db, project.id, current_user)
    workspace = db.get(Workspace, loaded.workspace_id)
    workspace_name = workspace.name if workspace else "Workspace"
    due_label = format_date_label(loaded.due_date)
    email_service = EmailService()

    for member in loaded.members:
        member_user = member.user
        if (
            member_user is not None
            and member_user.is_active
            and member_user.id != current_user.id
            and authorized_email_recipient_ids(
                db, loaded.workspace_id, [member_user.id]
            )
        ):
            mail = email_service.build_project_assigned_email(
                recipient_name=member_user.full_name,
                project_id=str(loaded.id),
                project_name=loaded.name,
                project_description=loaded.description,
                added_by_name=current_user.full_name,
                due_date_label=due_label,
                workspace_name=workspace_name,
            )
            email_service.enqueue_email(
                db,
                recipient=member_user.email,
                rendered=mail,
                category="project",
                user_id=member_user.id,
                idempotency_key=(
                    f"project-assigned:{loaded.id}:{member_user.id}"
                ),
            )

    return serialize_project(loaded, {})


def get_project_detail(
    db: Session, project_id: UUID, current_user: User
) -> ProjectDetailResponse:
    """Fetch a single project with members and linked tasks."""
    project = _load_project_for_user_or_404(db, project_id, current_user)
    membership = ensure_membership(db, project.workspace_id, current_user.id)
    if project.archived_at is not None and membership.role != WorkspaceRole.OWNER:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the workspace owner can view archived projects.",
        )

    task_conditions = [
        Task.project_id == project.id,
        Task.workspace_id == project.workspace_id,
    ]
    if project.archived_at is None:
        task_conditions.append(Task.archived_at.is_(None))
    tasks = db.scalars(
        select(Task)
        .options(*task_load_options())
        .where(*task_conditions)
        .order_by(Task.due_date.is_(None), Task.due_date.asc(), Task.created_at.desc())
    ).all()

    now_utc = datetime.now(UTC)
    active_tasks = [task for task in tasks if task.archived_at is None]
    completed_count = sum(
        1 for task in active_tasks if task.status == TaskStatus.COMPLETED
    )
    stats_map = {project.id: (len(active_tasks), completed_count)}
    base = serialize_project(project, stats_map)
    return ProjectDetailResponse(
        **base.model_dump(),
        tasks=[serialize_task(task, now_utc, db=db) for task in tasks],
    )


def update_project(
    db: Session, project_id: UUID, current_user: User, payload: ProjectUpdateRequest
) -> ProjectResponse:
    """Partially update a project, validating dates and member workspace membership."""
    project = _load_project_for_user_or_404(
        db, project_id, current_user, for_update=True
    )
    membership = ensure_membership(db, project.workspace_id, current_user.id)
    role = membership.role
    fields = payload.model_fields_set
    if project.archived_at is not None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Archived projects cannot be modified. Restore the project first.",
        )
    if role not in (WorkspaceRole.OWNER, WorkspaceRole.ADMIN):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to modify projects.",
        )
    if role == WorkspaceRole.ADMIN and (fields - {"member_ids", "status"}):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the workspace owner can edit project details.",
        )
    if "status" in fields and payload.status == ProjectStatus.ARCHIVED:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Use the archive action to archive a project.",
        )

    previous_updated = ensure_utc(project.updated_at)
    state_key = previous_updated.isoformat() if previous_updated else "unknown"
    previous_status = project.status
    previous_name = project.name
    previous_description = project.description
    previous_start = project.start_date
    previous_due = project.due_date
    previous_member_ids = {m.user_id for m in project.members}

    if "name" in fields:
        if payload.name is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Project name cannot be empty.",
            )
        project.name = payload.name

    if "description" in fields:
        project.description = payload.description

    if "status" in fields:
        if payload.status is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Project status cannot be null.",
            )
        project.status = payload.status

    new_start = payload.start_date if "start_date" in fields else project.start_date
    new_due = payload.due_date if "due_date" in fields else project.due_date
    if new_start and new_due and new_due < new_start:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Project due date cannot be before start date.",
        )
    project.start_date = new_start
    project.due_date = new_due

    if "member_ids" in fields:
        if payload.member_ids is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="member_ids cannot be null.",
            )
        member_ids = validate_workspace_user_ids(
            db, project.workspace_id, payload.member_ids, label="Project members"
        )
        project.members.clear()
        db.flush()
        for user_id in member_ids:
            project.members.append(ProjectMember(project_id=project.id, user_id=user_id))

    current_member_ids = {m.user_id for m in project.members}
    added_notification_ids = sorted(
        current_member_ids - previous_member_ids - {current_user.id}, key=str
    )
    if added_notification_ids:
        notify_users(
            db,
            workspace_id=project.workspace_id,
            user_ids=added_notification_ids,
            notification_type=NotificationType.PROJECT_MEMBER_ADDED,
            title=f"Added to project: {project.name}",
            message=(
                f"{current_user.full_name} added you to project "
                f"\"{project.name}\"."
            ),
            related_entity_type="project",
            related_entity_id=str(project.id),
            exclude_user_ids=[current_user.id],
            dedupe_key_prefix=f"project-member-added:{project.id}:{state_key}",
        )

    if previous_status != project.status:
        project_recipients = list(current_member_ids)
        if project.created_by_id is not None:
            project_recipients.append(project.created_by_id)
        if project.status == ProjectStatus.COMPLETED:
            notify_users(
                db,
                workspace_id=project.workspace_id,
                user_ids=project_recipients,
                notification_type=NotificationType.PROJECT_COMPLETED,
                title=f"Project completed: {project.name}",
                message=(
                    f"{current_user.full_name} completed project "
                    f"\"{project.name}\"."
                ),
                related_entity_type="project",
                related_entity_id=str(project.id),
                exclude_user_ids=[current_user.id],
                dedupe_key_prefix=f"project-completed:{project.id}:{state_key}",
            )
        else:
            notify_users(
                db,
                workspace_id=project.workspace_id,
                user_ids=project_recipients,
                notification_type=NotificationType.PROJECT_STATUS_CHANGED,
                title=f"Project status changed: {project.name}",
                message=(
                    f"{current_user.full_name} changed the status of "
                    f"\"{project.name}\" from {previous_status.value} "
                    f"to {project.status.value}."
                ),
                related_entity_type="project",
                related_entity_id=str(project.id),
                exclude_user_ids=[current_user.id],
                dedupe_key_prefix=f"project-status-changed:{project.id}:{state_key}",
            )

    audit_changes: list[str] = []
    if project.name != previous_name:
        audit_changes.append("name")
    if project.description != previous_description:
        audit_changes.append("description")
    if project.start_date != previous_start:
        audit_changes.append("start date")
    if project.due_date != previous_due:
        audit_changes.append("due date")
    if project.status != previous_status:
        audit_changes.append(f"status changed to {project.status.value}")
    if audit_changes:
        record_audit(
            db,
            workspace_id=project.workspace_id,
            actor_id=current_user.id,
            action="project.updated",
            entity_type="project",
            entity_id=str(project.id),
            summary=f'Updated project "{project.name}"',
            details="; ".join(audit_changes),
        )

    added_audit_member_ids = sorted(
        current_member_ids - previous_member_ids, key=str
    )
    removed_audit_member_ids = sorted(
        previous_member_ids - current_member_ids, key=str
    )
    changed_audit_member_ids = added_audit_member_ids + removed_audit_member_ids
    if changed_audit_member_ids:
        changed_members = {
            user.id: user
            for user in db.scalars(
                select(User).where(User.id.in_(changed_audit_member_ids))
            ).all()
        }
        for member_id in added_audit_member_ids:
            member = changed_members.get(member_id)
            member_name = member.full_name if member is not None else "a member"
            record_audit(
                db,
                workspace_id=project.workspace_id,
                actor_id=current_user.id,
                action="project.member_added",
                entity_type="project",
                entity_id=str(project.id),
                summary=f'Added {member_name} to project "{project.name}"',
                details=f"Member: {member_name}",
            )
        for member_id in removed_audit_member_ids:
            member = changed_members.get(member_id)
            member_name = member.full_name if member is not None else "a member"
            record_audit(
                db,
                workspace_id=project.workspace_id,
                actor_id=current_user.id,
                action="project.member_removed",
                entity_type="project",
                entity_id=str(project.id),
                summary=f'Removed {member_name} from project "{project.name}"',
                details=f"Member: {member_name}",
            )

    db.add(project)
    db.commit()

    refreshed = _load_project_for_user_or_404(db, project.id, current_user)
    workspace = db.get(Workspace, refreshed.workspace_id)
    workspace_name = workspace.name if workspace else "Workspace"
    email_service = EmailService()
    due_label = format_date_label(refreshed.due_date)

    added_member_ids: set[UUID] = set()
    for member in refreshed.members:
        member_user = member.user
        if (
            member_user is not None
            and member_user.is_active
            and member_user.id not in previous_member_ids
            and member_user.id != current_user.id
            and authorized_email_recipient_ids(
                db, refreshed.workspace_id, [member_user.id]
            )
        ):
            added_member_ids.add(member_user.id)
            assign_mail = email_service.build_project_assigned_email(
                recipient_name=member_user.full_name,
                project_id=str(refreshed.id),
                project_name=refreshed.name,
                project_description=refreshed.description,
                added_by_name=current_user.full_name,
                due_date_label=due_label,
                workspace_name=workspace_name,
            )
            email_service.enqueue_email(
                db,
                recipient=member_user.email,
                rendered=assign_mail,
                category="project",
                user_id=member_user.id,
                idempotency_key=(
                    f"project-assigned:{refreshed.id}:{state_key}:"
                    f"{member_user.id}"
                ),
            )

    completed_recipients: set[UUID] = set()
    if (
        previous_status != ProjectStatus.COMPLETED
        and refreshed.status == ProjectStatus.COMPLETED
    ):
        recipient_map: dict[UUID, User] = {}
        if (
            refreshed.created_by is not None
            and refreshed.created_by.is_active
            and refreshed.created_by.id != current_user.id
        ):
            recipient_map[refreshed.created_by.id] = refreshed.created_by

        admin_rows = db.scalars(
            select(WorkspaceMember)
            .options(selectinload(WorkspaceMember.user))
            .where(
                WorkspaceMember.workspace_id == refreshed.workspace_id,
                WorkspaceMember.role.in_([WorkspaceRole.OWNER, WorkspaceRole.ADMIN]),
            )
        ).all()
        for admin_row in admin_rows:
            admin_user = admin_row.user
            if (
                admin_user is not None
                and admin_user.is_active
                and admin_user.id != current_user.id
            ):
                recipient_map[admin_user.id] = admin_user

        allowed_ids = set(
            authorized_email_recipient_ids(
                db, refreshed.workspace_id, list(recipient_map.keys())
            )
        )
        recipient_map = {
            uid: user
            for uid, user in recipient_map.items()
            if uid in allowed_ids
        }
        for uid, recipient_user in recipient_map.items():
            completed_recipients.add(uid)
            comp_mail = email_service.build_project_completed_email(
                recipient_name=recipient_user.full_name,
                project_id=str(refreshed.id),
                project_name=refreshed.name,
                completed_by_name=current_user.full_name,
                workspace_name=workspace_name,
            )
            email_service.enqueue_email(
                db,
                recipient=recipient_user.email,
                rendered=comp_mail,
                category="project",
                user_id=uid,
                idempotency_key=(
                    f"project-completed:{refreshed.id}:{state_key}:{uid}"
                ),
            )

    change_notes: list[str] = []
    if refreshed.name != previous_name:
        change_notes.append(f"Name updated to \"{refreshed.name}\"")
    if refreshed.description != previous_description:
        change_notes.append("Description updated")
    if refreshed.start_date != previous_start:
        change_notes.append("Start date updated")
    if refreshed.due_date != previous_due:
        change_notes.append("Target date updated")
    if (
        refreshed.status != previous_status
        and refreshed.status != ProjectStatus.COMPLETED
    ):
        change_notes.append(f"Status changed to {refreshed.status.value}")

    if change_notes:
        update_recipients: dict[UUID, User] = {}
        excluded_ids = {current_user.id} | added_member_ids | completed_recipients
        if (
            refreshed.created_by is not None
            and refreshed.created_by.is_active
            and refreshed.created_by.id not in excluded_ids
        ):
            update_recipients[refreshed.created_by.id] = refreshed.created_by
        for member in refreshed.members:
            member_user = member.user
            if (
                member_user is not None
                and member_user.is_active
                and member_user.id not in excluded_ids
            ):
                update_recipients[member_user.id] = member_user

        allowed_ids = set(
            authorized_email_recipient_ids(
                db, refreshed.workspace_id, list(update_recipients.keys())
            )
        )
        update_recipients = {
            uid: user
            for uid, user in update_recipients.items()
            if uid in allowed_ids
        }
        summary = "; ".join(change_notes)
        for uid, recipient_user in update_recipients.items():
            upd_mail = email_service.build_project_update_email(
                recipient_name=recipient_user.full_name,
                project_id=str(refreshed.id),
                project_name=refreshed.name,
                updated_by_name=current_user.full_name,
                changes_summary=summary,
                workspace_name=workspace_name,
            )
            email_service.enqueue_email(
                db,
                recipient=recipient_user.email,
                rendered=upd_mail,
                category="project",
                user_id=uid,
                idempotency_key=(
                    f"project-updated:{refreshed.id}:{state_key}:{uid}"
                ),
            )

    stats_map = project_task_stats_map(
        db, [refreshed.id], workspace_id=refreshed.workspace_id
    )
    return serialize_project(refreshed, stats_map)


def archive_project(
    db: Session, project_id: UUID, current_user: User
) -> ProjectResponse:
    """Archive a project and its linked tasks (owner only)."""
    project = _load_project_for_user_or_404(
        db, project_id, current_user, for_update=True
    )
    ensure_workspace_capability(
        db, project.workspace_id, current_user.id, Capability.PROJECT_ARCHIVE
    )
    if project.archived_at is None:
        archived_at = datetime.now(UTC)
        project.archived_at = archived_at
        db.execute(
            update(Task)
            .where(Task.project_id == project.id, Task.archived_at.is_(None))
            .values(archived_at=archived_at)
        )
        record_audit(
            db,
            workspace_id=project.workspace_id,
            actor_id=current_user.id,
            action="project.archived",
            entity_type="project",
            entity_id=str(project.id),
            summary=f'Archived project "{project.name}"',
        )
        db.add(project)
        db.commit()

    refreshed = _load_project_for_user_or_404(db, project.id, current_user)
    stats = project_task_stats_map(
        db, [refreshed.id], workspace_id=refreshed.workspace_id
    )
    return serialize_project(refreshed, stats)


def restore_project(
    db: Session, project_id: UUID, current_user: User
) -> ProjectResponse:
    """Restore a project and linked tasks not archived by another parent (owner only)."""
    project = _load_project_for_user_or_404(
        db, project_id, current_user, for_update=True
    )
    ensure_workspace_capability(
        db, project.workspace_id, current_user.id, Capability.PROJECT_ARCHIVE
    )
    if project.archived_at is not None:
        project.archived_at = None
        archived_event_ids = set(
            db.scalars(select(Event.id).where(Event.archived_at.is_not(None))).all()
        )
        linked_tasks = db.scalars(
            select(Task).where(
                Task.project_id == project.id,
                Task.archived_at.is_not(None),
            )
        ).all()
        for task in linked_tasks:
            if task.event_id is not None and task.event_id in archived_event_ids:
                continue
            task.archived_at = None
            db.add(task)
        record_audit(
            db,
            workspace_id=project.workspace_id,
            actor_id=current_user.id,
            action="project.restored",
            entity_type="project",
            entity_id=str(project.id),
            summary=f'Restored project "{project.name}"',
        )
        db.add(project)
        db.commit()

    refreshed = _load_project_for_user_or_404(db, project.id, current_user)
    stats = project_task_stats_map(
        db, [refreshed.id], workspace_id=refreshed.workspace_id
    )
    return serialize_project(refreshed, stats)


def delete_project(db: Session, project_id: UUID, current_user: User) -> None:
    """Projects can never be deleted by any role."""
    _load_project_for_user_or_404(db, project_id, current_user)
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Projects cannot be deleted.",
    )
