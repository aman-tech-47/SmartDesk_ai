import type { AuditLog } from "../../types/api";

export type ActivityCategory =
  | "task"
  | "project"
  | "event"
  | "note"
  | "workspace"
  | "other";

export const ACTIVITY_CATEGORY_LABELS: Record<ActivityCategory, string> = {
  task: "Tasks",
  project: "Projects",
  event: "Events",
  note: "Notes",
  workspace: "Workspace",
  other: "Activity",
};

const CATEGORY_BY_ENTITY_TYPE: Record<string, ActivityCategory> = {
  task: "task",
  project: "project",
  event: "event",
  note: "note",
  workspace: "workspace",
  user: "workspace",
  workspace_invite: "workspace",
  label: "task",
};

const ACTION_LABELS: Record<string, string> = {
  created: "Created",
  updated: "Updated",
  assigned: "Assigned",
  reassigned: "Reassigned",
  unassigned: "Unassigned",
  status_changed: "Status changed",
  completed: "Completed",
  reopened: "Reopened",
  priority_changed: "Priority changed",
  due_date_changed: "Due date changed",
  labels_changed: "Labels changed",
  dependency_added: "Dependency added",
  dependency_removed: "Dependency removed",
  checklist_item_added: "Checklist item added",
  checklist_item_updated: "Checklist item updated",
  checklist_item_toggled: "Checklist item toggled",
  checklist_item_removed: "Checklist item removed",
  comment_created: "Comment added",
  comment_updated: "Comment edited",
  comment_deleted: "Comment deleted",
  deleted: "Deleted",
  archived: "Archived",
  restored: "Restored",
  member_added: "Member added",
  member_removed: "Member removed",
  member_invited: "Member invited",
  member_joined: "Member joined",
  participant_added: "Participant added",
  participant_removed: "Participant removed",
  role_changed: "Role changed",
  ownership_transferred: "Ownership transferred",
};

export function getActivityCategory(entityType: string): ActivityCategory {
  return CATEGORY_BY_ENTITY_TYPE[entityType] ?? "other";
}

export function getActivityCategoryLabel(entityType: string): string {
  return ACTIVITY_CATEGORY_LABELS[getActivityCategory(entityType)];
}

export function getActivityActionLabel(action: string): string {
  const segments = action.split(".");
  const last = segments[segments.length - 1] ?? action;
  return ACTION_LABELS[last] ?? last.replace(/_/g, " ");
}

export function getInitials(name: string | null | undefined): string {
  const parts = (name || "?").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return parts
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
}

export interface AuditNavigationPermissions {
  canViewTasks: boolean;
  canViewProjects: boolean;
  canViewEvents: boolean;
  canViewNotes: boolean;
  isOwner: boolean;
}

export function getAuditResourceRoute(
  entry: AuditLog,
  permissions: AuditNavigationPermissions
): string | null {
  if (!entry.resource_available || !entry.entity_id) return null;
  switch (entry.entity_type) {
    case "task":
      return permissions.canViewTasks
        ? `/app/tasks/${entry.entity_id}`
        : null;
    case "project":
      if (!permissions.canViewProjects) return null;
      if (entry.action.endsWith(".archived") && !permissions.isOwner) return null;
      return `/app/projects/${entry.entity_id}`;
    case "event":
      if (!permissions.canViewEvents) return null;
      if (entry.action.endsWith(".archived") && !permissions.isOwner) return null;
      return `/app/events/${entry.entity_id}`;
    case "note":
      if (
        !permissions.canViewNotes ||
        entry.action.startsWith("note.deleted")
      ) {
        return null;
      }
      return `/app/notes/${entry.entity_id}`;
    default:
      return null;
  }
}

export function formatAuditDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Unknown time";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function groupAuditByDate(
  entries: AuditLog[]
): Array<{ label: "Today" | "Yesterday" | "Earlier"; items: AuditLog[] }> {
  const now = new Date();
  const todayStart = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  ).getTime();
  const yesterdayStart = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - 1
  ).getTime();

  const buckets: Record<"Today" | "Yesterday" | "Earlier", AuditLog[]> = {
    Today: [],
    Yesterday: [],
    Earlier: [],
  };

  for (const entry of entries) {
    const timestamp = new Date(entry.created_at).getTime();
    if (timestamp >= todayStart) {
      buckets.Today.push(entry);
    } else if (timestamp >= yesterdayStart) {
      buckets.Yesterday.push(entry);
    } else {
      buckets.Earlier.push(entry);
    }
  }

  return (["Today", "Yesterday", "Earlier"] as const)
    .filter((label) => buckets[label].length > 0)
    .map((label) => ({ label, items: buckets[label] }));
}
