from datetime import UTC, datetime
from math import ceil
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import case, func, or_, select, update
from sqlalchemy.orm import Session, selectinload

from app.models.event import Event, EventParticipant
from app.models.note import Note
from app.models.task import Task, TaskStatus
from app.models.user import User
from app.schemas.event import (
    EventCreateRequest,
    EventDetailResponse,
    EventListResponse,
    EventResponse,
    EventTimeFilter,
    EventUpdateRequest,
)
from app.services.task_service import (
    ensure_membership,
    ensure_utc,
    serialize_task,
    task_load_options,
    user_summary,
    validate_workspace_user_ids,
)


def event_task_stats_map(
    db: Session, event_ids: list[UUID]
) -> dict[UUID, tuple[int, int]]:
    """Return {event_id: (total_tasks, completed_tasks)} in one aggregated query."""
    if not event_ids:
        return {}
    rows = db.execute(
        select(
            Task.event_id,
            func.count(Task.id),
            func.coalesce(
                func.sum(case((Task.status == TaskStatus.COMPLETED, 1), else_=0)), 0
            ),
        )
        .where(Task.event_id.in_(event_ids))
        .group_by(Task.event_id)
    ).all()
    return {
        event_id: (int(total or 0), int(completed or 0))
        for event_id, total, completed in rows
        if event_id is not None
    }


def serialize_event(
    event: Event,
    stats_map: dict[UUID, tuple[int, int]],
    now_utc: datetime | None = None,
) -> EventResponse:
    """Convert an ORM Event instance and readiness stats into an EventResponse."""
    now = now_utc or datetime.now(UTC)
    starts_utc = ensure_utc(event.starts_at) or now
    ends_utc = ensure_utc(event.ends_at) or now
    total_tasks, completed_tasks = stats_map.get(event.id, (0, 0))
    readiness_percent = (
        round((completed_tasks / total_tasks) * 100) if total_tasks > 0 else 0
    )
    participants = [user_summary(item.user) for item in event.participants]
    return EventResponse(
        id=event.id,
        workspace_id=event.workspace_id,
        title=event.title,
        description=event.description,
        starts_at=starts_utc,
        ends_at=ends_utc,
        timezone=event.timezone,
        location_or_url=event.location_or_url,
        is_past=ends_utc < now,
        participant_count=len(participants),
        participants=participants,
        total_tasks=total_tasks,
        completed_tasks=completed_tasks,
        readiness_percent=readiness_percent,
        created_by=user_summary(event.created_by),
        created_at=ensure_utc(event.created_at) or now,
        updated_at=ensure_utc(event.updated_at) or now,
    )


def _event_load_options():
    return (
        selectinload(Event.created_by),
        selectinload(Event.participants).selectinload(EventParticipant.user),
    )


def _load_event_or_404(db: Session, event_id: UUID) -> Event:
    event = db.scalar(
        select(Event).options(*_event_load_options()).where(Event.id == event_id)
    )
    if event is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Event not found.",
        )
    return event


def list_events(
    db: Session,
    workspace_id: UUID,
    *,
    search: str | None = None,
    time_filter: EventTimeFilter = "all",
    from_date: datetime | None = None,
    to_date: datetime | None = None,
    page: int = 1,
    page_size: int = 20,
) -> EventListResponse:
    """List paginated events in a workspace with date/time filtering."""
    now_utc = datetime.now(UTC)
    conditions = [Event.workspace_id == workspace_id]

    if search and search.strip():
        pattern = f"%{search.strip()}%"
        conditions.append(
            or_(
                Event.title.ilike(pattern),
                Event.description.ilike(pattern),
                Event.location_or_url.ilike(pattern),
            )
        )

    if time_filter == "upcoming":
        conditions.append(Event.ends_at >= now_utc)
    elif time_filter == "past":
        conditions.append(Event.ends_at < now_utc)

    if from_date is not None:
        conditions.append(Event.ends_at >= ensure_utc(from_date))
    if to_date is not None:
        conditions.append(Event.starts_at <= ensure_utc(to_date))

    total = db.scalar(select(func.count(Event.id)).where(*conditions)) or 0
    total_pages = max(1, ceil(total / page_size)) if total > 0 else 1

    order_clause = (
        Event.starts_at.desc() if time_filter == "past" else Event.starts_at.asc()
    )
    rows = db.scalars(
        select(Event)
        .options(*_event_load_options())
        .where(*conditions)
        .order_by(order_clause, Event.created_at.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()

    stats_map = event_task_stats_map(db, [event.id for event in rows])
    return EventListResponse(
        items=[serialize_event(event, stats_map, now_utc) for event in rows],
        total=total,
        page=page,
        page_size=page_size,
        total_pages=total_pages,
    )


def create_event(
    db: Session, current_user: User, payload: EventCreateRequest
) -> EventResponse:
    """Create a scheduled event and link validated workspace participants."""
    ensure_membership(db, payload.workspace_id, current_user.id)
    participant_ids = validate_workspace_user_ids(
        db, payload.workspace_id, payload.participant_ids, label="Event participants"
    )

    event = Event(
        workspace_id=payload.workspace_id,
        title=payload.title,
        description=payload.description,
        starts_at=payload.starts_at,
        ends_at=payload.ends_at,
        timezone=payload.timezone,
        location_or_url=payload.location_or_url,
        created_by_id=current_user.id,
    )
    db.add(event)
    db.flush()

    for user_id in participant_ids:
        db.add(EventParticipant(event_id=event.id, user_id=user_id))

    db.commit()
    loaded = _load_event_or_404(db, event.id)
    return serialize_event(loaded, {})


def get_event_detail(
    db: Session, event_id: UUID, current_user: User
) -> EventDetailResponse:
    """Fetch a single event with participants and linked preparation tasks."""
    event = _load_event_or_404(db, event_id)
    ensure_membership(db, event.workspace_id, current_user.id)

    tasks = db.scalars(
        select(Task)
        .options(*task_load_options())
        .where(Task.event_id == event.id)
        .order_by(Task.due_date.is_(None), Task.due_date.asc(), Task.created_at.desc())
    ).all()

    now_utc = datetime.now(UTC)
    completed_count = sum(1 for task in tasks if task.status == TaskStatus.COMPLETED)
    stats_map = {event.id: (len(tasks), completed_count)}
    base = serialize_event(event, stats_map, now_utc)
    return EventDetailResponse(
        **base.model_dump(),
        tasks=[serialize_task(task, now_utc) for task in tasks],
    )


def update_event(
    db: Session, event_id: UUID, current_user: User, payload: EventUpdateRequest
) -> EventResponse:
    """Partially update an event, validating schedule and participant membership."""
    event = _load_event_or_404(db, event_id)
    ensure_membership(db, event.workspace_id, current_user.id)

    fields = payload.model_fields_set

    if "title" in fields:
        if payload.title is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Event title cannot be empty.",
            )
        event.title = payload.title

    if "description" in fields:
        event.description = payload.description

    if "timezone" in fields:
        if payload.timezone is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Timezone cannot be empty.",
            )
        event.timezone = payload.timezone

    if "location_or_url" in fields:
        event.location_or_url = payload.location_or_url

    new_starts = (
        payload.starts_at
        if "starts_at" in fields and payload.starts_at is not None
        else ensure_utc(event.starts_at)
    )
    new_ends = (
        payload.ends_at
        if "ends_at" in fields and payload.ends_at is not None
        else ensure_utc(event.ends_at)
    )
    if new_starts is None or new_ends is None or new_ends <= new_starts:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Event end time must be after start time.",
        )
    event.starts_at = new_starts
    event.ends_at = new_ends

    if "participant_ids" in fields:
        if payload.participant_ids is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="participant_ids cannot be null.",
            )
        participant_ids = validate_workspace_user_ids(
            db,
            event.workspace_id,
            payload.participant_ids,
            label="Event participants",
        )
        event.participants.clear()
        db.flush()
        for user_id in participant_ids:
            event.participants.append(
                EventParticipant(event_id=event.id, user_id=user_id)
            )

    db.add(event)
    db.commit()

    refreshed = _load_event_or_404(db, event.id)
    stats_map = event_task_stats_map(db, [refreshed.id])
    return serialize_event(refreshed, stats_map)


def delete_event(db: Session, event_id: UUID, current_user: User) -> None:
    """Delete an event while retaining and unlinking its preparation tasks."""
    event = _load_event_or_404(db, event_id)
    ensure_membership(db, event.workspace_id, current_user.id)

    # Explicitly unlink tasks and notes so SQLite and PostgreSQL behave identically.
    db.execute(
        update(Task).where(Task.event_id == event.id).values(event_id=None)
    )
    db.execute(
        update(Note).where(Note.event_id == event.id).values(event_id=None)
    )
    db.delete(event)
    db.commit()
