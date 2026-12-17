from datetime import UTC, datetime
from uuid import UUID, uuid4

from sqlalchemy import DateTime, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.session import Base


class ReminderDispatch(Base):
    """Tracks scheduled reminder notifications sent per entity and target timestamp."""

    __tablename__ = "reminder_dispatches"
    __table_args__ = (
        UniqueConstraint(
            "entity_type",
            "entity_id",
            "reminder_kind",
            "target_timestamp",
            name="uq_reminder_dispatches_target",
        ),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    entity_type: Mapped[str] = mapped_column(String(32), index=True, nullable=False)
    entity_id: Mapped[UUID] = mapped_column(index=True, nullable=False)
    reminder_kind: Mapped[str] = mapped_column(String(32), index=True, nullable=False)
    target_timestamp: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    sent_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC), nullable=False
    )
    email_completed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    notification_completed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
