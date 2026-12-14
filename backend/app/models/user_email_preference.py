from datetime import UTC, datetime
from uuid import UUID, uuid4

from sqlalchemy import Boolean, DateTime, ForeignKey
from sqlalchemy.orm import Mapped, mapped_column

from app.db.session import Base


class UserEmailPreference(Base):
    """Per-user opt-in/opt-out settings for non-security email notifications."""

    __tablename__ = "user_email_preferences"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"),
        unique=True,
        index=True,
        nullable=False,
    )
    workspace_emails: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    task_emails: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    project_emails: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    calendar_emails: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(UTC),
        onupdate=lambda: datetime.now(UTC),
        nullable=False,
    )
