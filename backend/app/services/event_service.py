from datetime import UTC, datetime
from math import ceil
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import case, func, or_, select, update
from sqlalchemy.orm import Session, selectinload

from app.core.permissions import Capability
from app.models.event import Event, EventParticipant
from app.models.note import Note
from app.models.notification import NotificationType
from app.models.project import Project
from app.models.task import Task, TaskStatus
from app.models.user import User
from app.models.workspace import Workspace, WorkspaceMember, WorkspaceRole
from app.schemas.event import (
    EventCreateRequest,
    EventDetailResponse,
    EventListResponse,
    EventResponse,
    EventTimeFilter,
    EventUpdateRequest,
)
from app.services.audit_service import record_audit
from app.services.authorization import ensure_membership, ensure_workspace_capability
from app.services.email import EmailService
from app.services.email.formatting import format_event_schedule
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


def event_task_stats_map(
    db: Session,
    event_ids: list[UUID],
    *,
    workspace_id: UUID | None = None,
) -> dict[UUID, tuple[int, int]]:
    """Return {event_id: (total_tasks, completed_tasks)} in one aggregated query."""
    if not event_ids:
        return {}
    conditions = [
        Task.event_id.in_(event_ids),
        Task.archived_at.is_(None),
    ]
    if workspace_id is not None:
        conditions.append(Task.workspace_id == workspace_id)
    rows = db.execute(
        select(
            Task.event_id,
            func.count(Task.id),
            func.coalesce(
                func.sum(case((Task.status == TaskStatus.COMPLETED, 1), else_=0)), 0
            ),
        )
        .where(*conditions)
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
        is_archived=event.archived_at is not None,
        archived_at=ensure_utc(event.archived_at),
        created_at=ensure_utc(event.created_at) or now,
        updated_at=ensure_utc(event.updated_at) or now,
    )


def _event_load_options():
    return (
        selectinload(Event.created_by),
        selectinload(Event.participants).selectinload(EventParticipant.user),
    )


def _load_event_for_user_or_404(
    db: Session,
    event_id: UUID,
    current_user: User,
    *,
    for_update: bool = False,
) -> Event:
    """Load an event only when the user belongs to its workspace (else 404)."""
    statement = (
        select(Event)
        .join(
            WorkspaceMember,
            WorkspaceMember.workspace_id == Event.workspace_id,
        )
        .options(*_event_load_options())
        .where(
            Event.id == event_id,
            WorkspaceMember.user_id == current_user.id,
        )
    )
    if for_update:
        acquire_sqlite_write_lock(db, Event, event_id)
        statement = statement.with_for_update(of=Event).execution_options(
            populate_existing=True
        )
    event = db.scalar(statement)
    if event is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Event not found.",
        )
    return event


def list_events(
    db: Session,
    workspace_id: UUID,
    current_user: User,
    *,
    search: str | None = None,
    time_filter: EventTimeFilter = "all",
    from_date: datetime | None = None,
    to_date: datetime | None = None,
    archived: bool = False,
    page: int = 1,
    page_size: int = 20,
) -> EventListResponse:
    """List paginated events in a workspace with date/time filtering."""
    membership = ensure_membership(db, workspace_id, current_user.id)
    if archived and membership.role != WorkspaceRole.OWNER:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the workspace owner can view archived events.",
        )
    now_utc = datetime.now(UTC)
    conditions = [
        Event.workspace_id == workspace_id,
        Event.archived_at.is_not(None) if archived else Event.archived_at.is_(None),
    ]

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

    stats_map = event_task_stats_map(
        db, [event.id for event in rows], workspace_id=workspace_id
    )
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
    ensure_workspace_capability(
        db, payload.workspace_id, current_user.id, Capability.EVENT_CREATE
    )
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
    record_audit(
        db,
        workspace_id=payload.workspace_id,
        actor_id=current_user.id,
        action="event.created",
        entity_type="event",
        entity_id=str(event.id),
        summary=f'Created event "{event.title}"',
    )

    for user_id in participant_ids:
        db.add(EventParticipant(event_id=event.id, user_id=user_id))

    initial_participant_ids = [
        uid for uid in participant_ids if uid != current_user.id
    ]
    if initial_participant_ids:
        initial_participants = {
            user.id: user
            for user in db.scalars(
                select(User).where(User.id.in_(initial_participant_ids))
            ).all()
        }
        for participant_id in initial_participant_ids:
            participant = initial_participants.get(participant_id)
            participant_name = (
                participant.full_name if participant is not None else "a member"
            )
            record_audit(
                db,
                workspace_id=payload.workspace_id,
                actor_id=current_user.id,
                action="event.participant_added",
                entity_type="event",
                entity_id=str(event.id),
                summary=(
                    f'Added {participant_name} to event "{event.title}"'
                ),
                details=f"Participant: {participant_name}",
            )

    notify_users(
        db,
        workspace_id=payload.workspace_id,
        user_ids=participant_ids,
        notification_type=NotificationType.EVENT_PARTICIPANT_ADDED,
        title=f"Added to event: {payload.title}",
        message=(
            f"{current_user.full_name} added you to event \"{payload.title}\"."
        ),
        related_entity_type="event",
        related_entity_id=str(event.id),
        exclude_user_ids=[current_user.id],
        dedupe_key_prefix=f"event-participant-added:{event.id}:created",
    )

    db.commit()
    loaded = _load_event_for_user_or_404(db, event.id, current_user)
    workspace = db.get(Workspace, loaded.workspace_id)
    workspace_name = workspace.name if workspace else "Workspace"
    date_label, time_label = format_event_schedule(
        loaded.starts_at, loaded.ends_at, loaded.timezone
    )
    email_service = EmailService()

    for participant in loaded.participants:
        participant_user = participant.user
        if (
            participant_user is not None
            and participant_user.is_active
            and participant_user.id != current_user.id
            and authorized_email_recipient_ids(
                db, loaded.workspace_id, [participant_user.id]
            )
        ):
            invite_mail = email_service.build_event_invitation_email(
                recipient_name=participant_user.full_name,
                event_id=str(loaded.id),
                event_title=loaded.title,
                event_date=date_label,
                event_time=time_label,
                location_or_url=loaded.location_or_url,
                organizer_name=current_user.full_name,
                workspace_name=workspace_name,
            )
            email_service.enqueue_email(
                db,
                recipient=participant_user.email,
                rendered=invite_mail,
                category="calendar",
                user_id=participant_user.id,
                idempotency_key=(
                    f"event-invitation:{loaded.id}:{participant_user.id}"
                ),
            )

    return serialize_event(loaded, {})


def get_event_detail(
    db: Session, event_id: UUID, current_user: User
) -> EventDetailResponse:
    """Fetch a single event with participants and linked preparation tasks."""
    event = _load_event_for_user_or_404(db, event_id, current_user)
    membership = ensure_membership(db, event.workspace_id, current_user.id)
    if event.archived_at is not None and membership.role != WorkspaceRole.OWNER:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the workspace owner can view archived events.",
        )

    task_conditions = [
        Task.event_id == event.id,
        Task.workspace_id == event.workspace_id,
    ]
    if event.archived_at is None:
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
    stats_map = {event.id: (len(active_tasks), completed_count)}
    base = serialize_event(event, stats_map, now_utc)
    return EventDetailResponse(
        **base.model_dump(),
        tasks=[serialize_task(task, now_utc, db=db) for task in tasks],
    )


def update_event(
    db: Session, event_id: UUID, current_user: User, payload: EventUpdateRequest
) -> EventResponse:
    """Partially update an event, validating schedule and participant membership."""
    event = _load_event_for_user_or_404(
        db, event_id, current_user, for_update=True
    )
    membership = ensure_membership(db, event.workspace_id, current_user.id)
    role = membership.role
    fields = payload.model_fields_set
    if event.archived_at is not None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Archived events cannot be modified. Restore the event first.",
        )
    if role not in (WorkspaceRole.OWNER, WorkspaceRole.ADMIN):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to modify events.",
        )
    if role == WorkspaceRole.ADMIN and (fields - {"participant_ids"}):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the workspace owner can edit event details.",
        )

    previous_updated = ensure_utc(event.updated_at)
    state_key = previous_updated.isoformat() if previous_updated else "unknown"
    previous_title = event.title
    previous_description = event.description
    previous_timezone = event.timezone
    previous_location = event.location_or_url
    previous_starts = ensure_utc(event.starts_at)
    previous_ends = ensure_utc(event.ends_at)
    previous_participant_ids = {p.user_id for p in event.participants}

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

    current_participant_ids = (
        set(participant_ids)
        if "participant_ids" in fields
        else set(previous_participant_ids)
    )
    added_notification_ids = sorted(
        current_participant_ids - previous_participant_ids - {current_user.id},
        key=str,
    )
    if added_notification_ids:
        notify_users(
            db,
            workspace_id=event.workspace_id,
            user_ids=added_notification_ids,
            notification_type=NotificationType.EVENT_PARTICIPANT_ADDED,
            title=f"Added to event: {event.title}",
            message=(
                f"{current_user.full_name} added you to event "
                f"\"{event.title}\"."
            ),
            related_entity_type="event",
            related_entity_id=str(event.id),
            exclude_user_ids=[current_user.id],
            dedupe_key_prefix=f"event-participant-added:{event.id}:{state_key}",
        )

    notification_details_changed = any(
        [
            event.title != previous_title,
            event.description != previous_description,
            event.timezone != previous_timezone,
            event.location_or_url != previous_location,
            ensure_utc(event.starts_at) != previous_starts,
            ensure_utc(event.ends_at) != previous_ends,
        ]
    )
    if notification_details_changed:
        existing_participant_ids = sorted(
            (current_participant_ids & previous_participant_ids)
            - {current_user.id},
            key=str,
        )
        if existing_participant_ids:
            notify_users(
                db,
                workspace_id=event.workspace_id,
                user_ids=existing_participant_ids,
                notification_type=NotificationType.EVENT_UPDATED,
                title=f"Event updated: {event.title}",
                message=(
                    f"{current_user.full_name} updated event "
                    f"\"{event.title}\"."
                ),
                related_entity_type="event",
                related_entity_id=str(event.id),
                exclude_user_ids=[current_user.id],
                dedupe_key_prefix=f"event-updated:{event.id}:{state_key}",
            )

    audit_changes: list[str] = []
    if event.title != previous_title:
        audit_changes.append("title")
    if event.description != previous_description:
        audit_changes.append("description")
    if event.timezone != previous_timezone:
        audit_changes.append("timezone")
    if event.location_or_url != previous_location:
        audit_changes.append("location")
    if ensure_utc(event.starts_at) != previous_starts:
        audit_changes.append("start time")
    if ensure_utc(event.ends_at) != previous_ends:
        audit_changes.append("end time")
    if current_participant_ids != previous_participant_ids:
        audit_changes.append("participants updated")
    if audit_changes:
        record_audit(
            db,
            workspace_id=event.workspace_id,
            actor_id=current_user.id,
            action="event.updated",
            entity_type="event",
            entity_id=str(event.id),
            summary=f'Updated event "{event.title}"',
            details="; ".join(audit_changes),
        )

    added_audit_participant_ids = sorted(
        current_participant_ids - previous_participant_ids, key=str
    )
    removed_audit_participant_ids = sorted(
        previous_participant_ids - current_participant_ids, key=str
    )
    changed_audit_participant_ids = (
        added_audit_participant_ids + removed_audit_participant_ids
    )
    if changed_audit_participant_ids:
        changed_participants = {
            user.id: user
            for user in db.scalars(
                select(User).where(User.id.in_(changed_audit_participant_ids))
            ).all()
        }
        for participant_id in added_audit_participant_ids:
            participant = changed_participants.get(participant_id)
            participant_name = (
                participant.full_name if participant is not None else "a member"
            )
            record_audit(
                db,
                workspace_id=event.workspace_id,
                actor_id=current_user.id,
                action="event.participant_added",
                entity_type="event",
                entity_id=str(event.id),
                summary=(
                    f'Added {participant_name} to event "{event.title}"'
                ),
                details=f"Participant: {participant_name}",
            )
        for participant_id in removed_audit_participant_ids:
            participant = changed_participants.get(participant_id)
            participant_name = (
                participant.full_name if participant is not None else "a member"
            )
            record_audit(
                db,
                workspace_id=event.workspace_id,
                actor_id=current_user.id,
                action="event.participant_removed",
                entity_type="event",
                entity_id=str(event.id),
                summary=(
                    f'Removed {participant_name} from event "{event.title}"'
                ),
                details=f"Participant: {participant_name}",
            )

    db.add(event)
    db.commit()

    refreshed = _load_event_for_user_or_404(db, event.id, current_user)
    workspace = db.get(Workspace, refreshed.workspace_id)
    workspace_name = workspace.name if workspace else "Workspace"
    date_label, time_label = format_event_schedule(
        refreshed.starts_at, refreshed.ends_at, refreshed.timezone
    )
    email_service = EmailService()

    added_participant_ids: set[UUID] = set()
    for participant in refreshed.participants:
        participant_user = participant.user
        if (
            participant_user is not None
            and participant_user.is_active
            and participant_user.id not in previous_participant_ids
            and participant_user.id != current_user.id
            and authorized_email_recipient_ids(
                db, refreshed.workspace_id, [participant_user.id]
            )
        ):
            added_participant_ids.add(participant_user.id)
            invite_mail = email_service.build_event_invitation_email(
                recipient_name=participant_user.full_name,
                event_id=str(refreshed.id),
                event_title=refreshed.title,
                event_date=date_label,
                event_time=time_label,
                location_or_url=refreshed.location_or_url,
                organizer_name=current_user.full_name,
                workspace_name=workspace_name,
            )
            email_service.enqueue_email(
                db,
                recipient=participant_user.email,
                rendered=invite_mail,
                category="calendar",
                user_id=participant_user.id,
                idempotency_key=(
                    f"event-invitation:{refreshed.id}:{state_key}:"
                    f"{participant_user.id}"
                ),
            )

    details_changed = any(
        [
            refreshed.title != previous_title,
            refreshed.description != previous_description,
            refreshed.timezone != previous_timezone,
            refreshed.location_or_url != previous_location,
            ensure_utc(refreshed.starts_at) != previous_starts,
            ensure_utc(refreshed.ends_at) != previous_ends,
        ]
    )
    if details_changed:
        update_recipients: dict[UUID, User] = {}
        excluded = {current_user.id} | added_participant_ids
        if (
            refreshed.created_by is not None
            and refreshed.created_by.is_active
            and refreshed.created_by.id not in excluded
        ):
            update_recipients[refreshed.created_by.id] = refreshed.created_by
        for participant in refreshed.participants:
            p_user = participant.user
            if p_user is not None and p_user.is_active and p_user.id not in excluded:
                update_recipients[p_user.id] = p_user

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
        for uid, recipient_user in update_recipients.items():
            upd_mail = email_service.build_event_updated_email(
                recipient_name=recipient_user.full_name,
                event_id=str(refreshed.id),
                event_title=refreshed.title,
                event_date=date_label,
                event_time=time_label,
                location_or_url=refreshed.location_or_url,
                updated_by_name=current_user.full_name,
                workspace_name=workspace_name,
            )
            email_service.enqueue_email(
                db,
                recipient=recipient_user.email,
                rendered=upd_mail,
                category="calendar",
                user_id=uid,
                idempotency_key=(
                    f"event-updated:{refreshed.id}:{state_key}:{uid}"
                ),
            )

    stats_map = event_task_stats_map(
        db, [refreshed.id], workspace_id=refreshed.workspace_id
    )
    return serialize_event(refreshed, stats_map)


def archive_event(
    db: Session, event_id: UUID, current_user: User
) -> EventResponse:
    """Archive an event and its linked preparation tasks (owner only)."""
    event = _load_event_for_user_or_404(
        db, event_id, current_user, for_update=True
    )
    ensure_workspace_capability(
        db, event.workspace_id, current_user.id, Capability.EVENT_ARCHIVE
    )
    newly_archived = False
    if event.archived_at is None:
        newly_archived = True
        archived_at = datetime.now(UTC)
        event.archived_at = archived_at
        db.execute(
            update(Task)
            .where(Task.event_id == event.id, Task.archived_at.is_(None))
            .values(archived_at=archived_at)
        )
        cancellation_recipients = {
            participant.user_id
            for participant in event.participants
            if participant.user_id != current_user.id
        }
        if event.created_by_id != current_user.id:
            cancellation_recipients.add(event.created_by_id)
        if cancellation_recipients:
            notify_users(
                db,
                workspace_id=event.workspace_id,
                user_ids=sorted(cancellation_recipients, key=str),
                notification_type=NotificationType.EVENT_CANCELLED,
                title=f"Event cancelled: {event.title}",
                message=(
                    f"{current_user.full_name} cancelled event "
                    f"\"{event.title}\"."
                ),
                related_entity_type="event",
                related_entity_id=str(event.id),
                exclude_user_ids=[current_user.id],
                dedupe_key_prefix=f"event-cancelled:{event.id}",
            )
        record_audit(
            db,
            workspace_id=event.workspace_id,
            actor_id=current_user.id,
            action="event.archived",
            entity_type="event",
            entity_id=str(event.id),
            summary=f'Archived event "{event.title}"',
        )
        db.add(event)
        db.commit()

    refreshed = _load_event_for_user_or_404(db, event.id, current_user)
    if newly_archived:
        workspace = db.get(Workspace, refreshed.workspace_id)
        workspace_name = workspace.name if workspace else "Workspace"
        date_label, time_label = format_event_schedule(
            refreshed.starts_at, refreshed.ends_at, refreshed.timezone
        )
        email_service = EmailService()
        email_recipients: dict[UUID, User] = {}
        if (
            refreshed.created_by is not None
            and refreshed.created_by.is_active
            and refreshed.created_by.id != current_user.id
        ):
            email_recipients[refreshed.created_by.id] = refreshed.created_by
        for participant in refreshed.participants:
            participant_user = participant.user
            if (
                participant_user is not None
                and participant_user.is_active
                and participant_user.id != current_user.id
            ):
                email_recipients[participant_user.id] = participant_user
        allowed_ids = set(
            authorized_email_recipient_ids(
                db, refreshed.workspace_id, list(email_recipients.keys())
            )
        )
        email_recipients = {
            uid: user for uid, user in email_recipients.items() if uid in allowed_ids
        }
        for uid, recipient_user in email_recipients.items():
            cancelled_mail = email_service.build_event_cancelled_email(
                recipient_name=recipient_user.full_name,
                event_title=refreshed.title,
                event_date=date_label,
                event_time=time_label,
                cancelled_by_name=current_user.full_name,
                workspace_name=workspace_name,
            )
            email_service.enqueue_email(
                db,
                recipient=recipient_user.email,
                rendered=cancelled_mail,
                category="calendar",
                user_id=uid,
                idempotency_key=f"event-cancelled:{refreshed.id}:{uid}",
            )

    stats = event_task_stats_map(
        db, [refreshed.id], workspace_id=refreshed.workspace_id
    )
    return serialize_event(refreshed, stats)


def restore_event(
    db: Session, event_id: UUID, current_user: User
) -> EventResponse:
    """Restore an event and linked tasks not archived by another parent (owner only)."""
    event = _load_event_for_user_or_404(
        db, event_id, current_user, for_update=True
    )
    ensure_workspace_capability(
        db, event.workspace_id, current_user.id, Capability.EVENT_ARCHIVE
    )
    if event.archived_at is not None:
        event.archived_at = None
        archived_project_ids = set(
            db.scalars(
                select(Project.id).where(Project.archived_at.is_not(None))
            ).all()
        )
        linked_tasks = db.scalars(
            select(Task).where(
                Task.event_id == event.id,
                Task.archived_at.is_not(None),
            )
        ).all()
        for task in linked_tasks:
            if task.project_id is not None and task.project_id in archived_project_ids:
                continue
            task.archived_at = None
            db.add(task)
        record_audit(
            db,
            workspace_id=event.workspace_id,
            actor_id=current_user.id,
            action="event.restored",
            entity_type="event",
            entity_id=str(event.id),
            summary=f'Restored event "{event.title}"',
        )
        db.add(event)
        db.commit()

    refreshed = _load_event_for_user_or_404(db, event.id, current_user)
    stats = event_task_stats_map(
        db, [refreshed.id], workspace_id=refreshed.workspace_id
    )
    return serialize_event(refreshed, stats)


def delete_event(db: Session, event_id: UUID, current_user: User) -> None:
    """Events can never be deleted by any role."""
    _load_event_for_user_or_404(db, event_id, current_user)
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Events cannot be deleted.",
    )
