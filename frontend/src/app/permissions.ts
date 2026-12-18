import { useCallback, useMemo } from "react";
import { ApiError } from "../services/apiClient";
import type { WorkspaceMember, WorkspaceRole } from "../types/api";
import { useWorkspace } from "./WorkspaceContext";

export const WORKSPACE_ROLES: WorkspaceRole[] = [
  "owner",
  "admin",
  "member",
  "viewer",
];

export const ASSIGNABLE_ROLES: Exclude<WorkspaceRole, "owner">[] = [
  "admin",
  "member",
  "viewer",
];

export const ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: "Owner",
  admin: "Admin",
  member: "Member",
  viewer: "Viewer",
};

export type Capability =
  | "workspace.view"
  | "workspace.manage_settings"
  | "workspace.invite_members"
  | "workspace.manage_members"
  | "workspace.manage_roles"
  | "workspace.transfer_ownership"
  | "workspace.delete"
  | "resource.create"
  | "resource.edit"
  | "resource.delete";

const VIEW_CAPABILITIES: ReadonlySet<Capability> = new Set(["workspace.view"]);

const MEMBER_CAPABILITIES: ReadonlySet<Capability> = new Set([
  ...VIEW_CAPABILITIES,
  "resource.create",
  "resource.edit",
  "resource.delete",
]);

const ADMIN_CAPABILITIES: ReadonlySet<Capability> = new Set([
  ...MEMBER_CAPABILITIES,
  "workspace.manage_settings",
  "workspace.invite_members",
  "workspace.manage_members",
  "workspace.manage_roles",
]);

const OWNER_CAPABILITIES: ReadonlySet<Capability> = new Set([
  ...ADMIN_CAPABILITIES,
  "workspace.transfer_ownership",
  "workspace.delete",
]);

// This matrix mirrors backend/app/core/permissions.py.
export const ROLE_CAPABILITIES: Record<WorkspaceRole, ReadonlySet<Capability>> =
  {
    owner: OWNER_CAPABILITIES,
    admin: ADMIN_CAPABILITIES,
    member: MEMBER_CAPABILITIES,
    viewer: VIEW_CAPABILITIES,
  };

export function hasCapability(
  role: WorkspaceRole | null | undefined,
  capability: Capability
): boolean {
  if (!role) return false;
  return ROLE_CAPABILITIES[role]?.has(capability) ?? false;
}

export function canManageTargetRole(
  actorRole: WorkspaceRole | null | undefined,
  targetRole: WorkspaceRole
): boolean {
  if (actorRole === "owner") return targetRole !== "owner";
  if (actorRole === "admin") {
    return targetRole !== "owner" && targetRole !== "admin";
  }
  return false;
}

export function canManageMember(
  actorRole: WorkspaceRole | null | undefined,
  targetRole: WorkspaceRole,
  isSelf: boolean
): boolean {
  return !isSelf && canManageTargetRole(actorRole, targetRole);
}

export function usePermissions() {
  const { activeWorkspace, isLoading, error } = useWorkspace();
  const role = activeWorkspace?.role ?? null;

  return useMemo(() => {
    const can = (capability: Capability) => hasCapability(role, capability);

    return {
      activeWorkspace,
      role,
      isLoading,
      error,
      can,
      canViewWorkspace: can("workspace.view"),
      canManageSettings: can("workspace.manage_settings"),
      canInviteMembers: can("workspace.invite_members"),
      canManageMembers: can("workspace.manage_members"),
      canManageRoles: can("workspace.manage_roles"),
      canTransferOwnership: can("workspace.transfer_ownership"),
      canDeleteWorkspace: can("workspace.delete"),
      canCreateResources: can("resource.create"),
      canEditResources: can("resource.edit"),
      canDeleteResources: can("resource.delete"),
      canWriteResources:
        can("resource.create") &&
        can("resource.edit") &&
        can("resource.delete"),
      canManageTargetRole: (targetRole: WorkspaceRole) =>
        canManageTargetRole(role, targetRole),
      canManageMember: (
        member: Pick<WorkspaceMember, "user_id" | "role">,
        currentUserId: string | null | undefined
      ) => canManageMember(role, member.role, member.user_id === currentUserId),
    };
  }, [activeWorkspace, role, isLoading, error]);
}

/**
 * Return a user-facing action error and silently refresh workspace roles on 403
 * so controls do not stay stale after a remote role or ownership change.
 */
export function usePermissionErrorHandler() {
  const { refreshWorkspaces } = useWorkspace();

  return useCallback(
    (err: unknown, fallback: string): string => {
      if (err instanceof ApiError && err.status === 403) {
        void refreshWorkspaces();
      }
      return err instanceof Error ? err.message : fallback;
    },
    [refreshWorkspaces]
  );
}
