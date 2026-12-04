from uuid import UUID

from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.core.deps import (
    get_current_user,
    require_workspace_admin,
    require_workspace_member,
)
from app.db.session import get_db
from app.models.user import User
from app.models.workspace import WorkspaceMember
from app.schemas.workspace import (
    WorkspaceCreateRequest,
    WorkspaceMemberResponse,
    WorkspaceResponse,
    WorkspaceUpdateRequest,
)
from app.services.workspace_service import (
    create_workspace,
    get_workspace_summary,
    list_user_workspaces,
    list_workspace_members,
    update_workspace,
)

router = APIRouter(prefix="/workspaces", tags=["workspaces"])


@router.get("", response_model=list[WorkspaceResponse])
def get_workspaces(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[WorkspaceResponse]:
    """List workspaces that the current user belongs to."""
    return list_user_workspaces(db, current_user)


@router.post("", response_model=WorkspaceResponse, status_code=status.HTTP_201_CREATED)
def post_workspace(
    payload: WorkspaceCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> WorkspaceResponse:
    """Create a new workspace owned by the current user."""
    return create_workspace(db, current_user, payload)


@router.get("/{workspace_id}", response_model=WorkspaceResponse)
def get_workspace(
    membership: WorkspaceMember = Depends(require_workspace_member),
    db: Session = Depends(get_db),
) -> WorkspaceResponse:
    """Return details for a workspace the user belongs to."""
    return get_workspace_summary(db, membership)


@router.patch("/{workspace_id}", response_model=WorkspaceResponse)
def patch_workspace(
    payload: WorkspaceUpdateRequest,
    membership: WorkspaceMember = Depends(require_workspace_admin),
    db: Session = Depends(get_db),
) -> WorkspaceResponse:
    """Update workspace preferences (owner or admin only)."""
    return update_workspace(db, membership, payload)


@router.get("/{workspace_id}/members", response_model=list[WorkspaceMemberResponse])
def get_workspace_members(
    workspace_id: UUID,
    _: WorkspaceMember = Depends(require_workspace_member),
    db: Session = Depends(get_db),
) -> list[WorkspaceMemberResponse]:
    """List members and roles within a workspace."""
    return list_workspace_members(db, workspace_id)
