from uuid import UUID

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.core.deps import get_current_user
from app.db.session import get_db
from app.models.user import User
from app.schemas.label import (
    LabelCreateRequest,
    LabelListResponse,
    LabelResponse,
    LabelUpdateRequest,
)
from app.services import label_service

router = APIRouter(prefix="/labels", tags=["labels"])


@router.get("", response_model=LabelListResponse)
def get_labels(
    workspace_id: UUID = Query(...),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> LabelListResponse:
    """List workspace labels for any current workspace member."""
    return label_service.list_labels(db, workspace_id, current_user)


@router.post("", response_model=LabelResponse, status_code=status.HTTP_201_CREATED)
def post_label(
    payload: LabelCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> LabelResponse:
    """Create a workspace label (Owner/Admin only)."""
    return label_service.create_label(db, current_user, payload)


@router.patch("/{label_id}", response_model=LabelResponse)
def patch_label(
    label_id: UUID,
    payload: LabelUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> LabelResponse:
    """Edit a workspace label (Owner/Admin only)."""
    return label_service.update_label(db, label_id, current_user, payload)


@router.delete("/{label_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_label(
    label_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> None:
    """Delete a workspace label (Owner/Admin only)."""
    label_service.delete_label(db, label_id, current_user)
    return None
