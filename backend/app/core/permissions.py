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


_VIEW_CAPABILITIES = frozenset({Capability.WORKSPACE_VIEW})
_MEMBER_CAPABILITIES = _VIEW_CAPABILITIES | frozenset(
    {
        Capability.RESOURCE_CREATE,
        Capability.RESOURCE_EDIT,
        Capability.RESOURCE_DELETE,
    }
)
_ADMIN_CAPABILITIES = _MEMBER_CAPABILITIES | frozenset(
    {
        Capability.WORKSPACE_MANAGE_SETTINGS,
        Capability.WORKSPACE_INVITE_MEMBERS,
        Capability.WORKSPACE_MANAGE_MEMBERS,
        Capability.WORKSPACE_MANAGE_ROLES,
    }
)
_OWNER_CAPABILITIES = _ADMIN_CAPABILITIES | frozenset(
    {
        Capability.WORKSPACE_TRANSFER_OWNERSHIP,
        Capability.WORKSPACE_DELETE,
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
