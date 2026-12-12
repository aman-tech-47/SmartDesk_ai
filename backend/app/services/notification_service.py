from datetime import UTC, datetime
from math import ceil
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.models.notification import Notification, NotificationType
from app.models.user import User
from app.schemas.notification import (
    MarkAllReadResponse,
    NotificationListResponse,
    NotificationResponse,
)


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def serialize_notification(item: Notification) -> NotificationResponse:
    """Convert an ORM Notification into a NotificationResponse."""
    return NotificationResponse(
        id=item.id,
        user_id=item.user_id,
        workspace_id=item.workspace_id,
        type=item.type,
        title=item.title,
        message=item.message,
        related_entity_type=item.related_entity_type,
        related_entity_id=item.related_entity_id,
        is_read=item.is_read,
        created_at=_ensure_utc(item.created_at),
    )


def add_notification(
    db: Session,
    *,
    user_id: UUID,
    workspace_id: UUID,
    notification_type: NotificationType,
    title: str,
    message: str,
    related_entity_type: str | None = None,
    related_entity_id: str | None = None,
) -> Notification:
    """Queue an in-app notification in the current DB transaction."""
    notification = Notification(
        user_id=user_id,
        workspace_id=workspace_id,
        type=notification_type,
        title=title[:200],
        message=message[:500],
        related_entity_type=related_entity_type,
        related_entity_id=related_entity_id,
    )
    db.add(notification)
    return notification


def list_notifications(
    db: Session,
    current_user: User,
    *,
    workspace_id: UUID | None = None,
    unread_only: bool = False,
    page: int = 1,
    page_size: int = 20,
) -> NotificationListResponse:
    """List paginated notifications and total unread count for the signed-in user."""
    base_conditions = [Notification.user_id == current_user.id]
    if workspace_id is not None:
        base_conditions.append(Notification.workspace_id == workspace_id)

    unread_count = (
        db.scalar(
            select(func.count(Notification.id)).where(
                *base_conditions, Notification.is_read.is_(False)
            )
        )
        or 0
    )

    list_conditions = list(base_conditions)
    if unread_only:
        list_conditions.append(Notification.is_read.is_(False))

    total = db.scalar(select(func.count(Notification.id)).where(*list_conditions)) or 0
    total_pages = max(1, ceil(total / page_size)) if total > 0 else 1

    rows = db.scalars(
        select(Notification)
        .where(*list_conditions)
        .order_by(Notification.created_at.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()

    return NotificationListResponse(
        items=[serialize_notification(row) for row in rows],
        unread_count=int(unread_count),
        total=int(total),
        page=page,
        page_size=page_size,
        total_pages=total_pages,
    )


def mark_notification_read(
    db: Session, notification_id: UUID, current_user: User
) -> NotificationResponse:
    """Mark one notification as read after checking ownership."""
    notification = db.get(Notification, notification_id)
    if notification is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Notification not found.",
        )
    if notification.user_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You cannot modify another user's notification.",
        )
    if not notification.is_read:
        notification.is_read = True
        db.add(notification)
        db.commit()
        db.refresh(notification)
    return serialize_notification(notification)


def mark_all_notifications_read(
    db: Session, current_user: User, workspace_id: UUID | None = None
) -> MarkAllReadResponse:
    """Mark all unread notifications for the signed-in user as read."""
    conditions = [
        Notification.user_id == current_user.id,
        Notification.is_read.is_(False),
    ]
    if workspace_id is not None:
        conditions.append(Notification.workspace_id == workspace_id)

    result = db.execute(
        update(Notification).where(*conditions).values(is_read=True)
    )
    db.commit()
    return MarkAllReadResponse(marked_count=int(result.rowcount or 0))
