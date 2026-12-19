from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from app.models.task import TaskPriority, TaskStatus

TaskDueFilter = Literal["overdue", "today", "upcoming", "no_due_date"]


def _normalize_due_date(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


class TaskUserSummary(BaseModel):
    """Minimal user info attached to a task record."""

    user_id: UUID
    full_name: str
    email: str


class TaskProjectSummary(BaseModel):
    """Minimal project info attached to a task record."""

    id: UUID
    name: str


class TaskEventSummary(BaseModel):
    """Minimal event info attached to a task record."""

    id: UUID
    title: str


class TaskCreateRequest(BaseModel):
    """Payload to create a workspace task."""

    workspace_id: UUID
    title: str = Field(min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=5000)
    status: TaskStatus = TaskStatus.TODO
    priority: TaskPriority = TaskPriority.MEDIUM
    due_date: datetime | None = None
    assignee_id: UUID | None = None
    project_id: UUID | None = None
    event_id: UUID | None = None

    @field_validator("title")
    @classmethod
    def strip_title(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Task title cannot be empty.")
        return cleaned

    @field_validator("description")
    @classmethod
    def clean_description(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("due_date")
    @classmethod
    def normalize_due(cls, value: datetime | None) -> datetime | None:
        return _normalize_due_date(value)


class TaskUpdateRequest(BaseModel):
    """Payload to partially update a workspace task."""

    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=5000)
    status: TaskStatus | None = None
    priority: TaskPriority | None = None
    due_date: datetime | None = None
    assignee_id: UUID | None = None
    project_id: UUID | None = None
    event_id: UUID | None = None

    @field_validator("title")
    @classmethod
    def strip_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Task title cannot be empty.")
        return cleaned

    @field_validator("description")
    @classmethod
    def clean_description(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("due_date")
    @classmethod
    def normalize_due(cls, value: datetime | None) -> datetime | None:
        return _normalize_due_date(value)


class TaskResponse(BaseModel):
    """Task record returned by API endpoints."""

    id: UUID
    workspace_id: UUID
    title: str
    description: str | None
    status: TaskStatus
    priority: TaskPriority
    due_date: datetime | None
    assignee: TaskUserSummary | None
    project: TaskProjectSummary | None
    event: TaskEventSummary | None
    created_by: TaskUserSummary
    is_overdue: bool
    is_archived: bool
    archived_at: datetime | None
    created_at: datetime
    updated_at: datetime


class TaskListResponse(BaseModel):
    """Paginated list of tasks."""

    items: list[TaskResponse]
    total: int
    page: int
    page_size: int
    total_pages: int
