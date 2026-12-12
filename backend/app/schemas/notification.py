from datetime import datetime
from uuid import UUID

from pydantic import BaseModel

from app.models.notification import NotificationType


class NotificationResponse(BaseModel):
    """In-app notification entry."""

    id: UUID
    user_id: UUID
    workspace_id: UUID
    type: NotificationType
    title: str
    message: str
    related_entity_type: str | None
    related_entity_id: str | None
    is_read: bool
    created_at: datetime


class NotificationListResponse(BaseModel):
    """Paginated notifications list with total unread count."""

    items: list[NotificationResponse]
    unread_count: int
    total: int
    page: int
    page_size: int
    total_pages: int


class MarkAllReadRequest(BaseModel):
    """Optional workspace scope for marking notifications as read."""

    workspace_id: UUID | None = None


class MarkAllReadResponse(BaseModel):
    """Result after marking unread notifications read."""

    marked_count: int
