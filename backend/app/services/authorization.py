from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.permissions import Capability, ensure_role_capability
from app.models.workspace import WorkspaceMember


def ensure_membership(
    db: Session, workspace_id: UUID, user_id: UUID
) -> WorkspaceMember:
    """Verify the given user belongs to the workspace or raise 403."""
    membership = db.scalar(
        select(WorkspaceMember).where(
            WorkspaceMember.workspace_id == workspace_id,
            WorkspaceMember.user_id == user_id,
        )
    )
    if membership is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have access to this workspace.",
        )
    return membership


def ensure_workspace_capability(
    db: Session, workspace_id: UUID, user_id: UUID, capability: Capability
) -> WorkspaceMember:
    """Verify workspace membership and the required capability, or raise 403."""
    membership = ensure_membership(db, workspace_id, user_id)
    ensure_role_capability(membership.role, capability)
    return membership
