from datetime import UTC, datetime
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.models.event import Event
from app.models.task import Task, TaskStatus
from app.schemas.calendar import CalendarItemResponse, CalendarResponse
from app.services.task_service import ensure_utc


def get_calendar_items(
    db: Session,
    workspace_id: UUID,
    from_at: datetime,
    to_at: datetime,
) -> CalendarResponse:
    """Combine dated tasks and overlapping events for a workspace window."""
    from_utc = ensure_utc(from_at)
    to_utc = ensure_utc(to_at)
    assert from_utc is not None and to_utc is not None

    if to_utc <= from_utc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="'to' timestamp must be after 'from' timestamp.",
        )

    now_utc = datetime.now(UTC)

    tasks = db.scalars(
        select(Task)
        .options(selectinload(Task.project), selectinload(Task.event))
        .where(
            Task.workspace_id == workspace_id,
            Task.archived_at.is_(None),
            Task.due_date.is_not(None),
            Task.due_date >= from_utc,
            Task.due_date <= to_utc,
        )
        .order_by(Task.due_date.asc())
    ).all()

    events = db.scalars(
        select(Event)
        .where(
            Event.workspace_id == workspace_id,
            Event.archived_at.is_(None),
            Event.starts_at <= to_utc,
            Event.ends_at >= from_utc,
        )
        .order_by(Event.starts_at.asc())
    ).all()

    items: list[CalendarItemResponse] = []

    for task in tasks:
        due_utc = ensure_utc(task.due_date)
        if due_utc is None:
            continue
        items.append(
            CalendarItemResponse(
                id=task.id,
                item_type="task",
                title=task.title,
                starts_at=due_utc,
                ends_at=None,
                timezone="UTC",
                status=task.status,
                priority=task.priority,
                is_overdue=(due_utc < now_utc and task.status != TaskStatus.COMPLETED),
                is_past=due_utc < now_utc,
                project_name=task.project.name if task.project else None,
                event_title=task.event.title if task.event else None,
            )
        )

    for ev in events:
        starts_utc = ensure_utc(ev.starts_at) or now_utc
        ends_utc = ensure_utc(ev.ends_at) or now_utc
        items.append(
            CalendarItemResponse(
                id=ev.id,
                item_type="event",
                title=ev.title,
                starts_at=starts_utc,
                ends_at=ends_utc,
                timezone=ev.timezone,
                is_past=ends_utc < now_utc,
                location_or_url=ev.location_or_url,
            )
        )

    items.sort(key=lambda item: (item.starts_at, item.item_type, item.title.lower()))
    return CalendarResponse(
        workspace_id=workspace_id,
        from_at=from_utc,
        to_at=to_utc,
        items=items,
    )
