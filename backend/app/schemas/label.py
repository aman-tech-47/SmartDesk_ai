from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, Field, field_validator


def _normalize_label_name(value: str) -> str:
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("Label name cannot be empty.")
    return cleaned


class LabelCreateRequest(BaseModel):
    """Payload to create a workspace label."""

    workspace_id: UUID
    name: str = Field(min_length=1, max_length=60)
    color: str | None = Field(default=None, max_length=20)

    @field_validator("name")
    @classmethod
    def strip_name(cls, value: str) -> str:
        return _normalize_label_name(value)

    @field_validator("color")
    @classmethod
    def clean_color(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            return None
        allowed = set("#abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_")
        if len(cleaned) > 20 or any(ch not in allowed for ch in cleaned):
            raise ValueError("Label color must be a short hex value or token.")
        return cleaned


class LabelUpdateRequest(BaseModel):
    """Payload to edit a workspace label."""

    name: str | None = Field(default=None, min_length=1, max_length=60)
    color: str | None = Field(default=None, max_length=20)

    @field_validator("name")
    @classmethod
    def strip_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _normalize_label_name(value)

    @field_validator("color")
    @classmethod
    def clean_color(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            return None
        allowed = set("#abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_")
        if len(cleaned) > 20 or any(ch not in allowed for ch in cleaned):
            raise ValueError("Label color must be a short hex value or token.")
        return cleaned


class LabelResponse(BaseModel):
    """Workspace label returned by API endpoints."""

    id: UUID
    workspace_id: UUID
    name: str
    color: str | None
    created_at: datetime
    updated_at: datetime


class LabelListResponse(BaseModel):
    """List of workspace labels."""

    items: list[LabelResponse]
    total: int
