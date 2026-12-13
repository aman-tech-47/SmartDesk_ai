from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from app.schemas.task import TaskEventSummary, TaskProjectSummary, TaskUserSummary


class NoteCreateRequest(BaseModel):
    """Payload to create a workspace note."""

    workspace_id: UUID
    title: str = Field(min_length=1, max_length=200)
    content: str = Field(default="", max_length=20000)
    project_id: UUID | None = None
    event_id: UUID | None = None

    @field_validator("title")
    @classmethod
    def strip_title(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Note title cannot be empty.")
        return cleaned


class NoteUpdateRequest(BaseModel):
    """Payload to partially update a workspace note."""

    title: str | None = Field(default=None, min_length=1, max_length=200)
    content: str | None = Field(default=None, max_length=20000)
    project_id: UUID | None = None
    event_id: UUID | None = None

    @field_validator("title")
    @classmethod
    def strip_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Note title cannot be empty.")
        return cleaned


class NoteResponse(BaseModel):
    """Note record returned by API endpoints."""

    id: UUID
    workspace_id: UUID
    title: str
    content: str
    project: TaskProjectSummary | None
    event: TaskEventSummary | None
    created_by: TaskUserSummary
    created_at: datetime
    updated_at: datetime


class NoteListResponse(BaseModel):
    """Paginated list of notes."""

    items: list[NoteResponse]
    total: int
    page: int
    page_size: int
    total_pages: int
