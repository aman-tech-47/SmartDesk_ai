from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.user import User
from app.models.workspace import Workspace, WorkspaceMember, WorkspaceRole
from app.schemas.workspace import (
    WorkspaceCreateRequest,
    WorkspaceMemberResponse,
    WorkspaceResponse,
    WorkspaceUpdateRequest,
)


def _member_count_map(db: Session, workspace_ids: list[UUID]) -> dict[UUID, int]:
    if not workspace_ids:
        return {}
    rows = db.execute(
        select(WorkspaceMember.workspace_id, func.count(WorkspaceMember.id))
        .where(WorkspaceMember.workspace_id.in_(workspace_ids))
        .group_by(WorkspaceMember.workspace_id)
    ).all()
    return {workspace_id: count for workspace_id, count in rows}


def list_user_workspaces(db: Session, user: User) -> list[WorkspaceResponse]:
    """Return all workspaces the user belongs to along with role and member counts."""
    rows = db.execute(
        select(Workspace, WorkspaceMember.role)
        .join(WorkspaceMember, WorkspaceMember.workspace_id == Workspace.id)
        .where(WorkspaceMember.user_id == user.id)
        .order_by(Workspace.created_at.asc())
    ).all()

    counts = _member_count_map(db, [workspace.id for workspace, _ in rows])
    return [
        WorkspaceResponse(
            id=workspace.id,
            name=workspace.name,
            owner_id=workspace.owner_id,
            role=role,
            member_count=counts.get(workspace.id, 1),
            created_at=workspace.created_at,
        )
        for workspace, role in rows
    ]


def create_workspace(
    db: Session, user: User, payload: WorkspaceCreateRequest
) -> WorkspaceResponse:
    """Create a workspace and assign the creator as its owner."""
    workspace = Workspace(name=payload.name, owner_id=user.id)
    db.add(workspace)
    db.flush()

    membership = WorkspaceMember(
        workspace_id=workspace.id,
        user_id=user.id,
        role=WorkspaceRole.OWNER,
    )
    db.add(membership)
    db.commit()
    db.refresh(workspace)

    return WorkspaceResponse(
        id=workspace.id,
        name=workspace.name,
        owner_id=workspace.owner_id,
        role=WorkspaceRole.OWNER,
        member_count=1,
        created_at=workspace.created_at,
    )


def get_workspace_summary(
    db: Session, membership: WorkspaceMember
) -> WorkspaceResponse:
    """Return details for a workspace the user belongs to."""
    workspace = db.get(Workspace, membership.workspace_id)
    if workspace is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workspace not found.",
        )
    counts = _member_count_map(db, [workspace.id])
    return WorkspaceResponse(
        id=workspace.id,
        name=workspace.name,
        owner_id=workspace.owner_id,
        role=membership.role,
        member_count=counts.get(workspace.id, 1),
        created_at=workspace.created_at,
    )


def update_workspace(
    db: Session, membership: WorkspaceMember, payload: WorkspaceUpdateRequest
) -> WorkspaceResponse:
    """Update workspace name for an authorized owner/admin."""
    workspace = db.get(Workspace, membership.workspace_id)
    if workspace is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workspace not found.",
        )
    workspace.name = payload.name
    db.add(workspace)
    db.commit()
    db.refresh(workspace)
    return get_workspace_summary(db, membership)


def list_workspace_members(
    db: Session, workspace_id: UUID
) -> list[WorkspaceMemberResponse]:
    """List all members and roles for a workspace."""
    rows = db.execute(
        select(WorkspaceMember, User)
        .join(User, User.id == WorkspaceMember.user_id)
        .where(WorkspaceMember.workspace_id == workspace_id)
        .order_by(WorkspaceMember.created_at.asc())
    ).all()

    return [
        WorkspaceMemberResponse(
            user_id=user.id,
            full_name=user.full_name,
            email=user.email,
            role=membership.role,
            joined_at=membership.created_at,
        )
        for membership, user in rows
    ]
