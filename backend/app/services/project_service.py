from datetime import UTC, datetime
from math import ceil
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import case, func, or_, select, update
from sqlalchemy.orm import Session, selectinload

from app.models.note import Note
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
from app.services.email import EmailService
from app.services.email.formatting import format_date_label
from app.services.task_service import (
    ensure_membership,
    ensure_utc,
    serialize_task,
    task_load_options,
    user_summary,
    validate_workspace_user_ids,
)


def project_task_stats_map(
    db: Session, project_ids: list[UUID]
) -> dict[UUID, tuple[int, int]]:
    """Return {project_id: (total_tasks, completed_tasks)} in one aggregated query."""
    if not project_ids:
        return {}
    rows = db.execute(
        select(
            Task.project_id,
            func.count(Task.id),
            func.coalesce(
                func.sum(case((Task.status == TaskStatus.COMPLETED, 1), else_=0)), 0
            ),
        )
        .where(Task.project_id.in_(project_ids))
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
        created_at=ensure_utc(project.created_at) or now,
        updated_at=ensure_utc(project.updated_at) or now,
    )


def _project_load_options():
    return (
        selectinload(Project.created_by),
        selectinload(Project.members).selectinload(ProjectMember.user),
    )


def _load_project_or_404(db: Session, project_id: UUID) -> Project:
    project = db.scalar(
        select(Project)
        .options(*_project_load_options())
        .where(Project.id == project_id)
    )
    if project is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Project not found.",
        )
    return project


def list_projects(
    db: Session,
    workspace_id: UUID,
    *,
    search: str | None = None,
    status_filter: ProjectStatus | None = None,
    page: int = 1,
    page_size: int = 20,
) -> ProjectListResponse:
    """List paginated projects in a workspace with derived task progress."""
    conditions = [Project.workspace_id == workspace_id]
    if search and search.strip():
        pattern = f"%{search.strip()}%"
        conditions.append(
            or_(Project.name.ilike(pattern), Project.description.ilike(pattern))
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

    stats_map = project_task_stats_map(db, [project.id for project in rows])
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
    ensure_membership(db, payload.workspace_id, current_user.id)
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

    for user_id in member_ids:
        db.add(ProjectMember(project_id=project.id, user_id=user_id))

    db.commit()
    loaded = _load_project_or_404(db, project.id)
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
            )

    return serialize_project(loaded, {})


def get_project_detail(
    db: Session, project_id: UUID, current_user: User
) -> ProjectDetailResponse:
    """Fetch a single project with members and linked tasks."""
    project = _load_project_or_404(db, project_id)
    ensure_membership(db, project.workspace_id, current_user.id)

    tasks = db.scalars(
        select(Task)
        .options(*task_load_options())
        .where(Task.project_id == project.id)
        .order_by(Task.due_date.is_(None), Task.due_date.asc(), Task.created_at.desc())
    ).all()

    now_utc = datetime.now(UTC)
    completed_count = sum(1 for task in tasks if task.status == TaskStatus.COMPLETED)
    stats_map = {project.id: (len(tasks), completed_count)}
    base = serialize_project(project, stats_map)
    return ProjectDetailResponse(
        **base.model_dump(),
        tasks=[serialize_task(task, now_utc) for task in tasks],
    )


def update_project(
    db: Session, project_id: UUID, current_user: User, payload: ProjectUpdateRequest
) -> ProjectResponse:
    """Partially update a project, validating dates and member workspace membership."""
    project = _load_project_or_404(db, project_id)
    ensure_membership(db, project.workspace_id, current_user.id)

    fields = payload.model_fields_set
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

    db.add(project)
    db.commit()

    refreshed = _load_project_or_404(db, project.id)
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
            )

    stats_map = project_task_stats_map(db, [refreshed.id])
    return serialize_project(refreshed, stats_map)


def delete_project(db: Session, project_id: UUID, current_user: User) -> None:
    """Delete a project while retaining and unlinking its linked tasks."""
    project = _load_project_or_404(db, project_id)
    ensure_membership(db, project.workspace_id, current_user.id)

    # Explicitly unlink tasks and notes so SQLite and PostgreSQL behave identically.
    db.execute(
        update(Task).where(Task.project_id == project.id).values(project_id=None)
    )
    db.execute(
        update(Note).where(Note.project_id == project.id).values(project_id=None)
    )
    db.delete(project)
    db.commit()
