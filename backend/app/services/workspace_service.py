from datetime import UTC, datetime
import secrets
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import delete, func, select, text, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.models.audit_log import AuditLog
from app.models.event import Event, EventParticipant
from app.models.label import Label, TaskLabel
from app.models.note import Note
from app.models.notification import Notification, NotificationType
from app.models.project import Project, ProjectMember
from app.models.task import Task
from app.models.task_checklist_item import TaskChecklistItem
from app.models.task_comment import TaskComment
from app.models.task_dependency import TaskDependency
from app.models.user import User
from app.core.permissions import (
    ASSIGNABLE_ROLES,
    Capability,
    can_manage_target_role,
    ensure_role_capability,
)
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
    WorkspaceOwnershipTransferRequest,
    WorkspaceResponse,
    WorkspaceUpdateRequest,
)
from app.services.audit_service import record_audit
from app.services.email import EmailService
from app.services.locking import acquire_sqlite_write_lock
from app.services.notification_service import (
    authorized_email_recipient_ids,
    notify_users,
    notify_workspace_members,
)

_ASSIGNABLE_ROLE_VALUES = {role.value for role in ASSIGNABLE_ROLES}
_MEMBERSHIP_CHANGED_DETAIL = "Workspace membership changed. Refresh and try again."


def _lock_workspace_and_memberships(
    db: Session, workspace_id: UUID, user_ids: list[UUID]
) -> tuple[Workspace | None, dict[UUID, WorkspaceMember]]:
    """Lock the workspace and selected membership rows, refreshing stale state."""
    acquire_sqlite_write_lock(db, Workspace, workspace_id)
    workspace = db.scalar(
        select(Workspace)
        .where(Workspace.id == workspace_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if workspace is None:
        return None, {}
    unique_ids = sorted(set(user_ids), key=str)
    rows = db.scalars(
        select(WorkspaceMember)
        .where(
            WorkspaceMember.workspace_id == workspace_id,
            WorkspaceMember.user_id.in_(unique_ids),
        )
        .order_by(WorkspaceMember.user_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).all()
    return workspace, {membership.user_id: membership for membership in rows}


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


def _mask_email(email: str) -> str:
    """Mask an email address for public invitation previews."""
    local, _, domain = email.partition("@")
    if not domain:
        return "***"
    visible = local[0] if local else "*"
    return f"{visible}***@{domain}"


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
    workspace, memberships = _lock_workspace_and_memberships(
        db, membership.workspace_id, [membership.user_id]
    )
    if workspace is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workspace not found.",
        )
    actor = memberships.get(membership.user_id)
    if actor is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have access to this workspace.",
        )
    ensure_role_capability(
        actor.role, Capability.WORKSPACE_MANAGE_SETTINGS
    )
    workspace.name = payload.name
    db.add(workspace)
    db.commit()
    db.refresh(workspace)
    return get_workspace_summary(db, actor)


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
    workspace, memberships = _lock_workspace_and_memberships(
        db, membership.workspace_id, [membership.user_id]
    )
    if workspace is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workspace not found.",
        )
    actor = memberships.get(membership.user_id)
    if actor is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have access to this workspace.",
        )
    ensure_role_capability(actor.role, Capability.WORKSPACE_INVITE_MEMBERS)

    normalized_email = str(payload.email).strip().lower()
    existing_member = db.scalar(
        select(WorkspaceMember)
        .join(User, User.id == WorkspaceMember.user_id)
        .where(
            WorkspaceMember.workspace_id == workspace.id,
            func.lower(User.email) == normalized_email,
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
            func.lower(WorkspaceInvitation.email) == normalized_email,
            WorkspaceInvitation.status == InvitationStatus.PENDING,
        )
    )
    if existing_invite is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A pending invitation already exists for this email.",
        )

    if payload.role not in ASSIGNABLE_ROLES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Workspace ownership must be transferred separately.",
        )

    invitation = WorkspaceInvitation(
        workspace_id=workspace.id,
        email=normalized_email,
        role=payload.role,
        token=secrets.token_urlsafe(24),
        invited_by_id=current_user.id,
        status=InvitationStatus.PENDING,
    )
    try:
        with db.begin_nested():
            db.add(invitation)
            db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A pending invitation already exists for this email.",
        ) from None

    invited_user = db.scalar(
        select(User).where(func.lower(User.email) == normalized_email)
    )
    invited_name = (
        invited_user.full_name if invited_user is not None else "a new member"
    )
    record_audit(
        db,
        workspace_id=workspace.id,
        actor_id=current_user.id,
        action="workspace.member_invited",
        entity_type="workspace_invite",
        entity_id=str(invitation.id),
        summary=f"Invited {invited_name} as {payload.role.value}",
        details=f"Role: {payload.role.value}",
    )
    if invited_user is not None and invited_user.is_active:
        notify_users(
            db,
            workspace_id=workspace.id,
            user_ids=[invited_user.id],
            notification_type=NotificationType.WORKSPACE_INVITE,
            title=f"Workspace invitation: {workspace.name}",
            message=f"{current_user.full_name} invited you to join \"{workspace.name}\" as {payload.role.value}.",
            related_entity_type="workspace_invite",
            related_entity_id=invitation.token,
            require_membership=False,
            dedupe_key_prefix=f"workspace-invite:{invitation.id}",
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
    db: Session,
    membership: WorkspaceMember,
    invitation_id: UUID,
) -> None:
    """Revoke a pending workspace invitation."""
    workspace, memberships = _lock_workspace_and_memberships(
        db, membership.workspace_id, [membership.user_id]
    )
    if workspace is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workspace not found.",
        )
    actor = memberships.get(membership.user_id)
    if actor is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have access to this workspace.",
        )
    ensure_role_capability(actor.role, Capability.WORKSPACE_INVITE_MEMBERS)

    invitation = db.scalar(
        select(WorkspaceInvitation)
        .where(WorkspaceInvitation.id == invitation_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if invitation is None or invitation.workspace_id != workspace.id:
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
        email=_mask_email(invitation.email),
        role=invitation.role,
        status=invitation.status,
        invited_by_name=invitation.invited_by.full_name,
    )


def accept_invitation(
    db: Session, current_user: User, token: str
) -> WorkspaceResponse:
    """Accept a pending workspace invitation for the authenticated user."""
    stored_role = db.execute(
        text("SELECT role FROM workspace_invitations WHERE token = :token"),
        {"token": token},
    ).scalar_one_or_none()
    if stored_role is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Invitation link is invalid or no longer exists.",
        )
    if stored_role not in _ASSIGNABLE_ROLE_VALUES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This invitation has an invalid role. Ask a workspace admin to send a new invitation.",
        )

    invitation = db.scalar(
        select(WorkspaceInvitation)
        .options(selectinload(WorkspaceInvitation.workspace))
        .where(WorkspaceInvitation.token == token)
        .with_for_update()
        .execution_options(populate_existing=True)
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
    if invitation.role not in ASSIGNABLE_ROLES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This invitation has an invalid role. Ask a workspace admin to send a new invitation.",
        )

    existing_member = db.scalar(
        select(WorkspaceMember).where(
            WorkspaceMember.workspace_id == invitation.workspace_id,
            WorkspaceMember.user_id == current_user.id,
        )
    )
    was_added = existing_member is None
    accepted_at = datetime.now(UTC)
    accepted_update = db.execute(
        update(WorkspaceInvitation)
        .where(
            WorkspaceInvitation.id == invitation.id,
            WorkspaceInvitation.status == InvitationStatus.PENDING,
        )
        .values(status=InvitationStatus.ACCEPTED, accepted_at=accepted_at)
    )
    if accepted_update.rowcount != 1:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This invitation has already been processed.",
        )
    if was_added:
        membership = WorkspaceMember(
            workspace_id=invitation.workspace_id,
            user_id=current_user.id,
            role=invitation.role,
        )
        db.add(membership)
        db.flush()
        record_audit(
            db,
            workspace_id=invitation.workspace_id,
            actor_id=current_user.id,
            action="workspace.member_joined",
            entity_type="user",
            entity_id=str(current_user.id),
            summary=(
                f"{current_user.full_name} joined the workspace as "
                f"{membership.role.value}"
            ),
        )
    else:
        membership = existing_member

    workspace_name = invitation.workspace.name
    inviter = db.get(User, invitation.invited_by_id)

    if inviter is not None and inviter.id != current_user.id:
        notify_users(
            db,
            workspace_id=invitation.workspace_id,
            user_ids=[inviter.id],
            notification_type=NotificationType.WORKSPACE_INVITE_ACCEPTED,
            title=f"Invitation accepted: {workspace_name}",
            message=(
                f"{current_user.full_name} accepted your invitation to join "
                f"\"{workspace_name}\" as {membership.role.value}."
            ),
            related_entity_type="workspace",
            related_entity_id=str(invitation.workspace_id),
            exclude_user_ids=[current_user.id],
            dedupe_key_prefix=f"workspace-invite-accepted:{invitation.id}",
        )
    if was_added:
        notify_workspace_members(
            db,
            workspace_id=invitation.workspace_id,
            roles=[WorkspaceRole.OWNER, WorkspaceRole.ADMIN],
            notification_type=NotificationType.WORKSPACE_MEMBER_JOINED,
            title=f"New member joined: {workspace_name}",
            message=(
                f"{current_user.full_name} joined \"{workspace_name}\" as "
                f"{membership.role.value}."
            ),
            related_entity_type="workspace",
            related_entity_id=str(invitation.workspace_id),
            exclude_user_ids=[current_user.id, invitation.invited_by_id],
            dedupe_key_prefix=f"workspace-member-joined:{invitation.id}",
        )
    db.commit()

    email_service = EmailService()

    if (
        inviter is not None
        and inviter.is_active
        and inviter.id != current_user.id
        and authorized_email_recipient_ids(db, invitation.workspace_id, [inviter.id])
    ):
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
                or not authorized_email_recipient_ids(
                    db, invitation.workspace_id, [admin_user.id]
                )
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
    """Change a member's role within the actor's permitted authority."""
    if payload.role not in ASSIGNABLE_ROLES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Workspace ownership must be transferred separately.",
        )
    workspace, memberships = _lock_workspace_and_memberships(
        db,
        actor_membership.workspace_id,
        [actor_membership.user_id, target_user_id],
    )
    if workspace is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workspace not found.",
        )
    actor = memberships.get(actor_membership.user_id)
    if actor is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have access to this workspace.",
        )
    ensure_role_capability(actor.role, Capability.WORKSPACE_MANAGE_ROLES)

    target_membership = memberships.get(target_user_id)
    if target_membership is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workspace member not found.",
        )
    if target_user_id == actor.user_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot change your own workspace role.",
        )
    if target_membership.role == WorkspaceRole.OWNER:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Workspace owner role cannot be changed.",
        )
    if not can_manage_target_role(actor.role, target_membership.role):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the workspace owner can manage another admin.",
        )

    previous_role = target_membership.role
    if previous_role == payload.role:
        user = db.get(User, target_user_id)
        assert user is not None
        return WorkspaceMemberResponse(
            user_id=user.id,
            full_name=user.full_name,
            email=user.email,
            role=target_membership.role,
            joined_at=target_membership.created_at,
        )

    updated = db.execute(
        update(WorkspaceMember)
        .where(
            WorkspaceMember.id == target_membership.id,
            WorkspaceMember.role == previous_role,
        )
        .values(role=payload.role)
    )
    if updated.rowcount != 1:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=_MEMBERSHIP_CHANGED_DETAIL,
        )
    db.refresh(target_membership)
    workspace_name = workspace.name
    notify_users(
        db,
        workspace_id=workspace.id,
        user_ids=[target_user_id],
        notification_type=NotificationType.WORKSPACE_ROLE_CHANGED,
        title=f"Role changed: {workspace_name}",
        message=(
            f"Your role in \"{workspace_name}\" changed from "
            f"{previous_role.value} to {payload.role.value}."
        ),
        related_entity_type="workspace",
        related_entity_id=str(workspace.id),
        exclude_user_ids=[actor.user_id],
    )
    target_user_for_audit = db.get(User, target_user_id)
    target_name = (
        target_user_for_audit.full_name
        if target_user_for_audit is not None
        else "a member"
    )
    record_audit(
        db,
        workspace_id=workspace.id,
        actor_id=actor.user_id,
        action="workspace.role_changed",
        entity_type="user",
        entity_id=str(target_user_id),
        summary=(
            f"Changed {target_name}'s role from {previous_role.value} to "
            f"{payload.role.value}"
        ),
        details=f"Role: {previous_role.value} -> {payload.role.value}",
    )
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
    """Remove a member within the actor's permitted authority."""
    workspace, memberships = _lock_workspace_and_memberships(
        db,
        actor_membership.workspace_id,
        [actor_membership.user_id, target_user_id],
    )
    if workspace is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workspace not found.",
        )
    actor = memberships.get(actor_membership.user_id)
    if actor is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have access to this workspace.",
        )
    ensure_role_capability(actor.role, Capability.WORKSPACE_MANAGE_MEMBERS)

    target_membership = memberships.get(target_user_id)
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
    if target_user_id == actor.user_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot remove yourself from the workspace.",
        )
    if not can_manage_target_role(actor.role, target_membership.role):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the workspace owner can remove another admin.",
        )

    target_user = db.get(User, target_user_id)
    actor_user = db.get(User, actor.user_id)
    workspace_name = workspace.name
    target_membership_id = target_membership.id
    target_role = target_membership.role
    deleted = db.execute(
        delete(WorkspaceMember).where(
            WorkspaceMember.id == target_membership_id,
            WorkspaceMember.role == target_role,
        )
    )
    if deleted.rowcount != 1:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=_MEMBERSHIP_CHANGED_DETAIL,
        )

    notify_users(
        db,
        workspace_id=workspace.id,
        user_ids=[target_user_id],
        notification_type=NotificationType.WORKSPACE_MEMBER_REMOVED,
        title=f"Removed from workspace: {workspace_name}",
        message=(
            f"{actor_user.full_name if actor_user else 'A workspace administrator'} "
            f"removed you from \"{workspace_name}\"."
        ),
        related_entity_type="workspace",
        related_entity_id=str(workspace.id),
        exclude_user_ids=[actor.user_id],
        require_membership=False,
        dedupe_key_prefix=f"workspace-member-removed:{target_membership_id}",
    )
    record_audit(
        db,
        workspace_id=workspace.id,
        actor_id=actor.user_id,
        action="workspace.member_removed",
        entity_type="user",
        entity_id=str(target_user_id),
        summary=(
            f"Removed {target_user.full_name if target_user else 'a member'} "
            f"from the workspace"
        ),
    )
    db.commit()

    if target_user is not None and authorized_email_recipient_ids(
        db, workspace.id, [target_user.id], allow_non_member=True
    ):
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
            idempotency_key=(
                f"workspace-member-removed:{target_membership_id}:"
                f"{target_user.id}"
            ),
        )


def transfer_workspace_ownership(
    db: Session,
    actor_membership: WorkspaceMember,
    payload: WorkspaceOwnershipTransferRequest,
) -> WorkspaceResponse:
    """Atomically transfer ownership to another active workspace member."""
    workspace, memberships = _lock_workspace_and_memberships(
        db,
        actor_membership.workspace_id,
        [actor_membership.user_id, payload.new_owner_id],
    )
    if workspace is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workspace not found.",
        )
    actor = memberships.get(actor_membership.user_id)
    if actor is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have access to this workspace.",
        )
    ensure_role_capability(actor.role, Capability.WORKSPACE_TRANSFER_OWNERSHIP)
    if workspace.owner_id != actor.user_id or actor.role != WorkspaceRole.OWNER:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the workspace owner can transfer ownership.",
        )
    if payload.new_owner_id == actor.user_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You already own this workspace.",
        )
    new_owner_membership = memberships.get(payload.new_owner_id)
    if new_owner_membership is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workspace member not found.",
        )
    new_owner_user = db.get(User, payload.new_owner_id)
    if new_owner_user is None or not new_owner_user.is_active:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Ownership can only transfer to an active workspace member.",
        )
    if new_owner_membership.role == WorkspaceRole.OWNER:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Target member already owns the workspace.",
        )

    actor_user = db.get(User, actor.user_id)
    actor_name = actor_user.full_name if actor_user else "Workspace owner"
    workspace_name = workspace.name
    previous_new_owner_role = new_owner_membership.role
    try:
        workspace_updated = db.execute(
            update(Workspace)
            .where(
                Workspace.id == workspace.id,
                Workspace.owner_id == actor.user_id,
            )
            .values(owner_id=new_owner_user.id)
        )
        if workspace_updated.rowcount != 1:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=_MEMBERSHIP_CHANGED_DETAIL,
            )
        actor_updated = db.execute(
            update(WorkspaceMember)
            .where(
                WorkspaceMember.id == actor.id,
                WorkspaceMember.role == WorkspaceRole.OWNER,
            )
            .values(role=WorkspaceRole.ADMIN)
        )
        if actor_updated.rowcount != 1:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=_MEMBERSHIP_CHANGED_DETAIL,
            )
        new_owner_updated = db.execute(
            update(WorkspaceMember)
            .where(
                WorkspaceMember.id == new_owner_membership.id,
                WorkspaceMember.role == previous_new_owner_role,
            )
            .values(role=WorkspaceRole.OWNER)
        )
        if new_owner_updated.rowcount != 1:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=_MEMBERSHIP_CHANGED_DETAIL,
            )

        # Ownership transfer deliberately notifies the acting previous owner as
        # well as the new owner. This is a documented actor-exclusion exception
        # because both users must confirm their changed access level.
        notify_users(
            db,
            workspace_id=workspace.id,
            user_ids=[actor.user_id],
            notification_type=NotificationType.WORKSPACE_OWNERSHIP_TRANSFERRED,
            title=f"Ownership transferred: {workspace_name}",
            message=(
                f"You transferred ownership of \"{workspace_name}\" to "
                f"{new_owner_user.full_name}. You are now an admin."
            ),
            related_entity_type="workspace",
            related_entity_id=str(workspace.id),
        )
        notify_users(
            db,
            workspace_id=workspace.id,
            user_ids=[new_owner_user.id],
            notification_type=NotificationType.WORKSPACE_OWNERSHIP_TRANSFERRED,
            title=f"You are now the owner: {workspace_name}",
            message=(
                f"{actor_name} transferred ownership of \"{workspace_name}\" to you."
            ),
            related_entity_type="workspace",
            related_entity_id=str(workspace.id),
        )
        record_audit(
            db,
            workspace_id=workspace.id,
            actor_id=actor.user_id,
            action="workspace.ownership_transferred",
            entity_type="workspace",
            entity_id=str(workspace.id),
            summary=f"Transferred ownership to {new_owner_user.full_name}",
        )
        db.commit()
    except Exception:
        db.rollback()
        raise

    db.refresh(workspace)
    db.refresh(actor)
    db.refresh(new_owner_membership)
    return get_workspace_summary(db, actor)


def delete_workspace(db: Session, membership: WorkspaceMember) -> None:
    """Permanently delete a workspace and all workspace-scoped records (owner only)."""
    workspace, memberships = _lock_workspace_and_memberships(
        db, membership.workspace_id, [membership.user_id]
    )
    if workspace is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workspace not found.",
        )
    actor = memberships.get(membership.user_id)
    if actor is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have access to this workspace.",
        )
    ensure_role_capability(actor.role, Capability.WORKSPACE_DELETE)

    ws_id = workspace.id
    event_ids = select(Event.id).where(Event.workspace_id == ws_id)
    project_ids = select(Project.id).where(Project.workspace_id == ws_id)

    db.execute(delete(AuditLog).where(AuditLog.workspace_id == ws_id))
    db.execute(delete(Notification).where(Notification.workspace_id == ws_id))
    db.execute(delete(WorkspaceInvitation).where(WorkspaceInvitation.workspace_id == ws_id))
    db.execute(delete(Note).where(Note.workspace_id == ws_id))
    task_ids = select(Task.id).where(Task.workspace_id == ws_id)
    db.execute(delete(TaskLabel).where(TaskLabel.task_id.in_(task_ids)))
    db.execute(delete(TaskChecklistItem).where(TaskChecklistItem.task_id.in_(task_ids)))
    db.execute(delete(TaskDependency).where(TaskDependency.task_id.in_(task_ids)))
    db.execute(delete(TaskComment).where(TaskComment.workspace_id == ws_id))
    db.execute(delete(Label).where(Label.workspace_id == ws_id))
    db.execute(delete(Task).where(Task.workspace_id == ws_id))
    db.execute(delete(EventParticipant).where(EventParticipant.event_id.in_(event_ids)))
    db.execute(delete(Event).where(Event.workspace_id == ws_id))
    db.execute(delete(ProjectMember).where(ProjectMember.project_id.in_(project_ids)))
    db.execute(delete(Project).where(Project.workspace_id == ws_id))
    db.execute(delete(WorkspaceMember).where(WorkspaceMember.workspace_id == ws_id))
    db.delete(workspace)
    db.commit()
