from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator

from app.schemas.task import TaskResponse, TaskUserSummary

EventTimeFilter = Literal["all", "upcoming", "past"]


def _normalize_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


class EventCreateRequest(BaseModel):
    """Payload to create a workspace event."""

    workspace_id: UUID
    title: str = Field(min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=5000)
    starts_at: datetime
    ends_at: datetime
    timezone: str = Field(default="UTC", min_length=1, max_length=64)
    location_or_url: str | None = Field(default=None, max_length=500)
    participant_ids: list[UUID] = Field(default_factory=list)

    @field_validator("title")
    @classmethod
    def strip_title(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Event title cannot be empty.")
        return cleaned

    @field_validator("description", "location_or_url")
    @classmethod
    def clean_optional_text(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("timezone")
    @classmethod
    def strip_timezone(cls, value: str) -> str:
        cleaned = value.strip()
        return cleaned or "UTC"

    @field_validator("starts_at", "ends_at")
    @classmethod
    def normalize_timestamps(cls, value: datetime) -> datetime:
        return _normalize_utc(value)

    @model_validator(mode="after")
    def validate_schedule(self) -> "EventCreateRequest":
        if self.ends_at <= self.starts_at:
            raise ValueError("Event end time must be after start time.")
        return self


class EventUpdateRequest(BaseModel):
    """Payload to partially update a workspace event."""

    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=5000)
    starts_at: datetime | None = None
    ends_at: datetime | None = None
    timezone: str | None = Field(default=None, min_length=1, max_length=64)
    location_or_url: str | None = Field(default=None, max_length=500)
    participant_ids: list[UUID] | None = None

    @field_validator("title")
    @classmethod
    def strip_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Event title cannot be empty.")
        return cleaned

    @field_validator("description", "location_or_url")
    @classmethod
    def clean_optional_text(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("timezone")
    @classmethod
    def strip_timezone(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Timezone cannot be empty.")
        return cleaned

    @field_validator("starts_at", "ends_at")
    @classmethod
    def normalize_timestamps(cls, value: datetime | None) -> datetime | None:
        if value is None:
            return None
        return _normalize_utc(value)


class EventResponse(BaseModel):
    """Event summary returned by API endpoints."""

    id: UUID
    workspace_id: UUID
    title: str
    description: str | None
    starts_at: datetime
    ends_at: datetime
    timezone: str
    location_or_url: str | None
    is_past: bool
    participant_count: int
    participants: list[TaskUserSummary]
    total_tasks: int
    completed_tasks: int
    readiness_percent: int
    created_by: TaskUserSummary
    is_archived: bool
    archived_at: datetime | None
    created_at: datetime
    updated_at: datetime


class EventDetailResponse(EventResponse):
    """Event details including preparation tasks."""

    tasks: list[TaskResponse]


class EventListResponse(BaseModel):
    """Paginated list of events."""

    items: list[EventResponse]
    total: int
    page: int
    page_size: int
    total_pages: int
