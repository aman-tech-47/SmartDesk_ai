from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime, time, timedelta
import logging
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.core.config import Settings, get_settings
from app.models.event import Event, EventParticipant
from app.models.notification import NotificationType
from app.models.project import Project, ProjectMember, ProjectStatus
from app.models.reminder_dispatch import ReminderDispatch
from app.models.task import Task, TaskStatus
from app.models.user import User
from app.models.workspace import Workspace, WorkspaceMember
from app.services.email.formatting import (
    ensure_utc_dt,
    format_date_label,
    format_datetime_label,
    format_event_schedule,
)
from app.services.email.service import EmailService
from app.services.notification_service import (
    authorized_email_recipient_ids,
    notify_users,
)

logger = logging.getLogger("smartdesk.email.scheduler")


def _get_or_create_reminder_dispatch(
    db: Session,
    *,
    entity_type: str,
    entity_id: UUID,
    reminder_kind: str,
    target_timestamp: datetime,
    now: datetime,
) -> ReminderDispatch:
    """Return the durable dispatch row for one reminder target."""
    target_utc = ensure_utc_dt(target_timestamp)
    assert target_utc is not None
    conditions = (
        ReminderDispatch.entity_type == entity_type,
        ReminderDispatch.entity_id == entity_id,
        ReminderDispatch.reminder_kind == reminder_kind,
        ReminderDispatch.target_timestamp == target_utc,
    )
    existing = db.scalar(select(ReminderDispatch).where(*conditions))
    if existing is not None:
        return existing

    dispatch = ReminderDispatch(
        entity_type=entity_type,
        entity_id=entity_id,
        reminder_kind=reminder_kind,
        target_timestamp=target_utc,
        sent_at=now,
    )
    db.add(dispatch)
    try:
        db.commit()
        db.refresh(dispatch)
        return dispatch
    except IntegrityError:
        db.rollback()
        existing = db.scalar(select(ReminderDispatch).where(*conditions))
        assert existing is not None
        return existing


def _mark_reminder_channel_complete(
    db: Session,
    dispatch_id: UUID,
    *,
    channel: str,
    now: datetime,
) -> None:
    """Persist completion for one reminder delivery channel."""
    try:
        fresh = db.get(ReminderDispatch, dispatch_id)
        if fresh is None:
            return
        field = f"{channel}_completed_at"
        if getattr(fresh, field) is None:
            setattr(fresh, field, now)
            db.add(fresh)
            db.commit()
    except Exception:
        db.rollback()
        logger.exception(
            "Failed to record reminder %s completion for %s; retrying safely.",
            channel,
            dispatch_id,
        )


def _deliver_reminder_notifications(
    db: Session,
    dispatch: ReminderDispatch,
    *,
    now: datetime,
    context: str,
    **notification_kwargs,
) -> None:
    """Create in-app reminders independently and mark that channel complete."""
    if dispatch.notification_completed_at is not None:
        return
    dispatch_id = dispatch.id
    try:
        notify_users(db, **notification_kwargs)
        fresh = db.get(ReminderDispatch, dispatch_id)
        if fresh is not None and fresh.notification_completed_at is None:
            fresh.notification_completed_at = now
            db.add(fresh)
        db.commit()
    except Exception:
        db.rollback()
        logger.exception(
            "Failed to create in-app reminder notifications for %s; "
            "will retry on a later tick and continue with email delivery.",
            context,
        )


def _safe_enqueue_reminder_email(
    db: Session,
    *,
    context: str,
    enqueue: Callable[[], object],
) -> tuple[bool, bool]:
    """Attempt one recipient enqueue; return (succeeded, newly_queued)."""
    try:
        result = enqueue()
        return True, result is not None
    except Exception:
        db.rollback()
        logger.exception(
            "Failed to enqueue reminder email for %s; will retry on a later tick.",
            context,
        )
        return False, False


def _workspace_names_map(db: Session, workspace_ids: set[UUID]) -> dict[UUID, str]:
    if not workspace_ids:
        return {}
    rows = db.execute(
        select(Workspace.id, Workspace.name).where(Workspace.id.in_(workspace_ids))
    ).all()
    return {ws_id: name for ws_id, name in rows}


def _active_workspace_members_map(
    db: Session, workspace_ids: set[UUID]
) -> dict[UUID, set[UUID]]:
    """Map each workspace to its active user IDs for in-app reminder rules."""
    if not workspace_ids:
        return {}
    rows = db.execute(
        select(WorkspaceMember.workspace_id, WorkspaceMember.user_id)
        .join(User, User.id == WorkspaceMember.user_id)
        .where(
            WorkspaceMember.workspace_id.in_(workspace_ids),
            User.is_active.is_(True),
        )
    ).all()
    result: dict[UUID, set[UUID]] = {}
    for ws_id, user_id in rows:
        result.setdefault(ws_id, set()).add(user_id)
    return result


def run_scheduled_reminders(
    db: Session,
    settings: Settings | None = None,
    *,
    now: datetime | None = None,
) -> int:
    """Enqueue due task, project, overdue, and event reminders without duplicates."""
    active_settings = settings or get_settings()
    current = ensure_utc_dt(now) or datetime.now(UTC)
    email_service = EmailService(settings=active_settings)
    queued_count = 0

    task_window_end = current + timedelta(minutes=active_settings.TASK_REMINDER_MINUTES)
    project_window_end = current + timedelta(hours=active_settings.PROJECT_REMINDER_HOURS)
    event_window_end = current + timedelta(minutes=active_settings.EVENT_REMINDER_MINUTES)

    # 1. Task deadline reminders & overdue alerts
    open_tasks = db.scalars(
        select(Task)
        .options(selectinload(Task.assignee), selectinload(Task.created_by))
        .where(
            Task.due_date.is_not(None),
            Task.status != TaskStatus.COMPLETED,
            Task.archived_at.is_(None),
        )
    ).all()

    ws_ids: set[UUID] = {t.workspace_id for t in open_tasks}

    # 2. Project deadline reminders
    open_projects = db.scalars(
        select(Project)
        .options(
            selectinload(Project.members).selectinload(ProjectMember.user),
            selectinload(Project.created_by),
        )
        .where(
            Project.due_date.is_not(None),
            Project.archived_at.is_(None),
            Project.status.in_([ProjectStatus.PLANNED, ProjectStatus.ACTIVE]),
        )
    ).all()
    ws_ids.update(p.workspace_id for p in open_projects)

    # 3. Upcoming event reminders
    upcoming_events = db.scalars(
        select(Event)
        .options(
            selectinload(Event.participants).selectinload(EventParticipant.user),
            selectinload(Event.created_by),
        )
        .where(
            Event.starts_at > current,
            Event.starts_at <= event_window_end,
            Event.archived_at.is_(None),
        )
    ).all()
    ws_ids.update(e.workspace_id for e in upcoming_events)

    workspace_names = _workspace_names_map(db, ws_ids)
    active_members_by_ws = _active_workspace_members_map(db, ws_ids)

    for task in open_tasks:
        due_utc = ensure_utc_dt(task.due_date)
        if due_utc is None:
            continue
        ws_name = workspace_names.get(task.workspace_id, "Workspace")
        due_label = format_datetime_label(due_utc) or ""
        eligible_ids = authorized_email_recipient_ids(
            db,
            task.workspace_id,
            [task.assignee_id, task.created_by_id],
            task_notification=True,
        )
        recipient = None
        if eligible_ids:
            recipient_id = eligible_ids[0]
            if task.assignee is not None and task.assignee.id == recipient_id:
                recipient = task.assignee
            elif task.created_by is not None and task.created_by.id == recipient_id:
                recipient = task.created_by
            else:
                recipient = db.get(User, recipient_id)
        if recipient is None:
            continue

        if due_utc <= current:
            dispatch = _get_or_create_reminder_dispatch(
                db,
                entity_type="task",
                entity_id=task.id,
                reminder_kind="task_overdue",
                target_timestamp=due_utc,
                now=current,
            )
            ws_members = active_members_by_ws.get(task.workspace_id, set())
            notification_recipient_id = None
            if task.assignee_id is not None and task.assignee_id in ws_members:
                notification_recipient_id = task.assignee_id
            elif task.created_by_id is not None and task.created_by_id in ws_members:
                notification_recipient_id = task.created_by_id
            if notification_recipient_id is not None:
                _deliver_reminder_notifications(
                    db,
                    dispatch,
                    now=current,
                    context=f"task overdue {task.id}",
                    workspace_id=task.workspace_id,
                    user_ids=[notification_recipient_id],
                    notification_type=NotificationType.TASK_OVERDUE,
                    title=f"Task overdue: {task.title}",
                    message=(
                        f"Task \"{task.title}\" is overdue (due {due_label})."
                    ),
                    related_entity_type="task",
                    related_entity_id=str(task.id),
                    dedupe_key_prefix=(
                        f"task-overdue:{task.id}:{due_utc.isoformat()}"
                    ),
                )
            if dispatch.email_completed_at is None:
                ok, queued = _safe_enqueue_reminder_email(
                    db,
                    context=f"task overdue {task.id}",
                    enqueue=lambda: email_service.enqueue_email(
                        db,
                        recipient=recipient.email,
                        rendered=email_service.build_task_overdue_email(
                            recipient_name=recipient.full_name,
                            task_id=str(task.id),
                            task_title=task.title,
                            due_date_label=due_label,
                            workspace_name=ws_name,
                        ),
                        category="task",
                        user_id=recipient.id,
                        idempotency_key=(
                            f"task-overdue:{task.id}:{due_utc.isoformat()}:"
                            f"{recipient.id}"
                        ),
                    ),
                )
                if queued:
                    queued_count += 1
                if ok:
                    _mark_reminder_channel_complete(
                        db,
                        dispatch.id,
                        channel="email",
                        now=current,
                    )
        elif current < due_utc <= task_window_end:
            dispatch = _get_or_create_reminder_dispatch(
                db,
                entity_type="task",
                entity_id=task.id,
                reminder_kind="task_due_soon",
                target_timestamp=due_utc,
                now=current,
            )
            ws_members = active_members_by_ws.get(task.workspace_id, set())
            notification_recipient_id = None
            if task.assignee_id is not None and task.assignee_id in ws_members:
                notification_recipient_id = task.assignee_id
            elif task.created_by_id is not None and task.created_by_id in ws_members:
                notification_recipient_id = task.created_by_id
            if notification_recipient_id is not None:
                _deliver_reminder_notifications(
                    db,
                    dispatch,
                    now=current,
                    context=f"task due soon {task.id}",
                    workspace_id=task.workspace_id,
                    user_ids=[notification_recipient_id],
                    notification_type=NotificationType.TASK_DUE_SOON,
                    title=f"Task due soon: {task.title}",
                    message=f"Task \"{task.title}\" is due {due_label}.",
                    related_entity_type="task",
                    related_entity_id=str(task.id),
                    dedupe_key_prefix=(
                        f"task-reminder:{task.id}:{due_utc.isoformat()}"
                    ),
                )
            if dispatch.email_completed_at is None:
                ok, queued = _safe_enqueue_reminder_email(
                    db,
                    context=f"task due soon {task.id}",
                    enqueue=lambda: email_service.enqueue_email(
                        db,
                        recipient=recipient.email,
                        rendered=email_service.build_task_reminder_email(
                            recipient_name=recipient.full_name,
                            task_id=str(task.id),
                            task_title=task.title,
                            due_date_label=due_label,
                            workspace_name=ws_name,
                        ),
                        category="task",
                        user_id=recipient.id,
                        idempotency_key=(
                            f"task-reminder:{task.id}:{due_utc.isoformat()}:"
                            f"{recipient.id}"
                        ),
                    ),
                )
                if queued:
                    queued_count += 1
                if ok:
                    _mark_reminder_channel_complete(
                        db,
                        dispatch.id,
                        channel="email",
                        now=current,
                    )

    for project in open_projects:
        if project.due_date is None:
            continue
        target_dt = datetime.combine(project.due_date, time.min, tzinfo=UTC)
        if not (current < target_dt <= project_window_end):
            continue
        dispatch = _get_or_create_reminder_dispatch(
            db,
            entity_type="project",
            entity_id=project.id,
            reminder_kind="project_due_soon",
            target_timestamp=target_dt,
            now=current,
        )

        ws_name = workspace_names.get(project.workspace_id, "Workspace")
        due_label = format_date_label(project.due_date) or ""
        ws_members = active_members_by_ws.get(project.workspace_id, set())
        project_notification_ids: list[UUID] = []
        if project.created_by_id in ws_members:
            project_notification_ids.append(project.created_by_id)
        for member in project.members:
            if member.user_id in ws_members:
                project_notification_ids.append(member.user_id)
        if project_notification_ids:
            _deliver_reminder_notifications(
                db,
                dispatch,
                now=current,
                context=f"project due soon {project.id}",
                workspace_id=project.workspace_id,
                user_ids=project_notification_ids,
                notification_type=NotificationType.PROJECT_DUE_SOON,
                title=f"Project due soon: {project.name}",
                message=f"Project \"{project.name}\" is due {due_label}.",
                related_entity_type="project",
                related_entity_id=str(project.id),
                dedupe_key_prefix=(
                    f"project-reminder:{project.id}:{target_dt.isoformat()}"
                ),
            )
        if dispatch.email_completed_at is None:
            recipients: dict[UUID, User] = {}
            if project.created_by is not None and project.created_by.is_active:
                recipients[project.created_by.id] = project.created_by
            for member in project.members:
                if member.user is not None and member.user.is_active:
                    recipients[member.user.id] = member.user
            allowed_ids = set(
                authorized_email_recipient_ids(
                    db, project.workspace_id, list(recipients.keys())
                )
            )
            recipients = {
                uid: user
                for uid, user in recipients.items()
                if uid in allowed_ids
            }

            all_ok = True
            for uid, recipient_user in recipients.items():
                ok, queued = _safe_enqueue_reminder_email(
                    db,
                    context=f"project due soon {project.id}:{uid}",
                    enqueue=lambda uid=uid, recipient_user=recipient_user: (
                        email_service.enqueue_email(
                            db,
                            recipient=recipient_user.email,
                            rendered=email_service.build_project_reminder_email(
                                recipient_name=recipient_user.full_name,
                                project_id=str(project.id),
                                project_name=project.name,
                                due_date_label=due_label,
                                workspace_name=ws_name,
                            ),
                            category="project",
                            user_id=uid,
                            idempotency_key=(
                                f"project-reminder:{project.id}:"
                                f"{target_dt.isoformat()}:{uid}"
                            ),
                        )
                    ),
                )
                if queued:
                    queued_count += 1
                if not ok:
                    all_ok = False
            if all_ok:
                _mark_reminder_channel_complete(
                    db,
                    dispatch.id,
                    channel="email",
                    now=current,
                )

    for event in upcoming_events:
        starts_utc = ensure_utc_dt(event.starts_at)
        if starts_utc is None or not (current < starts_utc <= event_window_end):
            continue
        dispatch = _get_or_create_reminder_dispatch(
            db,
            entity_type="event",
            entity_id=event.id,
            reminder_kind="event_starting_soon",
            target_timestamp=starts_utc,
            now=current,
        )

        ws_name = workspace_names.get(event.workspace_id, "Workspace")
        date_label, time_label = format_event_schedule(
            event.starts_at, event.ends_at, event.timezone
        )
        ws_members = active_members_by_ws.get(event.workspace_id, set())
        event_notification_ids = [
            participant.user_id
            for participant in event.participants
            if participant.user_id in ws_members
        ]
        if event_notification_ids:
            _deliver_reminder_notifications(
                db,
                dispatch,
                now=current,
                context=f"event reminder {event.id}",
                workspace_id=event.workspace_id,
                user_ids=event_notification_ids,
                notification_type=NotificationType.EVENT_REMINDER,
                title=f"Event reminder: {event.title}",
                message=(
                    f"Event \"{event.title}\" starts {date_label} at {time_label}."
                ),
                related_entity_type="event",
                related_entity_id=str(event.id),
                dedupe_key_prefix=(
                    f"event-reminder:{event.id}:{starts_utc.isoformat()}"
                ),
            )
        if dispatch.email_completed_at is None:
            recipients = {}
            if event.created_by is not None and event.created_by.is_active:
                recipients[event.created_by.id] = event.created_by
            for participant in event.participants:
                if participant.user is not None and participant.user.is_active:
                    recipients[participant.user.id] = participant.user
            allowed_ids = set(
                authorized_email_recipient_ids(
                    db, event.workspace_id, list(recipients.keys())
                )
            )
            recipients = {
                uid: user
                for uid, user in recipients.items()
                if uid in allowed_ids
            }

            all_ok = True
            for uid, recipient_user in recipients.items():
                ok, queued = _safe_enqueue_reminder_email(
                    db,
                    context=f"event reminder {event.id}:{uid}",
                    enqueue=lambda uid=uid, recipient_user=recipient_user: (
                        email_service.enqueue_email(
                            db,
                            recipient=recipient_user.email,
                            rendered=email_service.build_event_reminder_email(
                                recipient_name=recipient_user.full_name,
                                event_id=str(event.id),
                                event_title=event.title,
                                event_date=date_label,
                                event_time=time_label,
                                location_or_url=event.location_or_url,
                                workspace_name=ws_name,
                            ),
                            category="calendar",
                            user_id=uid,
                            idempotency_key=(
                                f"event-reminder:{event.id}:"
                                f"{starts_utc.isoformat()}:{uid}"
                            ),
                        )
                    ),
                )
                if queued:
                    queued_count += 1
                if not ok:
                    all_ok = False
            if all_ok:
                _mark_reminder_channel_complete(
                    db,
                    dispatch.id,
                    channel="email",
                    now=current,
                )

    if queued_count:
        logger.info("Scheduled %s reminder email(s).", queued_count)
    return queued_count
