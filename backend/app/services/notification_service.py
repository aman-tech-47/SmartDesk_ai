from collections.abc import Iterable
from datetime import UTC, datetime
from math import ceil
from uuid import UUID, uuid4

from fastapi import HTTPException, status
from sqlalchemy import func, insert, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.notification import Notification, NotificationType
from app.models.user import User
from app.models.workspace import WorkspaceMember, WorkspaceRole
from app.schemas.notification import (
    MarkAllReadResponse,
    NotificationListResponse,
    NotificationResponse,
)
from app.services.authorization import ensure_membership

TASK_NOTIFICATION_TYPES = frozenset(
    {
        NotificationType.TASK_ASSIGNED,
        NotificationType.TASK_COMPLETED,
        NotificationType.TASK_DUE_SOON,
        NotificationType.TASK_OVERDUE,
        NotificationType.TASK_REOPENED,
        NotificationType.TASK_PRIORITY_CHANGED,
        NotificationType.TASK_DUE_DATE_CHANGED,
        NotificationType.TASK_COMMENT_ADDED,
        NotificationType.TASK_DEPENDENCY_COMPLETED,
        NotificationType.TASK_CHECKLIST_UPDATED,
    }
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
    dedupe_key: str | None = None,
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
        dedupe_key=dedupe_key,
    )
    db.add(notification)
    return notification


def _add_notification_with_dedupe(
    db: Session,
    *,
    user_id: UUID,
    workspace_id: UUID,
    notification_type: NotificationType,
    title: str,
    message: str,
    related_entity_type: str | None,
    related_entity_id: str | None,
    dedupe_key: str,
) -> Notification | None:
    """Insert one deduplicated notification and ignore unique-key collisions."""
    existing_id = db.scalar(
        select(Notification.id).where(Notification.dedupe_key == dedupe_key)
    )
    if existing_id is not None:
        return None

    notification_id = uuid4()
    try:
        with db.begin_nested():
            db.execute(
                insert(Notification).values(
                    id=notification_id,
                    user_id=user_id,
                    workspace_id=workspace_id,
                    type=notification_type,
                    title=title[:200],
                    message=message[:500],
                    related_entity_type=related_entity_type,
                    related_entity_id=related_entity_id,
                    dedupe_key=dedupe_key,
                    is_read=False,
                    created_at=datetime.now(UTC),
                )
            )
    except IntegrityError:
        if db.scalar(
            select(Notification.id).where(Notification.dedupe_key == dedupe_key)
        ) is not None:
            return None
        raise

    return db.get(Notification, notification_id)


def active_workspace_member_ids(
    db: Session, workspace_id: UUID, roles: Iterable[WorkspaceRole] | None = None
) -> list[UUID]:
    """Return active user IDs that currently belong to the workspace."""
    query = (
        select(WorkspaceMember.user_id)
        .join(User, User.id == WorkspaceMember.user_id)
        .where(
            WorkspaceMember.workspace_id == workspace_id,
            User.is_active.is_(True),
        )
        .order_by(WorkspaceMember.created_at.asc())
    )
    if roles is not None:
        query = query.where(WorkspaceMember.role.in_(list(roles)))
    return list(db.scalars(query).all())


def authorized_email_recipient_ids(
    db: Session,
    workspace_id: UUID,
    user_ids: Iterable[UUID | None],
    *,
    task_notification: bool = False,
    allow_non_member: bool = False,
) -> list[UUID]:
    """Return recipients allowed to get an email for a workspace event.

    Every recipient must be an active user. Workspace notifications also
    require a current workspace membership, and task notifications exclude
    Viewers even when an old task assignment still references them.
    Membership-removal and invitation emails can pass allow_non_member=True.
    """
    unique_ids = [
        uid for uid in dict.fromkeys(user_ids) if uid is not None
    ]
    if not unique_ids:
        return []

    if allow_non_member:
        active_ids = set(
            db.scalars(
                select(User.id).where(
                    User.id.in_(unique_ids), User.is_active.is_(True)
                )
            ).all()
        )
        return [uid for uid in unique_ids if uid in active_ids]

    query = (
        select(WorkspaceMember.user_id, WorkspaceMember.role)
        .join(User, User.id == WorkspaceMember.user_id)
        .where(
            WorkspaceMember.workspace_id == workspace_id,
            WorkspaceMember.user_id.in_(unique_ids),
            User.is_active.is_(True),
        )
    )
    roles = {user_id: role for user_id, role in db.execute(query).all()}
    return [
        uid
        for uid in unique_ids
        if uid in roles
        and not (task_notification and roles[uid] == WorkspaceRole.VIEWER)
    ]


def notify_users(
    db: Session,
    *,
    workspace_id: UUID,
    user_ids: Iterable[UUID],
    notification_type: NotificationType,
    title: str,
    message: str,
    related_entity_type: str | None = None,
    related_entity_id: str | None = None,
    exclude_user_ids: Iterable[UUID] = (),
    require_membership: bool = True,
    dedupe_key_prefix: str | None = None,
) -> list[Notification]:
    """Create notifications for eligible recipients inside the current transaction.

    Applies the shared rules: exclude the actor and duplicate recipients,
    require active users, require current workspace membership unless the
    recipient is an invited user, and skip already generated dedupe keys.
    """
    excluded = set(exclude_user_ids)
    unique_ids = list(
        dict.fromkeys(uid for uid in user_ids if uid is not None and uid not in excluded)
    )
    if not unique_ids:
        return []

    users = {
        user.id: user
        for user in db.scalars(
            select(User).where(User.id.in_(unique_ids), User.is_active.is_(True))
        ).all()
    }
    member_roles: dict[UUID, WorkspaceRole] = {}
    if require_membership:
        member_roles = {
            user_id: role
            for user_id, role in db.execute(
                select(WorkspaceMember.user_id, WorkspaceMember.role).where(
                    WorkspaceMember.workspace_id == workspace_id,
                    WorkspaceMember.user_id.in_(unique_ids),
                )
            ).all()
        }

    created: list[Notification] = []
    for uid in unique_ids:
        user = users.get(uid)
        if user is None or not user.is_active:
            continue
        if require_membership and uid not in member_roles:
            continue
        if (
            notification_type in TASK_NOTIFICATION_TYPES
            and member_roles.get(uid) == WorkspaceRole.VIEWER
        ):
            continue
        dedupe_key = f"{dedupe_key_prefix}:{uid}" if dedupe_key_prefix else None
        if dedupe_key:
            notification = _add_notification_with_dedupe(
                db,
                user_id=uid,
                workspace_id=workspace_id,
                notification_type=notification_type,
                title=title,
                message=message,
                related_entity_type=related_entity_type,
                related_entity_id=related_entity_id,
                dedupe_key=dedupe_key,
            )
            if notification is not None:
                created.append(notification)
            continue
        created.append(
            add_notification(
                db,
                user_id=uid,
                workspace_id=workspace_id,
                notification_type=notification_type,
                title=title,
                message=message,
                related_entity_type=related_entity_type,
                related_entity_id=related_entity_id,
                dedupe_key=None,
            )
        )
    return created


def notify_workspace_members(
    db: Session,
    *,
    workspace_id: UUID,
    notification_type: NotificationType,
    title: str,
    message: str,
    roles: Iterable[WorkspaceRole] | None = None,
    related_entity_type: str | None = None,
    related_entity_id: str | None = None,
    exclude_user_ids: Iterable[UUID] = (),
    dedupe_key_prefix: str | None = None,
) -> list[Notification]:
    """Notify active workspace members, optionally limited to selected roles."""
    if roles is not None:
        recipients = active_workspace_member_ids(db, workspace_id, roles=roles)
    else:
        recipients = active_workspace_member_ids(db, workspace_id)
    return notify_users(
        db,
        workspace_id=workspace_id,
        user_ids=recipients,
        notification_type=notification_type,
        title=title,
        message=message,
        related_entity_type=related_entity_type,
        related_entity_id=related_entity_id,
        exclude_user_ids=exclude_user_ids,
        dedupe_key_prefix=dedupe_key_prefix,
    )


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
    if workspace_id is not None:
        ensure_membership(db, workspace_id, current_user.id)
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
    """Mark one notification as read; missing and foreign IDs share a 404."""
    notification = db.scalar(
        select(Notification).where(
            Notification.id == notification_id,
            Notification.user_id == current_user.id,
        )
    )
    if notification is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Notification not found.",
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
    if workspace_id is not None:
        ensure_membership(db, workspace_id, current_user.id)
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
