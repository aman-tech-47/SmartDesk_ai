export type WorkspaceRole = "owner" | "admin" | "member";

export type TaskStatus = "todo" | "in_progress" | "blocked" | "completed";
export type TaskPriority = "low" | "medium" | "high";
export type TaskDueFilter = "overdue" | "today" | "upcoming" | "no_due_date";

export interface User {
  id: string;
  full_name: string;
  email: string;
  is_active: boolean;
  created_at: string;
}

export interface AuthResponse {
  user: User;
  access_token: string;
  token_type: string;
}

export interface Workspace {
  id: string;
  name: string;
  owner_id: string;
  role: WorkspaceRole;
  member_count: number;
  created_at: string;
}

export interface WorkspaceMember {
  user_id: string;
  full_name: string;
  email: string;
  role: WorkspaceRole;
  joined_at: string;
}

export interface TaskUserSummary {
  user_id: string;
  full_name: string;
  email: string;
}

export interface Task {
  id: string;
  workspace_id: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  due_date: string | null;
  assignee: TaskUserSummary | null;
  created_by: TaskUserSummary;
  is_overdue: boolean;
  created_at: string;
  updated_at: string;
}

export interface TaskListResponse {
  items: Task[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface TaskCreatePayload {
  workspace_id: string;
  title: string;
  description?: string | null;
  status?: TaskStatus;
  priority?: TaskPriority;
  due_date?: string | null;
  assignee_id?: string | null;
}

export interface TaskUpdatePayload {
  title?: string;
  description?: string | null;
  status?: TaskStatus;
  priority?: TaskPriority;
  due_date?: string | null;
  assignee_id?: string | null;
}

export interface TaskQueryParams {
  workspace_id: string;
  search?: string;
  status?: TaskStatus | "";
  priority?: TaskPriority | "";
  assignee_id?: string;
  assigned_to_me?: boolean;
  due_filter?: TaskDueFilter | "";
  page?: number;
  page_size?: number;
}

export interface DashboardTaskCounts {
  total: number;
  todo: number;
  in_progress: number;
  blocked: number;
  completed: number;
  overdue: number;
}

export interface DashboardSummary {
  workspace_id: string;
  counts: DashboardTaskCounts;
  upcoming_deadlines: Task[];
}
