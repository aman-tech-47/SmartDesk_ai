from datetime import UTC, datetime
import secrets
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session, selectinload

from app.models.event import Event, EventParticipant
from app.models.note import Note
from app.models.notification import Notification, NotificationType
from app.models.project import Project, ProjectMember
from app.models.task import Task
from app.models.user import User
from app.models.workspace import (
    InvitationStatus,
    Workspace,
    WorkspaceInvitation,
    WorkspaceMember,
    WorkspaceRole,
)
from app.schemas.workspace import (
    WorkspaceCreateRequest,
    WorkspaceInvitationResponse,
    WorkspaceInviteCreateRequest,
    WorkspaceInvitePreviewResponse,
    WorkspaceMemberResponse,
    WorkspaceMemberRoleUpdateRequest,
    WorkspaceResponse,
    WorkspaceUpdateRequest,
)
from app.services.email import EmailService
from app.services.notification_service import add_notification


def _member_count_map(db: Session, workspace_ids: list[UUID]) -> dict[UUID, int]:
    if not workspace_ids:
        return {}
    rows = db.execute(
        select(WorkspaceMember.workspace_id, func.count(WorkspaceMember.id))
        .where(WorkspaceMember.workspace_id.in_(workspace_ids))
        .group_by(WorkspaceMember.workspace_id)
    ).all()
    return {workspace_id: count for workspace_id, count in rows}


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def _serialize_invitation(
    invitation: WorkspaceInvitation,
) -> WorkspaceInvitationResponse:
    return WorkspaceInvitationResponse(
        id=invitation.id,
        workspace_id=invitation.workspace_id,
        email=invitation.email,
        role=invitation.role,
        token=invitation.token,
        status=invitation.status,
        invited_by_name=invitation.invited_by.full_name,
        created_at=_ensure_utc(invitation.created_at),
        accepted_at=(
            _ensure_utc(invitation.accepted_at)
            if invitation.accepted_at is not None
            else None
        ),
    )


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


def list_workspace_invitations(
    db: Session, workspace_id: UUID
) -> list[WorkspaceInvitationResponse]:
    """List pending invitations for a workspace."""
    rows = db.scalars(
        select(WorkspaceInvitation)
        .options(selectinload(WorkspaceInvitation.invited_by))
        .where(
            WorkspaceInvitation.workspace_id == workspace_id,
            WorkspaceInvitation.status == InvitationStatus.PENDING,
        )
        .order_by(WorkspaceInvitation.created_at.desc())
    ).all()
    return [_serialize_invitation(inv) for inv in rows]


def create_workspace_invitation(
    db: Session,
    membership: WorkspaceMember,
    current_user: User,
    payload: WorkspaceInviteCreateRequest,
) -> WorkspaceInvitationResponse:
    """Create a pending workspace invitation and notify existing SmartDesk users."""
    workspace = db.get(Workspace, membership.workspace_id)
    if workspace is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workspace not found.",
        )

    existing_member = db.scalar(
        select(WorkspaceMember)
        .join(User, User.id == WorkspaceMember.user_id)
        .where(
            WorkspaceMember.workspace_id == workspace.id,
            User.email == payload.email,
        )
    )
    if existing_member is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This user is already a member of the workspace.",
        )

    existing_invite = db.scalar(
        select(WorkspaceInvitation).where(
            WorkspaceInvitation.workspace_id == workspace.id,
            WorkspaceInvitation.email == payload.email,
            WorkspaceInvitation.status == InvitationStatus.PENDING,
        )
    )
    if existing_invite is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A pending invitation already exists for this email.",
        )

    invitation = WorkspaceInvitation(
        workspace_id=workspace.id,
        email=payload.email,
        role=payload.role,
        token=secrets.token_urlsafe(24),
        invited_by_id=current_user.id,
        status=InvitationStatus.PENDING,
    )
    db.add(invitation)
    db.flush()

    invited_user = db.scalar(select(User).where(User.email == payload.email))
    if invited_user is not None and invited_user.is_active:
        add_notification(
            db,
            user_id=invited_user.id,
            workspace_id=workspace.id,
            notification_type=NotificationType.WORKSPACE_INVITE,
            title=f"Workspace invitation: {workspace.name}",
            message=f"{current_user.full_name} invited you to join \"{workspace.name}\" as {payload.role.value}.",
            related_entity_type="workspace_invite",
            related_entity_id=invitation.token,
        )

    db.commit()
    loaded = db.scalar(
        select(WorkspaceInvitation)
        .options(selectinload(WorkspaceInvitation.invited_by))
        .where(WorkspaceInvitation.id == invitation.id)
    )
    assert loaded is not None

    if invited_user is None or invited_user.is_active:
        email_service = EmailService()
        rendered = email_service.build_workspace_invitation_email(
            recipient_name=invited_user.full_name if invited_user is not None else None,
            workspace_name=workspace.name,
            inviter_name=current_user.full_name,
            role=payload.role.value,
            invitation_token=loaded.token,
        )
        email_service.enqueue_email(
            db,
            recipient=loaded.email,
            rendered=rendered,
            category="workspace",
            user_id=invited_user.id if invited_user is not None else None,
            idempotency_key=f"ws-invite:{loaded.id}",
        )

    return _serialize_invitation(loaded)


def revoke_workspace_invitation(
    db: Session, workspace_id: UUID, invitation_id: UUID
) -> None:
    """Revoke a pending workspace invitation."""
    invitation = db.get(WorkspaceInvitation, invitation_id)
    if invitation is None or invitation.workspace_id != workspace_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Invitation not found.",
        )
    if invitation.status == InvitationStatus.PENDING:
        invitation.status = InvitationStatus.REVOKED
        db.add(invitation)
        db.commit()


def preview_invitation(db: Session, token: str) -> WorkspaceInvitePreviewResponse:
    """Return basic metadata for an invitation link token."""
    invitation = db.scalar(
        select(WorkspaceInvitation)
        .options(
            selectinload(WorkspaceInvitation.workspace),
            selectinload(WorkspaceInvitation.invited_by),
        )
        .where(WorkspaceInvitation.token == token)
    )
    if invitation is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Invitation link is invalid or no longer exists.",
        )
    return WorkspaceInvitePreviewResponse(
        workspace_id=invitation.workspace_id,
        workspace_name=invitation.workspace.name,
        email=invitation.email,
        role=invitation.role,
        status=invitation.status,
        invited_by_name=invitation.invited_by.full_name,
    )


def accept_invitation(
    db: Session, current_user: User, token: str
) -> WorkspaceResponse:
    """Accept a pending workspace invitation for the authenticated user."""
    invitation = db.scalar(
        select(WorkspaceInvitation)
        .options(selectinload(WorkspaceInvitation.workspace))
        .where(WorkspaceInvitation.token == token)
    )
    if invitation is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Invitation link is invalid or no longer exists.",
        )
    if invitation.status != InvitationStatus.PENDING:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"This invitation has already been {invitation.status.value}.",
        )
    if current_user.email.lower() != invitation.email.lower():
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"This invitation was sent to {invitation.email}. Sign in with that email to accept.",
        )

    existing_member = db.scalar(
        select(WorkspaceMember).where(
            WorkspaceMember.workspace_id == invitation.workspace_id,
            WorkspaceMember.user_id == current_user.id,
        )
    )
    was_added = existing_member is None
    if was_added:
        membership = WorkspaceMember(
            workspace_id=invitation.workspace_id,
            user_id=current_user.id,
            role=invitation.role,
        )
        db.add(membership)
        db.flush()
    else:
        membership = existing_member

    invitation.status = InvitationStatus.ACCEPTED
    invitation.accepted_at = datetime.now(UTC)
    db.add(invitation)
    db.commit()

    workspace_name = invitation.workspace.name
    email_service = EmailService()

    inviter = db.get(User, invitation.invited_by_id)
    if inviter is not None and inviter.is_active and inviter.id != current_user.id:
        accepted_mail = email_service.build_invitation_accepted_email(
            recipient_name=inviter.full_name,
            workspace_name=workspace_name,
            accepted_by_name=current_user.full_name,
            role=membership.role.value,
        )
        email_service.enqueue_email(
            db,
            recipient=inviter.email,
            rendered=accepted_mail,
            category="workspace",
            user_id=inviter.id,
            idempotency_key=f"ws-invite-accepted:{invitation.id}",
        )

    if was_added:
        admin_rows = db.scalars(
            select(WorkspaceMember)
            .options(selectinload(WorkspaceMember.user))
            .where(
                WorkspaceMember.workspace_id == invitation.workspace_id,
                WorkspaceMember.role.in_([WorkspaceRole.OWNER, WorkspaceRole.ADMIN]),
            )
        ).all()
        notified_ids: set[UUID] = {current_user.id, invitation.invited_by_id}
        for admin_member in admin_rows:
            admin_user = admin_member.user
            if (
                admin_user is None
                or not admin_user.is_active
                or admin_user.id in notified_ids
            ):
                continue
            notified_ids.add(admin_user.id)
            added_mail = email_service.build_workspace_member_added_email(
                recipient_name=admin_user.full_name,
                workspace_name=workspace_name,
                member_name=current_user.full_name,
                role=membership.role.value,
            )
            email_service.enqueue_email(
                db,
                recipient=admin_user.email,
                rendered=added_mail,
                category="workspace",
                user_id=admin_user.id,
                idempotency_key=f"ws-member-added:{invitation.id}:{admin_user.id}",
            )

    return get_workspace_summary(db, membership)


def update_member_role(
    db: Session,
    actor_membership: WorkspaceMember,
    target_user_id: UUID,
    payload: WorkspaceMemberRoleUpdateRequest,
) -> WorkspaceMemberResponse:
    """Change a member's role between admin and member (owner protected)."""
    target_membership = db.scalar(
        select(WorkspaceMember).where(
            WorkspaceMember.workspace_id == actor_membership.workspace_id,
            WorkspaceMember.user_id == target_user_id,
        )
    )
    if target_membership is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workspace member not found.",
        )
    if target_membership.role == WorkspaceRole.OWNER:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Workspace owner role cannot be changed.",
        )

    target_membership.role = payload.role
    db.add(target_membership)
    db.commit()
    db.refresh(target_membership)

    user = db.get(User, target_user_id)
    assert user is not None
    return WorkspaceMemberResponse(
        user_id=user.id,
        full_name=user.full_name,
        email=user.email,
        role=target_membership.role,
        joined_at=target_membership.created_at,
    )


def remove_workspace_member(
    db: Session,
    actor_membership: WorkspaceMember,
    target_user_id: UUID,
) -> None:
    """Remove a non-owner member from the workspace while retaining historical work."""
    target_membership = db.scalar(
        select(WorkspaceMember).where(
            WorkspaceMember.workspace_id == actor_membership.workspace_id,
            WorkspaceMember.user_id == target_user_id,
        )
    )
    if target_membership is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workspace member not found.",
        )
    if target_membership.role == WorkspaceRole.OWNER:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Workspace owner cannot be removed.",
        )

    target_user = db.get(User, target_user_id)
    workspace = db.get(Workspace, actor_membership.workspace_id)
    actor_user = db.get(User, actor_membership.user_id)

    db.delete(target_membership)
    db.commit()

    if target_user is not None and target_user.is_active and workspace is not None:
        email_service = EmailService()
        removed_mail = email_service.build_workspace_member_removed_email(
            recipient_name=target_user.full_name,
            workspace_name=workspace.name,
            removed_by_name=actor_user.full_name if actor_user else "Workspace administrator",
        )
        email_service.enqueue_email(
            db,
            recipient=target_user.email,
            rendered=removed_mail,
            category="workspace",
            user_id=target_user.id,
        )


def delete_workspace(db: Session, membership: WorkspaceMember) -> None:
    """Permanently delete a workspace and all workspace-scoped records (owner only)."""
    workspace = db.get(Workspace, membership.workspace_id)
    if workspace is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workspace not found.",
        )

    ws_id = workspace.id
    event_ids = select(Event.id).where(Event.workspace_id == ws_id)
    project_ids = select(Project.id).where(Project.workspace_id == ws_id)

    db.execute(delete(Notification).where(Notification.workspace_id == ws_id))
    db.execute(delete(WorkspaceInvitation).where(WorkspaceInvitation.workspace_id == ws_id))
    db.execute(delete(Note).where(Note.workspace_id == ws_id))
    db.execute(delete(Task).where(Task.workspace_id == ws_id))
    db.execute(delete(EventParticipant).where(EventParticipant.event_id.in_(event_ids)))
    db.execute(delete(Event).where(Event.workspace_id == ws_id))
    db.execute(delete(ProjectMember).where(ProjectMember.project_id.in_(project_ids)))
    db.execute(delete(Project).where(Project.workspace_id == ws_id))
    db.execute(delete(WorkspaceMember).where(WorkspaceMember.workspace_id == ws_id))
    db.delete(workspace)
    db.commit()
