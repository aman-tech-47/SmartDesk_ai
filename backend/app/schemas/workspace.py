from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from app.models.workspace import WorkspaceRole


class WorkspaceCreateRequest(BaseModel):
    """Payload to create a new workspace."""

    name: str = Field(min_length=1, max_length=120)

    @field_validator("name")
    @classmethod
    def strip_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Workspace name cannot be empty.")
        return cleaned


class WorkspaceUpdateRequest(BaseModel):
    """Payload to update workspace settings."""

    name: str = Field(min_length=1, max_length=120)

    @field_validator("name")
    @classmethod
    def strip_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Workspace name cannot be empty.")
        return cleaned


class WorkspaceResponse(BaseModel):
    """Workspace summary including the current user's role."""

    id: UUID
    name: str
    owner_id: UUID
    role: WorkspaceRole
    member_count: int
    created_at: datetime


class WorkspaceMemberResponse(BaseModel):
    """Member entry within a workspace."""

    user_id: UUID
    full_name: str
    email: str
    role: WorkspaceRole
    joined_at: datetime
