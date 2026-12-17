from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, EmailStr, Field, field_validator

from app.models.workspace import InvitationStatus, WorkspaceRole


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


class WorkspaceInviteCreateRequest(BaseModel):
    """Payload to invite a user into a workspace."""

    email: EmailStr
    role: Literal[
        WorkspaceRole.ADMIN, WorkspaceRole.MEMBER, WorkspaceRole.VIEWER
    ] = WorkspaceRole.MEMBER

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: EmailStr) -> str:
        return str(value).strip().lower()


class WorkspaceInvitationResponse(BaseModel):
    """Workspace invitation record."""

    id: UUID
    workspace_id: UUID
    email: str
    role: WorkspaceRole
    token: str
    status: InvitationStatus
    invited_by_name: str
    created_at: datetime
    accepted_at: datetime | None


class WorkspaceInvitePreviewResponse(BaseModel):
    """Public/authenticated preview for an invitation link."""

    workspace_id: UUID
    workspace_name: str
    email: str
    role: WorkspaceRole
    status: InvitationStatus
    invited_by_name: str


class WorkspaceInviteAcceptRequest(BaseModel):
    """Payload to accept a workspace invitation using its token."""

    token: str = Field(min_length=8, max_length=128)

    @field_validator("token")
    @classmethod
    def strip_token(cls, value: str) -> str:
        return value.strip()


class WorkspaceMemberRoleUpdateRequest(BaseModel):
    """Payload to update a workspace member's role."""

    role: Literal[
        WorkspaceRole.ADMIN, WorkspaceRole.MEMBER, WorkspaceRole.VIEWER
    ]


class WorkspaceOwnershipTransferRequest(BaseModel):
    """Payload to transfer workspace ownership to another member."""

    new_owner_id: UUID
