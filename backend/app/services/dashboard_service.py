from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session, selectinload

from app.models.event import Event, EventParticipant
from app.models.project import Project, ProjectMember, ProjectStatus
from app.models.task import Task, TaskStatus
from app.schemas.dashboard import DashboardSummaryResponse, DashboardTaskCounts
from app.services.event_service import event_task_stats_map, serialize_event
from app.services.project_service import project_task_stats_map, serialize_project
from app.services.task_service import serialize_task, task_load_options


def get_dashboard_summary(
    db: Session,
    workspace_id: UUID,
    *,
    range_days: int | None = None,
) -> DashboardSummaryResponse:
    """Compute live task counts, deadlines, active projects, and upcoming events."""
    now_utc = datetime.now(UTC)

    row = db.execute(
        select(
            func.count(Task.id),
            func.coalesce(
                func.sum(case((Task.status == TaskStatus.TODO, 1), else_=0)), 0
            ),
            func.coalesce(
                func.sum(case((Task.status == TaskStatus.IN_PROGRESS, 1), else_=0)), 0
            ),
            func.coalesce(
                func.sum(case((Task.status == TaskStatus.BLOCKED, 1), else_=0)), 0
            ),
            func.coalesce(
                func.sum(case((Task.status == TaskStatus.COMPLETED, 1), else_=0)), 0
            ),
            func.coalesce(
                func.sum(
                    case(
                        (
                            (Task.due_date.is_not(None))
                            & (Task.due_date < now_utc)
                            & (Task.status != TaskStatus.COMPLETED),
                            1,
                        ),
                        else_=0,
                    )
                ),
                0,
            ),
        ).where(Task.workspace_id == workspace_id, Task.archived_at.is_(None))
    ).one()

    counts = DashboardTaskCounts(
        total=int(row[0] or 0),
        todo=int(row[1] or 0),
        in_progress=int(row[2] or 0),
        blocked=int(row[3] or 0),
        completed=int(row[4] or 0),
        overdue=int(row[5] or 0),
    )

    deadline_conditions = [
        Task.workspace_id == workspace_id,
        Task.archived_at.is_(None),
        Task.due_date.is_not(None),
        Task.due_date >= now_utc,
        Task.status != TaskStatus.COMPLETED,
    ]
    if range_days is not None:
        deadline_conditions.append(Task.due_date <= now_utc + timedelta(days=range_days))

    upcoming_rows = db.scalars(
        select(Task)
        .options(*task_load_options())
        .where(*deadline_conditions)
        .order_by(Task.due_date.asc(), Task.created_at.desc())
        .limit(5)
    ).all()

    active_projects_rows = db.scalars(
        select(Project)
        .options(
            selectinload(Project.created_by),
            selectinload(Project.members).selectinload(ProjectMember.user),
        )
        .where(
            Project.workspace_id == workspace_id,
            Project.archived_at.is_(None),
            Project.status.in_([ProjectStatus.ACTIVE, ProjectStatus.PLANNED]),
        )
        .order_by(
            Project.due_date.is_(None),
            Project.due_date.asc(),
            Project.created_at.desc(),
        )
        .limit(4)
    ).all()
    project_stats = project_task_stats_map(
        db, [p.id for p in active_projects_rows], workspace_id=workspace_id
    )

    event_conditions = [
        Event.workspace_id == workspace_id,
        Event.archived_at.is_(None),
        Event.ends_at >= now_utc,
    ]
    if range_days is not None:
        event_conditions.append(Event.starts_at <= now_utc + timedelta(days=range_days))

    upcoming_events_rows = db.scalars(
        select(Event)
        .options(
            selectinload(Event.created_by),
            selectinload(Event.participants).selectinload(EventParticipant.user),
        )
        .where(*event_conditions)
        .order_by(Event.starts_at.asc(), Event.created_at.desc())
        .limit(4)
    ).all()
    event_stats = event_task_stats_map(
        db, [e.id for e in upcoming_events_rows], workspace_id=workspace_id
    )

    return DashboardSummaryResponse(
        workspace_id=workspace_id,
        counts=counts,
        upcoming_deadlines=[serialize_task(task, now_utc) for task in upcoming_rows],
        active_projects=[
            serialize_project(project, project_stats)
            for project in active_projects_rows
        ],
        upcoming_events=[
            serialize_event(event, event_stats, now_utc)
            for event in upcoming_events_rows
        ],
    )
