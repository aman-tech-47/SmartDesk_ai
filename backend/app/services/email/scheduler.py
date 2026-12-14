from __future__ import annotations

from datetime import UTC, datetime, time, timedelta
import logging
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.core.config import Settings, get_settings
from app.models.event import Event, EventParticipant
from app.models.project import Project, ProjectMember, ProjectStatus
from app.models.reminder_dispatch import ReminderDispatch
from app.models.task import Task, TaskStatus
from app.models.user import User
from app.models.workspace import Workspace
from app.services.email.formatting import (
    ensure_utc_dt,
    format_date_label,
    format_datetime_label,
    format_event_schedule,
)
from app.services.email.service import EmailService

logger = logging.getLogger("smartdesk.email.scheduler")


def _claim_reminder_dispatch(
    db: Session,
    *,
    entity_type: str,
    entity_id: UUID,
    reminder_kind: str,
    target_timestamp: datetime,
    now: datetime,
) -> bool:
    """Atomically record a reminder dispatch; return False if already sent."""
    target_utc = ensure_utc_dt(target_timestamp)
    assert target_utc is not None
    existing = db.scalar(
        select(ReminderDispatch.id).where(
            ReminderDispatch.entity_type == entity_type,
            ReminderDispatch.entity_id == entity_id,
            ReminderDispatch.reminder_kind == reminder_kind,
            ReminderDispatch.target_timestamp == target_utc,
        )
    )
    if existing is not None:
        return False

    db.add(
        ReminderDispatch(
            entity_type=entity_type,
            entity_id=entity_id,
            reminder_kind=reminder_kind,
            target_timestamp=target_utc,
            sent_at=now,
        )
    )
    try:
        db.commit()
        return True
    except IntegrityError:
        db.rollback()
        return False


def _workspace_names_map(db: Session, workspace_ids: set[UUID]) -> dict[UUID, str]:
    if not workspace_ids:
        return {}
    rows = db.execute(
        select(Workspace.id, Workspace.name).where(Workspace.id.in_(workspace_ids))
    ).all()
    return {ws_id: name for ws_id, name in rows}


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
        )
    ).all()
    ws_ids.update(e.workspace_id for e in upcoming_events)

    workspace_names = _workspace_names_map(db, ws_ids)

    for task in open_tasks:
        due_utc = ensure_utc_dt(task.due_date)
        if due_utc is None:
            continue
        ws_name = workspace_names.get(task.workspace_id, "Workspace")
        due_label = format_datetime_label(due_utc) or ""
        recipient = (
            task.assignee
            if task.assignee is not None and task.assignee.is_active
            else (task.created_by if task.created_by is not None and task.created_by.is_active else None)
        )
        if recipient is None:
            continue

        if due_utc <= current:
            if _claim_reminder_dispatch(
                db,
                entity_type="task",
                entity_id=task.id,
                reminder_kind="task_overdue",
                target_timestamp=due_utc,
                now=current,
            ):
                mail = email_service.build_task_overdue_email(
                    recipient_name=recipient.full_name,
                    task_id=str(task.id),
                    task_title=task.title,
                    due_date_label=due_label,
                    workspace_name=ws_name,
                )
                if (
                    email_service.enqueue_email(
                        db,
                        recipient=recipient.email,
                        rendered=mail,
                        category="task",
                        user_id=recipient.id,
                        idempotency_key=f"task-overdue:{task.id}:{due_utc.isoformat()}:{recipient.id}",
                    )
                    is not None
                ):
                    queued_count += 1
        elif current < due_utc <= task_window_end:
            if _claim_reminder_dispatch(
                db,
                entity_type="task",
                entity_id=task.id,
                reminder_kind="task_due_soon",
                target_timestamp=due_utc,
                now=current,
            ):
                mail = email_service.build_task_reminder_email(
                    recipient_name=recipient.full_name,
                    task_id=str(task.id),
                    task_title=task.title,
                    due_date_label=due_label,
                    workspace_name=ws_name,
                )
                if (
                    email_service.enqueue_email(
                        db,
                        recipient=recipient.email,
                        rendered=mail,
                        category="task",
                        user_id=recipient.id,
                        idempotency_key=f"task-reminder:{task.id}:{due_utc.isoformat()}:{recipient.id}",
                    )
                    is not None
                ):
                    queued_count += 1

    for project in open_projects:
        if project.due_date is None:
            continue
        target_dt = datetime.combine(project.due_date, time.min, tzinfo=UTC)
        if not (current < target_dt <= project_window_end):
            continue
        if not _claim_reminder_dispatch(
            db,
            entity_type="project",
            entity_id=project.id,
            reminder_kind="project_due_soon",
            target_timestamp=target_dt,
            now=current,
        ):
            continue

        ws_name = workspace_names.get(project.workspace_id, "Workspace")
        due_label = format_date_label(project.due_date) or ""
        recipients: dict[UUID, User] = {}
        if project.created_by is not None and project.created_by.is_active:
            recipients[project.created_by.id] = project.created_by
        for member in project.members:
            if member.user is not None and member.user.is_active:
                recipients[member.user.id] = member.user

        for uid, recipient_user in recipients.items():
            mail = email_service.build_project_reminder_email(
                recipient_name=recipient_user.full_name,
                project_id=str(project.id),
                project_name=project.name,
                due_date_label=due_label,
                workspace_name=ws_name,
            )
            if (
                email_service.enqueue_email(
                    db,
                    recipient=recipient_user.email,
                    rendered=mail,
                    category="project",
                    user_id=uid,
                    idempotency_key=f"project-reminder:{project.id}:{target_dt.isoformat()}:{uid}",
                )
                is not None
            ):
                queued_count += 1

    for event in upcoming_events:
        starts_utc = ensure_utc_dt(event.starts_at)
        if starts_utc is None or not (current < starts_utc <= event_window_end):
            continue
        if not _claim_reminder_dispatch(
            db,
            entity_type="event",
            entity_id=event.id,
            reminder_kind="event_starting_soon",
            target_timestamp=starts_utc,
            now=current,
        ):
            continue

        ws_name = workspace_names.get(event.workspace_id, "Workspace")
        date_label, time_label = format_event_schedule(
            event.starts_at, event.ends_at, event.timezone
        )
        recipients = {}
        if event.created_by is not None and event.created_by.is_active:
            recipients[event.created_by.id] = event.created_by
        for participant in event.participants:
            if participant.user is not None and participant.user.is_active:
                recipients[participant.user.id] = participant.user

        for uid, recipient_user in recipients.items():
            mail = email_service.build_event_reminder_email(
                recipient_name=recipient_user.full_name,
                event_id=str(event.id),
                event_title=event.title,
                event_date=date_label,
                event_time=time_label,
                location_or_url=event.location_or_url,
                workspace_name=ws_name,
            )
            if (
                email_service.enqueue_email(
                    db,
                    recipient=recipient_user.email,
                    rendered=mail,
                    category="calendar",
                    user_id=uid,
                    idempotency_key=f"event-reminder:{event.id}:{starts_utc.isoformat()}:{uid}",
                )
                is not None
            ):
                queued_count += 1

    if queued_count:
        logger.info("Scheduled %s reminder email(s).", queued_count)
    return queued_count
