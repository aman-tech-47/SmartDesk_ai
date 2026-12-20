from uuid import UUID

from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.core.deps import (
    get_current_user,
    require_workspace_admin,
    require_workspace_capability,
    require_workspace_member,
    require_workspace_owner,
)
from app.core.permissions import Capability
from app.db.session import get_db
from app.models.user import User
from app.models.workspace import WorkspaceMember
from app.schemas.workspace import (
    WorkspaceCreateRequest,
    WorkspaceInvitationResponse,
    WorkspaceInviteAcceptRequest,
    WorkspaceInviteCreateRequest,
    WorkspaceInvitePreviewResponse,
    WorkspaceMemberResponse,
    WorkspaceMemberRoleUpdateRequest,
    WorkspaceOwnershipTransferRequest,
    WorkspaceResponse,
    WorkspaceUpdateRequest,
)
from app.services.workspace_service import (
    accept_invitation,
    create_workspace,
    create_workspace_invitation,
    delete_workspace,
    get_workspace_summary,
    list_user_workspaces,
    list_workspace_invitations,
    list_workspace_members,
    preview_invitation,
    remove_workspace_member,
    revoke_workspace_invitation,
    transfer_workspace_ownership,
    update_member_role,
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


@router.get(
    "/invitations/{token}", response_model=WorkspaceInvitePreviewResponse
)
def get_invitation_preview(
    token: str,
    db: Session = Depends(get_db),
) -> WorkspaceInvitePreviewResponse:
    """Return workspace preview metadata for an invitation link token."""
    return preview_invitation(db, token)


@router.post("/invitations/accept", response_model=WorkspaceResponse)
def post_accept_invitation(
    payload: WorkspaceInviteAcceptRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> WorkspaceResponse:
    """Accept a pending workspace invitation for the authenticated user."""
    return accept_invitation(db, current_user, payload.token)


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
    membership: WorkspaceMember = Depends(
        require_workspace_capability(Capability.WORKSPACE_MANAGE_SETTINGS)
    ),
    db: Session = Depends(get_db),
) -> WorkspaceResponse:
    """Update workspace preferences (owner or admin only)."""
    return update_workspace(db, membership, payload)


@router.delete("/{workspace_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_workspace(
    membership: WorkspaceMember = Depends(require_workspace_owner),
    db: Session = Depends(get_db),
) -> None:
    """Delete a workspace and its scoped records (owner only)."""
    delete_workspace(db, membership)
    return None


@router.get("/{workspace_id}/members", response_model=list[WorkspaceMemberResponse])
def get_workspace_members(
    workspace_id: UUID,
    _: WorkspaceMember = Depends(require_workspace_member),
    db: Session = Depends(get_db),
) -> list[WorkspaceMemberResponse]:
    """List members and roles within a workspace."""
    return list_workspace_members(db, workspace_id)


@router.patch(
    "/{workspace_id}/members/{user_id}", response_model=WorkspaceMemberResponse
)
def patch_workspace_member_role(
    user_id: UUID,
    payload: WorkspaceMemberRoleUpdateRequest,
    membership: WorkspaceMember = Depends(
        require_workspace_capability(Capability.WORKSPACE_MANAGE_ROLES)
    ),
    db: Session = Depends(get_db),
) -> WorkspaceMemberResponse:
    """Update a member's role within a workspace (owner or admin only)."""
    return update_member_role(db, membership, user_id, payload)


@router.delete(
    "/{workspace_id}/members/{user_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_workspace_member(
    user_id: UUID,
    membership: WorkspaceMember = Depends(require_workspace_admin),
    db: Session = Depends(get_db),
) -> None:
    """Remove a non-owner member from a workspace (owner or admin only)."""
    remove_workspace_member(db, membership, user_id)
    return None


@router.get(
    "/{workspace_id}/invitations",
    response_model=list[WorkspaceInvitationResponse],
)
def get_workspace_invitations(
    workspace_id: UUID,
    _: WorkspaceMember = Depends(
        require_workspace_capability(Capability.WORKSPACE_INVITE_MEMBERS)
    ),
    db: Session = Depends(get_db),
) -> list[WorkspaceInvitationResponse]:
    """List pending invitations for a workspace (owner or admin only)."""
    return list_workspace_invitations(db, workspace_id)


@router.post(
    "/{workspace_id}/invitations",
    response_model=WorkspaceInvitationResponse,
    status_code=status.HTTP_201_CREATED,
)
def post_workspace_invitation(
    payload: WorkspaceInviteCreateRequest,
    membership: WorkspaceMember = Depends(
        require_workspace_capability(Capability.WORKSPACE_INVITE_MEMBERS)
    ),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> WorkspaceInvitationResponse:
    """Invite a user to join a workspace (owner or admin only)."""
    return create_workspace_invitation(db, membership, current_user, payload)


@router.delete(
    "/{workspace_id}/invitations/{invitation_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_workspace_invitation(
    workspace_id: UUID,
    invitation_id: UUID,
    membership: WorkspaceMember = Depends(
        require_workspace_capability(Capability.WORKSPACE_INVITE_MEMBERS)
    ),
    db: Session = Depends(get_db),
) -> None:
    """Revoke a pending workspace invitation (owner or admin only)."""
    revoke_workspace_invitation(db, membership, invitation_id)
    return None


@router.post("/{workspace_id}/transfer-ownership", response_model=WorkspaceResponse)
def post_transfer_ownership(
    payload: WorkspaceOwnershipTransferRequest,
    membership: WorkspaceMember = Depends(
        require_workspace_capability(Capability.WORKSPACE_TRANSFER_OWNERSHIP)
    ),
    db: Session = Depends(get_db),
) -> WorkspaceResponse:
    """Transfer workspace ownership atomically (owner only)."""
    return transfer_workspace_ownership(db, membership, payload)
