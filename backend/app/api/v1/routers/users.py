from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.deps import get_current_user
from app.db.session import get_db
from app.models.user import User
from app.schemas.auth import (
    EmailPreferencesResponse,
    EmailPreferencesUpdateRequest,
    UserResponse,
    UserUpdateRequest,
)
from app.services.auth_service import update_user_profile
from app.services.email.preferences import (
    get_or_create_email_preferences,
    update_email_preferences,
)

router = APIRouter(prefix="/users", tags=["users"])


@router.get("/me", response_model=UserResponse)
def read_current_user(current_user: User = Depends(get_current_user)) -> UserResponse:
    """Return the authenticated user's profile."""
    return UserResponse.model_validate(current_user)


@router.patch("/me", response_model=UserResponse)
def patch_current_user(
    payload: UserUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserResponse:
    """Update the authenticated user's profile."""
    updated = update_user_profile(db, current_user, payload)
    return UserResponse.model_validate(updated)


@router.get("/me/email-preferences", response_model=EmailPreferencesResponse)
def read_email_preferences(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> EmailPreferencesResponse:
    """Return the authenticated user's optional email notification preferences."""
    prefs = get_or_create_email_preferences(db, current_user.id)
    return EmailPreferencesResponse.model_validate(prefs)


@router.patch("/me/email-preferences", response_model=EmailPreferencesResponse)
def patch_email_preferences(
    payload: EmailPreferencesUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> EmailPreferencesResponse:
    """Update optional email notification category settings."""
    prefs = update_email_preferences(
        db,
        current_user.id,
        workspace_emails=payload.workspace_emails,
        task_emails=payload.task_emails,
        project_emails=payload.project_emails,
        calendar_emails=payload.calendar_emails,
    )
    return EmailPreferencesResponse.model_validate(prefs)
