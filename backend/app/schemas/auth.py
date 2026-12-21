from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator


class RegisterRequest(BaseModel):
    """Payload to register a new SmartDesk user."""

    full_name: str = Field(min_length=1, max_length=120)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)

    @field_validator("full_name")
    @classmethod
    def strip_full_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Full name cannot be empty.")
        return cleaned

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: EmailStr) -> str:
        return str(value).strip().lower()


class LoginRequest(BaseModel):
    """Payload to authenticate an existing user."""

    email: EmailStr
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: EmailStr) -> str:
        return str(value).strip().lower()


class GoogleAuthRequest(BaseModel):
    """Payload containing a Google Identity Services ID token credential."""

    credential: str = Field(min_length=1, max_length=8192)

    @field_validator("credential")
    @classmethod
    def strip_credential(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Google credential cannot be empty.")
        return cleaned


class UserResponse(BaseModel):
    """Public representation of a user profile."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    full_name: str
    email: str
    is_active: bool
    is_email_verified: bool
    created_at: datetime


class RegisterResponse(BaseModel):
    """Response returned on registration (verification required before login)."""

    user: UserResponse
    verification_required: bool = True
    message: str


class VerifyEmailRequest(BaseModel):
    """Payload to verify a user's email address with a single-use token."""

    token: str = Field(min_length=16, max_length=512)


class ResendVerificationRequest(BaseModel):
    """Payload to request a new verification email."""

    email: EmailStr

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: EmailStr) -> str:
        return str(value).strip().lower()


class MessageResponse(BaseModel):
    """Generic safe informational message response."""

    message: str


class UserUpdateRequest(BaseModel):
    """Payload to update the current user's profile."""

    full_name: str = Field(min_length=1, max_length=120)

    @field_validator("full_name")
    @classmethod
    def strip_full_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Full name cannot be empty.")
        return cleaned


class AuthResponse(BaseModel):
    """Response returned on successful registration or login."""

    user: UserResponse
    access_token: str
    token_type: str = "bearer"


class ChangePasswordRequest(BaseModel):
    """Payload to change the authenticated user's password."""

    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)


class ForgotPasswordRequest(BaseModel):
    """Payload to request a password reset email."""

    email: EmailStr

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: EmailStr) -> str:
        return str(value).strip().lower()


class ResetPasswordRequest(BaseModel):
    """Payload to reset a password using a single-use token."""

    token: str = Field(min_length=16, max_length=512)
    new_password: str = Field(min_length=8, max_length=128)


class EmailPreferencesResponse(BaseModel):
    """User preferences for optional notification categories."""

    model_config = ConfigDict(from_attributes=True)

    workspace_emails: bool
    task_emails: bool
    project_emails: bool
    calendar_emails: bool


class EmailPreferencesUpdateRequest(BaseModel):
    """Partial update payload for user email preferences."""

    workspace_emails: bool | None = None
    task_emails: bool | None = None
    project_emails: bool | None = None
    calendar_emails: bool | None = None
