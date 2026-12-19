import { useCallback, useMemo } from "react";
import { ApiError } from "../services/apiClient";
import type {
  Note,
  Task,
  TaskStatus,
  WorkspaceEvent,
  WorkspaceMember,
  WorkspaceRole,
} from "../types/api";
import { useAuth } from "./AuthContext";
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
  | "resource.delete"
  | "task.view"
  | "task.create"
  | "task.edit_details"
  | "task.change_status"
  | "task.reassign"
  | "project.view"
  | "project.create"
  | "project.edit"
  | "project.manage_members"
  | "project.change_status"
  | "project.archive"
  | "event.view"
  | "event.create"
  | "event.edit"
  | "event.manage_participants"
  | "event.archive"
  | "note.view"
  | "note.create"
  | "note.edit"
  | "note.delete"
  | "audit.view";

const VIEW_CAPABILITIES: ReadonlySet<Capability> = new Set([
  "workspace.view",
  "task.view",
  "project.view",
  "event.view",
  "audit.view",
]);

const MEMBER_CAPABILITIES: ReadonlySet<Capability> = new Set([
  ...VIEW_CAPABILITIES,
  "task.create",
  "task.edit_details",
  "task.change_status",
  "task.reassign",
  "note.view",
  "note.create",
  "note.edit",
  "note.delete",
]);

const ADMIN_CAPABILITIES: ReadonlySet<Capability> = new Set([
  ...MEMBER_CAPABILITIES,
  "workspace.manage_settings",
  "workspace.invite_members",
  "workspace.manage_members",
  "workspace.manage_roles",
  "project.manage_members",
  "project.change_status",
  "event.manage_participants",
]);

const OWNER_CAPABILITIES: ReadonlySet<Capability> = new Set([
  ...ADMIN_CAPABILITIES,
  "workspace.transfer_ownership",
  "workspace.delete",
  "project.create",
  "project.edit",
  "project.archive",
  "event.create",
  "event.edit",
  "event.archive",
]);

// This matrix mirrors backend/app/core/permissions.py.
export const ROLE_CAPABILITIES: Record<WorkspaceRole, ReadonlySet<Capability>> =
  {
    owner: OWNER_CAPABILITIES,
    admin: ADMIN_CAPABILITIES,
    member: MEMBER_CAPABILITIES,
    viewer: VIEW_CAPABILITIES,
  };

export const TASK_STATUS_TRANSITIONS: Record<TaskStatus, TaskStatus[]> = {
  todo: ["in_progress"],
  in_progress: ["blocked", "completed"],
  blocked: ["in_progress"],
  completed: ["todo"],
};

export function allowedTaskStatusOptions(current: TaskStatus): TaskStatus[] {
  return [current, ...TASK_STATUS_TRANSITIONS[current]];
}

export function isTaskStatusTransitionAllowed(
  from: TaskStatus,
  to: TaskStatus
): boolean {
  return from === to || TASK_STATUS_TRANSITIONS[from].includes(to);
}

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
  const { user } = useAuth();
  const role = activeWorkspace?.role ?? null;
  const userId = user?.id ?? null;

  return useMemo(() => {
    const can = (capability: Capability) => hasCapability(role, capability);
    const isOwner = role === "owner";
    const isAdmin = role === "admin";
    const isMember = role === "member";
    const isViewer = role === "viewer";

    const canEditTaskDetails = (task: Pick<Task, "created_by">) =>
      isOwner ||
      isAdmin ||
      (isMember && task.created_by.user_id === userId);

    const canChangeTaskStatus = (
      task: Pick<Task, "created_by" | "assignee">
    ) =>
      isOwner ||
      isAdmin ||
      (isMember &&
        (task.created_by.user_id === userId ||
          task.assignee?.user_id === userId));

    const canReassignTask = (task: Pick<Task, "created_by">) =>
      isOwner || isAdmin || (isMember && task.created_by.user_id === userId);

    const canEditNote = (note: Pick<Note, "created_by">) =>
      can("note.view") && note.created_by.user_id === userId;

    const canDeleteNote = (note: Pick<Note, "created_by">) =>
      can("note.view") && note.created_by.user_id === userId;

    const canCreateTasks = can("task.create");
    const canCreateProjects = can("project.create");
    const canEditProjectDetails = can("project.edit");
    const canManageProjectMembers = can("project.manage_members");
    const canChangeProjectStatus = can("project.change_status");
    const canArchiveProjects = can("project.archive");
    const canCreateEvents = can("event.create");
    const canEditEventDetails = can("event.edit");
    const canManageEventParticipants = can("event.manage_participants");
    const canArchiveEvents = can("event.archive");
    const canViewNotes = can("note.view");
    const canCreateNotes = can("note.create");
    const canViewAudit = can("audit.view");

    return {
      activeWorkspace,
      role,
      userId,
      isOwner,
      isAdmin,
      isMember,
      isViewer,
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
      canCreateResources:
        canCreateTasks ||
        canCreateProjects ||
        canCreateEvents ||
        canCreateNotes,
      canWriteResources: !isViewer,
      canCreateTasks,
      canEditTaskDetails,
      canChangeTaskStatus,
      canReassignTask,
      canDeleteTask: false,
      canCreateProjects,
      canEditProjectDetails,
      canManageProjectMembers,
      canChangeProjectStatus,
      canArchiveProjects,
      canViewArchivedProjects: isOwner,
      canCreateEvents,
      canEditEventDetails,
      canManageEventParticipants,
      canArchiveEvents,
      canViewArchivedEvents: isOwner,
      canViewNotes,
      canCreateNotes,
      canEditNote,
      canDeleteNote,
      canViewAudit,
      canViewArchived: isOwner,
      canManageTargetRole: (targetRole: WorkspaceRole) =>
        canManageTargetRole(role, targetRole),
      canManageMember: (
        member: Pick<WorkspaceMember, "user_id" | "role">,
        currentUserId: string | null | undefined
      ) => canManageMember(role, member.role, member.user_id === currentUserId),
    };
  }, [activeWorkspace, role, userId, isLoading, error]);
}

export function isArchivedResource(
  resource: Pick<WorkspaceEvent, "is_archived">
): boolean {
  return Boolean(resource.is_archived);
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
