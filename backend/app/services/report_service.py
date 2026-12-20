import csv
from datetime import UTC, date, datetime
import io
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.orm import Session, selectinload

from app.models.event import Event, EventParticipant
from app.models.project import Project, ProjectMember, ProjectStatus
from app.models.task import Task, TaskStatus
from app.schemas.report import ReportSummaryResponse, ReportTaskSummary
from app.services.event_service import event_task_stats_map, serialize_event
from app.services.project_service import project_task_stats_map, serialize_project
from app.services.task_service import ensure_utc, task_load_options


def _build_window_bounds(
    from_date: date | None, to_date: date | None
) -> tuple[datetime | None, datetime | None]:
    if from_date and to_date and to_date < from_date:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="End date cannot be before start date.",
        )
    start_dt = (
        datetime(from_date.year, from_date.month, from_date.day, 0, 0, 0, 0, tzinfo=UTC)
        if from_date
        else None
    )
    end_dt = (
        datetime(
            to_date.year, to_date.month, to_date.day, 23, 59, 59, 999999, tzinfo=UTC
        )
        if to_date
        else None
    )
    return start_dt, end_dt


def _task_report_conditions(
    workspace_id: UUID,
    member_id: UUID | None,
    start_dt: datetime | None,
    end_dt: datetime | None,
) -> list:
    conditions = [Task.workspace_id == workspace_id, Task.archived_at.is_(None)]
    if member_id is not None:
        conditions.append(Task.assignee_id == member_id)
    if start_dt is not None:
        conditions.append(
            or_(
                and_(Task.due_date.is_not(None), Task.due_date >= start_dt),
                and_(Task.due_date.is_(None), Task.created_at >= start_dt),
            )
        )
    if end_dt is not None:
        conditions.append(
            or_(
                and_(Task.due_date.is_not(None), Task.due_date <= end_dt),
                and_(Task.due_date.is_(None), Task.created_at <= end_dt),
            )
        )
    return conditions


def get_report_summary(
    db: Session,
    workspace_id: UUID,
    *,
    member_id: UUID | None = None,
    from_date: date | None = None,
    to_date: date | None = None,
) -> ReportSummaryResponse:
    """Compute filtered task completion summary, project progress, and upcoming events."""
    start_dt, end_dt = _build_window_bounds(from_date, to_date)
    now_utc = datetime.now(UTC)
    conditions = _task_report_conditions(workspace_id, member_id, start_dt, end_dt)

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
        ).where(*conditions)
    ).one()

    total = int(row[0] or 0)
    completed = int(row[4] or 0)
    completion_rate = round((completed / total) * 100) if total > 0 else 0

    task_summary = ReportTaskSummary(
        total=total,
        todo=int(row[1] or 0),
        in_progress=int(row[2] or 0),
        blocked=int(row[3] or 0),
        completed=completed,
        overdue=int(row[5] or 0),
        completion_rate=completion_rate,
    )

    project_conditions = [
        Project.workspace_id == workspace_id,
        Project.archived_at.is_(None),
        Project.status != ProjectStatus.ARCHIVED,
    ]
    if member_id is not None:
        project_conditions.append(
            Project.members.any(ProjectMember.user_id == member_id)
        )

    projects = db.scalars(
        select(Project)
        .options(
            selectinload(Project.created_by),
            selectinload(Project.members).selectinload(ProjectMember.user),
        )
        .where(*project_conditions)
        .order_by(
            Project.due_date.is_(None),
            Project.due_date.asc(),
            Project.created_at.desc(),
        )
        .limit(10)
    ).all()
    project_stats = project_task_stats_map(
        db, [p.id for p in projects], workspace_id=workspace_id
    )

    event_conditions = [
        Event.workspace_id == workspace_id,
        Event.archived_at.is_(None),
        Event.ends_at >= now_utc,
    ]
    if member_id is not None:
        event_conditions.append(
            or_(
                Event.created_by_id == member_id,
                Event.participants.any(EventParticipant.user_id == member_id),
            )
        )
    if start_dt is not None:
        event_conditions.append(Event.ends_at >= start_dt)
    if end_dt is not None:
        event_conditions.append(Event.starts_at <= end_dt)

    events = db.scalars(
        select(Event)
        .options(
            selectinload(Event.created_by),
            selectinload(Event.participants).selectinload(EventParticipant.user),
        )
        .where(*event_conditions)
        .order_by(Event.starts_at.asc())
        .limit(10)
    ).all()
    event_stats = event_task_stats_map(
        db, [e.id for e in events], workspace_id=workspace_id
    )

    return ReportSummaryResponse(
        workspace_id=workspace_id,
        task_summary=task_summary,
        projects=[serialize_project(p, project_stats) for p in projects],
        upcoming_events=[serialize_event(e, event_stats, now_utc) for e in events],
    )


def _csv_safe(value: str | None) -> str:
    if not value:
        return ""
    if value[0] in ("=", "+", "-", "@", "\t", "\r"):
        return f"'{value}"
    return value


def export_report_csv(
    db: Session,
    workspace_id: UUID,
    *,
    member_id: UUID | None = None,
    from_date: date | None = None,
    to_date: date | None = None,
) -> str:
    """Export filtered workspace tasks as a CSV string."""
    start_dt, end_dt = _build_window_bounds(from_date, to_date)
    now_utc = datetime.now(UTC)
    conditions = _task_report_conditions(workspace_id, member_id, start_dt, end_dt)

    tasks = db.scalars(
        select(Task)
        .options(*task_load_options())
        .where(*conditions)
        .order_by(Task.due_date.is_(None), Task.due_date.asc(), Task.created_at.desc())
    ).all()

    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(
        [
            "Title",
            "Status",
            "Priority",
            "Due Date",
            "Assignee",
            "Project",
            "Event",
            "Overdue",
            "Created At",
        ]
    )

    for task in tasks:
        due_utc = ensure_utc(task.due_date)
        is_overdue = (
            due_utc is not None
            and due_utc < now_utc
            and task.status != TaskStatus.COMPLETED
        )
        created_utc = ensure_utc(task.created_at)
        writer.writerow(
            [
                _csv_safe(task.title),
                task.status.value,
                task.priority.value,
                due_utc.isoformat() if due_utc else "",
                _csv_safe(task.assignee.full_name if task.assignee else "Unassigned"),
                _csv_safe(task.project.name if task.project else ""),
                _csv_safe(task.event.title if task.event else ""),
                "Yes" if is_overdue else "No",
                created_utc.isoformat() if created_utc else "",
            ]
        )

    return buffer.getvalue()
