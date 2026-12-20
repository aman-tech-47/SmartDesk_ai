from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import case, func, or_, select
from sqlalchemy.orm import Session, selectinload

from app.models.event import Event, EventParticipant
from app.models.project import Project, ProjectMember, ProjectStatus
from app.models.task import Task, TaskStatus
from app.models.user import User
from app.models.workspace import WorkspaceMember
from app.schemas.dashboard import (
    DashboardMyWorkResponse,
    DashboardOverviewCounts,
    DashboardRange,
    DashboardSummaryResponse,
    DashboardTaskCounts,
)
from app.services.audit_service import list_audit_logs
from app.services.authorization import ensure_membership
from app.services.event_service import event_task_stats_map, serialize_event
from app.services.project_service import project_task_stats_map, serialize_project
from app.services.task_service import serialize_task, task_load_options

MY_WORK_LIMIT = 5
DUE_SOON_DAYS = 7
RECENTLY_COMPLETED_DAYS = 7


def _window_end(
    now_utc: datetime,
    *,
    range_key: DashboardRange | None,
    range_days: int | None,
) -> datetime | None:
    """Resolve the shared upcoming-window end used by deadlines and events."""
    if range_days is not None:
        return now_utc + timedelta(days=range_days)
    if range_key is None or range_key == "all":
        return None
    if range_key == "today":
        day_start = now_utc.replace(hour=0, minute=0, second=0, microsecond=0)
        return day_start + timedelta(days=1)
    if range_key == "week":
        return now_utc + timedelta(days=7)
    return now_utc + timedelta(days=30)


def _my_work_tasks(
    db: Session,
    conditions: list,
    order_by: list,
    limit: int = MY_WORK_LIMIT,
) -> list[Task]:
    return list(
        db.scalars(
            select(Task)
            .options(*task_load_options())
            .where(*conditions)
            .order_by(*order_by)
            .limit(limit)
        ).all()
    )


def _build_my_work(
    db: Session,
    workspace_id: UUID,
    current_user: User,
    now_utc: datetime,
) -> DashboardMyWorkResponse:
    user_id = current_user.id
    base_conditions = [
        Task.workspace_id == workspace_id,
        Task.archived_at.is_(None),
        or_(
            Task.assignee_id == user_id,
            Task.created_by_id == user_id,
        ),
    ]

    assigned = _my_work_tasks(
        db,
        base_conditions
        + [Task.assignee_id == user_id, Task.status != TaskStatus.COMPLETED],
        [Task.due_date.is_(None), Task.due_date.asc(), Task.updated_at.desc()],
    )
    # Exclude tasks assigned to the same user so a self-assigned task is not
    # displayed twice under both "Assigned" and "Created".
    created = _my_work_tasks(
        db,
        base_conditions
        + [
            Task.created_by_id == user_id,
            Task.status != TaskStatus.COMPLETED,
            or_(Task.assignee_id.is_(None), Task.assignee_id != user_id),
        ],
        [Task.created_at.desc(), Task.id.desc()],
    )
    recently_completed = _my_work_tasks(
        db,
        base_conditions
        + [
            Task.status == TaskStatus.COMPLETED,
            Task.updated_at >= now_utc - timedelta(days=RECENTLY_COMPLETED_DAYS),
        ],
        [Task.updated_at.desc(), Task.id.desc()],
    )
    overdue = _my_work_tasks(
        db,
        base_conditions
        + [
            Task.status != TaskStatus.COMPLETED,
            Task.due_date.is_not(None),
            Task.due_date < now_utc,
        ],
        [Task.due_date.asc(), Task.created_at.desc()],
    )
    due_soon = _my_work_tasks(
        db,
        base_conditions
        + [
            Task.status != TaskStatus.COMPLETED,
            Task.due_date.is_not(None),
            Task.due_date >= now_utc,
            Task.due_date <= now_utc + timedelta(days=DUE_SOON_DAYS),
        ],
        [Task.due_date.asc(), Task.created_at.desc()],
    )

    return DashboardMyWorkResponse(
        assigned=[serialize_task(task, now_utc, db=db) for task in assigned],
        created=[serialize_task(task, now_utc, db=db) for task in created],
        recently_completed=[
            serialize_task(task, now_utc, db=db) for task in recently_completed
        ],
        overdue=[serialize_task(task, now_utc, db=db) for task in overdue],
        due_soon=[serialize_task(task, now_utc, db=db) for task in due_soon],
    )


def get_dashboard_summary(
    db: Session,
    workspace_id: UUID,
    current_user: User,
    *,
    range_key: DashboardRange | None = None,
    range_days: int | None = None,
) -> DashboardSummaryResponse:
    """Compute live workspace overview, personal work, and upcoming items."""
    ensure_membership(db, workspace_id, current_user.id)
    now_utc = datetime.now(UTC)
    window_end = _window_end(
        now_utc, range_key=range_key, range_days=range_days
    )

    row = db.execute(
        select(
            func.count(Task.id),
            func.coalesce(
                func.sum(case((Task.status == TaskStatus.TODO, 1), else_=0)), 0
            ),
            func.coalesce(
                func.sum(case((Task.status == TaskStatus.IN_PROGRESS, 1), else_=0)),
                0,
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
    if window_end is not None:
        deadline_conditions.append(Task.due_date <= window_end)

    upcoming_rows = db.scalars(
        select(Task)
        .options(*task_load_options())
        .where(*deadline_conditions)
        .order_by(Task.due_date.asc(), Task.created_at.desc())
        .limit(5)
    ).all()

    overdue_rows = db.scalars(
        select(Task)
        .options(*task_load_options())
        .where(
            Task.workspace_id == workspace_id,
            Task.archived_at.is_(None),
            Task.due_date.is_not(None),
            Task.due_date < now_utc,
            Task.status != TaskStatus.COMPLETED,
        )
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
    if window_end is not None:
        event_conditions.append(Event.starts_at <= window_end)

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

    member_count = int(
        db.scalar(
            select(func.count(WorkspaceMember.id)).where(
                WorkspaceMember.workspace_id == workspace_id
            )
        )
        or 0
    )
    active_project_count = int(
        db.scalar(
            select(func.count(Project.id)).where(
                Project.workspace_id == workspace_id,
                Project.archived_at.is_(None),
                Project.status.in_([ProjectStatus.ACTIVE, ProjectStatus.PLANNED]),
            )
        )
        or 0
    )
    upcoming_event_count = int(
        db.scalar(select(func.count(Event.id)).where(*event_conditions)) or 0
    )

    my_work = _build_my_work(db, workspace_id, current_user, now_utc)
    recent_activity = list_audit_logs(
        db, workspace_id, current_user, page=1, page_size=5
    ).items

    return DashboardSummaryResponse(
        workspace_id=workspace_id,
        counts=counts,
        overview=DashboardOverviewCounts(
            members=member_count,
            active_projects=active_project_count,
            upcoming_events=upcoming_event_count,
        ),
        my_work=my_work,
        upcoming_deadlines=[
            serialize_task(task, now_utc, db=db) for task in upcoming_rows
        ],
        overdue_deadlines=[
            serialize_task(task, now_utc, db=db) for task in overdue_rows
        ],
        active_projects=[
            serialize_project(project, project_stats)
            for project in active_projects_rows
        ],
        upcoming_events=[
            serialize_event(event, event_stats, now_utc)
            for event in upcoming_events_rows
        ],
        recent_activity=recent_activity,
    )
