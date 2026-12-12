export type WorkspaceRole = "owner" | "admin" | "member";

export type TaskStatus = "todo" | "in_progress" | "blocked" | "completed";
export type TaskPriority = "low" | "medium" | "high";
export type TaskDueFilter = "overdue" | "today" | "upcoming" | "no_due_date";

export type ProjectStatus = "planned" | "active" | "completed" | "archived";
export type EventTimeFilter = "all" | "upcoming" | "past";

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

export interface TaskProjectSummary {
  id: string;
  name: string;
}

export interface TaskEventSummary {
  id: string;
  title: string;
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
  project: TaskProjectSummary | null;
  event: TaskEventSummary | null;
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
  project_id?: string | null;
  event_id?: string | null;
}

export interface TaskUpdatePayload {
  title?: string;
  description?: string | null;
  status?: TaskStatus;
  priority?: TaskPriority;
  due_date?: string | null;
  assignee_id?: string | null;
  project_id?: string | null;
  event_id?: string | null;
}

export interface TaskQueryParams {
  workspace_id: string;
  search?: string;
  status?: TaskStatus | "";
  priority?: TaskPriority | "";
  assignee_id?: string;
  assigned_to_me?: boolean;
  project_id?: string;
  event_id?: string;
  due_filter?: TaskDueFilter | "";
  page?: number;
  page_size?: number;
}

export interface Project {
  id: string;
  workspace_id: string;
  name: string;
  description: string | null;
  status: ProjectStatus;
  start_date: string | null;
  due_date: string | null;
  member_count: number;
  members: TaskUserSummary[];
  total_tasks: number;
  completed_tasks: number;
  progress_percent: number;
  created_by: TaskUserSummary;
  created_at: string;
  updated_at: string;
}

export interface ProjectDetail extends Project {
  tasks: Task[];
}

export interface ProjectListResponse {
  items: Project[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface ProjectCreatePayload {
  workspace_id: string;
  name: string;
  description?: string | null;
  status?: ProjectStatus;
  start_date?: string | null;
  due_date?: string | null;
  member_ids?: string[];
}

export interface ProjectUpdatePayload {
  name?: string;
  description?: string | null;
  status?: ProjectStatus;
  start_date?: string | null;
  due_date?: string | null;
  member_ids?: string[];
}

export interface ProjectQueryParams {
  workspace_id: string;
  search?: string;
  status?: ProjectStatus | "";
  page?: number;
  page_size?: number;
}

export interface WorkspaceEvent {
  id: string;
  workspace_id: string;
  title: string;
  description: string | null;
  starts_at: string;
  ends_at: string;
  timezone: string;
  location_or_url: string | null;
  is_past: boolean;
  participant_count: number;
  participants: TaskUserSummary[];
  total_tasks: number;
  completed_tasks: number;
  readiness_percent: number;
  created_by: TaskUserSummary;
  created_at: string;
  updated_at: string;
}

export interface WorkspaceEventDetail extends WorkspaceEvent {
  tasks: Task[];
}

export interface EventListResponse {
  items: WorkspaceEvent[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface EventCreatePayload {
  workspace_id: string;
  title: string;
  description?: string | null;
  starts_at: string;
  ends_at: string;
  timezone: string;
  location_or_url?: string | null;
  participant_ids?: string[];
}

export interface EventUpdatePayload {
  title?: string;
  description?: string | null;
  starts_at?: string;
  ends_at?: string;
  timezone?: string;
  location_or_url?: string | null;
  participant_ids?: string[];
}

export interface EventQueryParams {
  workspace_id: string;
  search?: string;
  time_filter?: EventTimeFilter;
  from_date?: string;
  to_date?: string;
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
  active_projects: Project[];
  upcoming_events: WorkspaceEvent[];
}
