from enum import StrEnum

from fastapi import HTTPException, status

from app.models.workspace import WorkspaceRole


class Capability(StrEnum):
    """Central list of workspace capabilities checked by backend authorization."""

    WORKSPACE_VIEW = "workspace.view"
    WORKSPACE_MANAGE_SETTINGS = "workspace.manage_settings"
    WORKSPACE_INVITE_MEMBERS = "workspace.invite_members"
    WORKSPACE_MANAGE_MEMBERS = "workspace.manage_members"
    WORKSPACE_MANAGE_ROLES = "workspace.manage_roles"
    WORKSPACE_TRANSFER_OWNERSHIP = "workspace.transfer_ownership"
    WORKSPACE_DELETE = "workspace.delete"
    RESOURCE_CREATE = "resource.create"
    RESOURCE_EDIT = "resource.edit"
    RESOURCE_DELETE = "resource.delete"
    TASK_VIEW = "task.view"
    TASK_CREATE = "task.create"
    TASK_EDIT_DETAILS = "task.edit_details"
    TASK_CHANGE_STATUS = "task.change_status"
    TASK_REASSIGN = "task.reassign"
    PROJECT_VIEW = "project.view"
    PROJECT_CREATE = "project.create"
    PROJECT_EDIT = "project.edit"
    PROJECT_MANAGE_MEMBERS = "project.manage_members"
    PROJECT_CHANGE_STATUS = "project.change_status"
    PROJECT_ARCHIVE = "project.archive"
    EVENT_VIEW = "event.view"
    EVENT_CREATE = "event.create"
    EVENT_EDIT = "event.edit"
    EVENT_MANAGE_PARTICIPANTS = "event.manage_participants"
    EVENT_ARCHIVE = "event.archive"
    NOTE_VIEW = "note.view"
    NOTE_CREATE = "note.create"
    NOTE_EDIT = "note.edit"
    NOTE_DELETE = "note.delete"
    AUDIT_VIEW = "audit.view"


_VIEW_CAPABILITIES = frozenset(
    {
        Capability.WORKSPACE_VIEW,
        Capability.TASK_VIEW,
        Capability.PROJECT_VIEW,
        Capability.EVENT_VIEW,
        Capability.AUDIT_VIEW,
    }
)
_MEMBER_CAPABILITIES = _VIEW_CAPABILITIES | frozenset(
    {
        Capability.TASK_CREATE,
        Capability.TASK_EDIT_DETAILS,
        Capability.TASK_CHANGE_STATUS,
        Capability.TASK_REASSIGN,
        Capability.NOTE_VIEW,
        Capability.NOTE_CREATE,
        Capability.NOTE_EDIT,
        Capability.NOTE_DELETE,
    }
)
_ADMIN_CAPABILITIES = _MEMBER_CAPABILITIES | frozenset(
    {
        Capability.WORKSPACE_MANAGE_SETTINGS,
        Capability.WORKSPACE_INVITE_MEMBERS,
        Capability.WORKSPACE_MANAGE_MEMBERS,
        Capability.WORKSPACE_MANAGE_ROLES,
        Capability.PROJECT_MANAGE_MEMBERS,
        Capability.PROJECT_CHANGE_STATUS,
        Capability.EVENT_MANAGE_PARTICIPANTS,
    }
)
_OWNER_CAPABILITIES = _ADMIN_CAPABILITIES | frozenset(
    {
        Capability.WORKSPACE_TRANSFER_OWNERSHIP,
        Capability.WORKSPACE_DELETE,
        Capability.PROJECT_CREATE,
        Capability.PROJECT_EDIT,
        Capability.PROJECT_ARCHIVE,
        Capability.EVENT_CREATE,
        Capability.EVENT_EDIT,
        Capability.EVENT_ARCHIVE,
    }
)

ROLE_CAPABILITIES: dict[WorkspaceRole, frozenset[Capability]] = {
    WorkspaceRole.OWNER: _OWNER_CAPABILITIES,
    WorkspaceRole.ADMIN: _ADMIN_CAPABILITIES,
    WorkspaceRole.MEMBER: _MEMBER_CAPABILITIES,
    WorkspaceRole.VIEWER: _VIEW_CAPABILITIES,
}

ASSIGNABLE_ROLES: frozenset[WorkspaceRole] = frozenset(
    {WorkspaceRole.ADMIN, WorkspaceRole.MEMBER, WorkspaceRole.VIEWER}
)


def has_capability(role: WorkspaceRole, capability: Capability) -> bool:
    """Return True when the workspace role grants the capability."""
    return capability in ROLE_CAPABILITIES.get(role, frozenset())


def ensure_role_capability(
    role: WorkspaceRole,
    capability: Capability,
    detail: str = "You do not have permission to perform this action.",
) -> None:
    """Raise 403 when the role does not grant the required capability."""
    if not has_capability(role, capability):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=detail)


def can_manage_target_role(actor_role: WorkspaceRole, target_role: WorkspaceRole) -> bool:
    """Return True when actor may change or remove a member with target_role."""
    if actor_role == WorkspaceRole.OWNER:
        return target_role != WorkspaceRole.OWNER
    if actor_role == WorkspaceRole.ADMIN:
        return target_role not in (WorkspaceRole.OWNER, WorkspaceRole.ADMIN)
    return False
