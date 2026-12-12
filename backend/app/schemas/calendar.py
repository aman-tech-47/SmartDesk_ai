from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel

from app.models.task import TaskPriority, TaskStatus

CalendarItemType = Literal["task", "event"]


class CalendarItemResponse(BaseModel):
    """Unified calendar entry representing either a dated task or an event."""

    id: UUID
    item_type: CalendarItemType
    title: str
    starts_at: datetime
    ends_at: datetime | None
    timezone: str
    status: TaskStatus | None = None
    priority: TaskPriority | None = None
    is_overdue: bool = False
    is_past: bool = False
    location_or_url: str | None = None
    project_name: str | None = None
    event_title: str | None = None


class CalendarResponse(BaseModel):
    """Calendar items for a workspace within a requested date/time window."""

    workspace_id: UUID
    from_at: datetime
    to_at: datetime
    items: list[CalendarItemResponse]
