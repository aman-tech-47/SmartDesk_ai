from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from app.models.task import TaskPriority, TaskStatus

TaskDueFilter = Literal["overdue", "today", "upcoming", "no_due_date"]
TaskSort = Literal["due_date", "priority", "title", "created_at", "updated_at"]
TaskOrder = Literal["asc", "desc"]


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


class TaskLabelSummary(BaseModel):
    """Minimal label info attached to a task record."""

    id: UUID
    name: str
    color: str | None = None


class TaskChecklistItemResponse(BaseModel):
    """Single checklist item returned inside a task."""

    id: UUID
    task_id: UUID
    title: str
    is_done: bool
    position: int
    created_by_id: UUID
    created_at: datetime
    updated_at: datetime


class TaskDependencySummary(BaseModel):
    """Minimal task info used in dependency lists."""

    id: UUID
    workspace_id: UUID
    title: str
    status: TaskStatus
    is_archived: bool


class TaskCommentResponse(BaseModel):
    """Single task comment with author and timestamps."""

    id: UUID
    workspace_id: UUID
    task_id: UUID
    body: str
    author: TaskUserSummary
    created_at: datetime
    updated_at: datetime
    edited_at: datetime | None


class TaskCommentListResponse(BaseModel):
    """Paginated chronological list of task comments."""

    items: list[TaskCommentResponse]
    total: int
    page: int
    page_size: int
    total_pages: int


class TaskDependencyListResponse(BaseModel):
    """Blocking and blocked-by tasks for one task."""

    blocked_by: list[TaskDependencySummary]
    blocks: list[TaskDependencySummary]


class TaskChecklistItemCreateRequest(BaseModel):
    """Payload to add a checklist item."""

    title: str = Field(min_length=1, max_length=200)

    @field_validator("title")
    @classmethod
    def strip_title(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Checklist item title cannot be empty.")
        return cleaned


class TaskChecklistItemUpdateRequest(BaseModel):
    """Payload to edit or toggle a checklist item."""

    title: str | None = Field(default=None, min_length=1, max_length=200)
    is_done: bool | None = None

    @field_validator("title")
    @classmethod
    def strip_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Checklist item title cannot be empty.")
        return cleaned


class TaskDependencyCreateRequest(BaseModel):
    """Payload to mark one task as blocked by another task."""

    depends_on_task_id: UUID


class TaskCommentCreateRequest(BaseModel):
    """Payload to add a task comment."""

    body: str = Field(min_length=1, max_length=2000)

    @field_validator("body")
    @classmethod
    def strip_body(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Comment cannot be empty.")
        return cleaned


class TaskCommentUpdateRequest(BaseModel):
    """Payload to edit a task comment."""

    body: str = Field(min_length=1, max_length=2000)

    @field_validator("body")
    @classmethod
    def strip_body(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Comment cannot be empty.")
        return cleaned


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
    label_ids: list[UUID] = Field(default_factory=list)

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
    label_ids: list[UUID] | None = None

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
    assignee_is_workspace_member: bool | None = None
    project: TaskProjectSummary | None
    event: TaskEventSummary | None
    created_by: TaskUserSummary
    labels: list[TaskLabelSummary] = Field(default_factory=list)
    checklist_items: list[TaskChecklistItemResponse] = Field(default_factory=list)
    checklist_total: int = 0
    checklist_done: int = 0
    blocked_by: list[TaskDependencySummary] = Field(default_factory=list)
    blocks: list[TaskDependencySummary] = Field(default_factory=list)
    comment_count: int = 0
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
