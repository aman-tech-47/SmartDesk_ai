from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session, selectinload

from app.models.task import Task, TaskStatus
from app.schemas.dashboard import DashboardSummaryResponse, DashboardTaskCounts
from app.services.task_service import serialize_task


def get_dashboard_summary(
    db: Session,
    workspace_id: UUID,
    *,
    range_days: int | None = None,
) -> DashboardSummaryResponse:
    """Compute live task counts and upcoming deadlines for a workspace."""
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
        ).where(Task.workspace_id == workspace_id)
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
        Task.due_date.is_not(None),
        Task.due_date >= now_utc,
        Task.status != TaskStatus.COMPLETED,
    ]
    if range_days is not None:
        deadline_conditions.append(Task.due_date <= now_utc + timedelta(days=range_days))

    upcoming_rows = db.scalars(
        select(Task)
        .options(selectinload(Task.assignee), selectinload(Task.created_by))
        .where(*deadline_conditions)
        .order_by(Task.due_date.asc(), Task.created_at.desc())
        .limit(5)
    ).all()

    return DashboardSummaryResponse(
        workspace_id=workspace_id,
        counts=counts,
        upcoming_deadlines=[serialize_task(task, now_utc) for task in upcoming_rows],
    )
