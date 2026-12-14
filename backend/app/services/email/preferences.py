from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.user_email_preference import UserEmailPreference

EMAIL_CATEGORY_FIELD_MAP = {
    "workspace": "workspace_emails",
    "task": "task_emails",
    "project": "project_emails",
    "calendar": "calendar_emails",
}


def get_or_create_email_preferences(
    db: Session, user_id: UUID
) -> UserEmailPreference:
    """Return a user's email preference record, creating defaults on first read."""
    prefs = db.scalar(
        select(UserEmailPreference).where(UserEmailPreference.user_id == user_id)
    )
    if prefs is not None:
        return prefs

    prefs = UserEmailPreference(user_id=user_id)
    db.add(prefs)
    db.commit()
    db.refresh(prefs)
    return prefs


def is_email_category_enabled(
    db: Session, user_id: UUID | None, category: str | None
) -> bool:
    """Return True unless user explicitly disabled a non-security notification category."""
    if category is None or category == "security" or user_id is None:
        return True
    field_name = EMAIL_CATEGORY_FIELD_MAP.get(category)
    if field_name is None:
        return True

    prefs = db.scalar(
        select(UserEmailPreference).where(UserEmailPreference.user_id == user_id)
    )
    if prefs is None:
        return True
    return bool(getattr(prefs, field_name, True))


def update_email_preferences(
    db: Session,
    user_id: UUID,
    *,
    workspace_emails: bool | None = None,
    task_emails: bool | None = None,
    project_emails: bool | None = None,
    calendar_emails: bool | None = None,
) -> UserEmailPreference:
    """Update non-critical notification category preferences for the current user."""
    prefs = get_or_create_email_preferences(db, user_id)
    if workspace_emails is not None:
        prefs.workspace_emails = workspace_emails
    if task_emails is not None:
        prefs.task_emails = task_emails
    if project_emails is not None:
        prefs.project_emails = project_emails
    if calendar_emails is not None:
        prefs.calendar_emails = calendar_emails
    prefs.updated_at = datetime.now(UTC)
    db.add(prefs)
    db.commit()
    db.refresh(prefs)
    return prefs
