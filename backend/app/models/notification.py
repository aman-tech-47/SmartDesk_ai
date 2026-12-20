from datetime import UTC, datetime
from enum import StrEnum
from uuid import UUID, uuid4

from sqlalchemy import Boolean, DateTime, Enum, ForeignKey, Index, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.session import Base


class NotificationType(StrEnum):
    """Supported in-app notification types."""

    TASK_ASSIGNED = "task_assigned"
    TASK_COMPLETED = "task_completed"
    TASK_DUE_SOON = "task_due_soon"
    TASK_OVERDUE = "task_overdue"
    TASK_REOPENED = "task_reopened"
    TASK_PRIORITY_CHANGED = "task_priority_changed"
    TASK_DUE_DATE_CHANGED = "task_due_date_changed"
    TASK_COMMENT_ADDED = "task_comment_added"
    TASK_DEPENDENCY_COMPLETED = "task_dependency_completed"
    TASK_CHECKLIST_UPDATED = "task_checklist_updated"
    WORKSPACE_INVITE = "workspace_invite"
    WORKSPACE_INVITE_ACCEPTED = "workspace_invite_accepted"
    WORKSPACE_MEMBER_JOINED = "workspace_member_joined"
    WORKSPACE_MEMBER_REMOVED = "workspace_member_removed"
    WORKSPACE_ROLE_CHANGED = "workspace_role_changed"
    WORKSPACE_OWNERSHIP_TRANSFERRED = "workspace_ownership_transferred"
    PROJECT_MEMBER_ADDED = "project_member_added"
    PROJECT_STATUS_CHANGED = "project_status_changed"
    PROJECT_COMPLETED = "project_completed"
    PROJECT_DUE_SOON = "project_due_soon"
    EVENT_PARTICIPANT_ADDED = "event_participant_added"
    EVENT_UPDATED = "event_updated"
    EVENT_CANCELLED = "event_cancelled"
    EVENT_REMINDER = "event_reminder"


class Notification(Base):
    """In-app notification addressed to a specific SmartDesk user."""

    __tablename__ = "notifications"
    __table_args__ = (
        Index("ix_notifications_user_unread", "user_id", "is_read", "created_at"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    workspace_id: Mapped[UUID] = mapped_column(
        ForeignKey("workspaces.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    type: Mapped[NotificationType] = mapped_column(
        Enum(
            NotificationType,
            values_callable=lambda enum_cls: [member.value for member in enum_cls],
            native_enum=False,
            length=40,
        ),
        nullable=False,
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    message: Mapped[str] = mapped_column(String(500), nullable=False)
    related_entity_type: Mapped[str | None] = mapped_column(
        String(40), nullable=True
    )
    related_entity_id: Mapped[str | None] = mapped_column(
        String(64), nullable=True
    )
    dedupe_key: Mapped[str | None] = mapped_column(
        String(160), nullable=True, unique=True
    )
    is_read: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC), nullable=False
    )

    user = relationship("User")
    workspace = relationship("Workspace")
