export type WorkspaceRole = "owner" | "admin" | "member" | "viewer";
export type AssignableWorkspaceRole = Exclude<WorkspaceRole, "owner">;

export type TaskStatus = "todo" | "in_progress" | "blocked" | "completed";
export type TaskPriority = "low" | "medium" | "high" | "critical";
export type TaskDueFilter = "overdue" | "today" | "upcoming" | "no_due_date";
export type TaskSort =
  | "due_date"
  | "priority"
  | "title"
  | "created_at"
  | "updated_at";
export type TaskOrder = "asc" | "desc";

export type ProjectStatus = "planned" | "active" | "completed" | "archived";
export type EventTimeFilter = "all" | "upcoming" | "past";

export interface User {
  id: string;
  full_name: string;
  email: string;
  is_active: boolean;
  is_email_verified: boolean;
  created_at: string;
}

export interface RegisterResponse {
  user: User;
  verification_required: boolean;
  message: string;
}

export interface MessageResponse {
  message: string;
}

export interface EmailPreferences {
  workspace_emails: boolean;
  task_emails: boolean;
  project_emails: boolean;
  calendar_emails: boolean;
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

export interface TaskLabelSummary {
  id: string;
  name: string;
  color?: string | null;
}

export interface TaskChecklistItem {
  id: string;
  task_id: string;
  title: string;
  is_done: boolean;
  position: number;
  created_by_id: string;
  created_at: string;
  updated_at: string;
}

export interface TaskDependencySummary {
  id: string;
  workspace_id: string;
  title: string;
  status: TaskStatus;
  is_archived: boolean;
}

export interface TaskComment {
  id: string;
  workspace_id: string;
  task_id: string;
  body: string;
  author: TaskUserSummary;
  created_at: string;
  updated_at: string;
  edited_at: string | null;
}

export interface TaskCommentListResponse {
  items: TaskComment[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface TaskDependencyListResponse {
  blocked_by: TaskDependencySummary[];
  blocks: TaskDependencySummary[];
}

export interface Label {
  id: string;
  workspace_id: string;
  name: string;
  color: string | null;
  created_at: string;
  updated_at: string;
}

export interface LabelListResponse {
  items: Label[];
  total: number;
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
  assignee_is_workspace_member?: boolean | null;
  project: TaskProjectSummary | null;
  event: TaskEventSummary | null;
  created_by: TaskUserSummary;
  labels?: TaskLabelSummary[];
  checklist_items?: TaskChecklistItem[];
  checklist_total?: number;
  checklist_done?: number;
  blocked_by?: TaskDependencySummary[];
  blocks?: TaskDependencySummary[];
  comment_count?: number;
  is_overdue: boolean;
  is_archived: boolean;
  archived_at: string | null;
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
  label_ids?: string[];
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
  label_ids?: string[];
}

export interface TaskQueryParams {
  workspace_id: string;
  search?: string;
  status?: TaskStatus | "";
  priority?: TaskPriority | "";
  assignee_id?: string;
  assigned_to_me?: boolean;
  unassigned?: boolean;
  created_by_id?: string;
  created_by_me?: boolean;
  label_id?: string;
  project_id?: string;
  event_id?: string;
  due_filter?: TaskDueFilter | "";
  timezone_offset_minutes?: number;
  sort?: TaskSort;
  order?: TaskOrder | "";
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
  is_archived: boolean;
  archived_at: string | null;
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
  is_archived: boolean;
  archived_at: string | null;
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
  archived?: boolean;
  page?: number;
  page_size?: number;
}

export type DashboardRange = "today" | "week" | "month" | "all";

export interface DashboardTaskCounts {
  total: number;
  todo: number;
  in_progress: number;
  blocked: number;
  completed: number;
  overdue: number;
}

export interface DashboardOverviewCounts {
  members: number;
  active_projects: number;
  upcoming_events: number;
}

export interface DashboardMyWork {
  assigned: Task[];
  created: Task[];
  recently_completed: Task[];
  overdue: Task[];
  due_soon: Task[];
}

export interface DashboardSummary {
  workspace_id: string;
  counts: DashboardTaskCounts;
  overview?: DashboardOverviewCounts;
  my_work?: DashboardMyWork;
  upcoming_deadlines: Task[];
  overdue_deadlines?: Task[];
  active_projects: Project[];
  upcoming_events: WorkspaceEvent[];
  recent_activity?: AuditLog[];
}

export type CalendarItemType = "task" | "event";

export interface CalendarItem {
  id: string;
  item_type: CalendarItemType;
  title: string;
  starts_at: string;
  ends_at: string | null;
  timezone: string;
  status: TaskStatus | null;
  priority: TaskPriority | null;
  is_overdue: boolean;
  is_past: boolean;
  location_or_url: string | null;
  project_name: string | null;
  event_title: string | null;
}

export interface CalendarResponse {
  workspace_id: string;
  from_at: string;
  to_at: string;
  items: CalendarItem[];
}

export interface Note {
  id: string;
  workspace_id: string;
  title: string;
  content: string;
  project: TaskProjectSummary | null;
  event: TaskEventSummary | null;
  created_by: TaskUserSummary;
  created_at: string;
  updated_at: string;
}

export interface NoteListResponse {
  items: Note[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface NoteCreatePayload {
  workspace_id: string;
  title: string;
  content?: string;
  project_id?: string | null;
  event_id?: string | null;
}

export interface NoteUpdatePayload {
  title?: string;
  content?: string;
  project_id?: string | null;
  event_id?: string | null;
}

export interface NoteQueryParams {
  workspace_id: string;
  search?: string;
  project_id?: string;
  event_id?: string;
  page?: number;
  page_size?: number;
}

export type InvitationStatus = "pending" | "accepted" | "revoked";

export interface WorkspaceInvitation {
  id: string;
  workspace_id: string;
  email: string;
  role: WorkspaceRole;
  token: string;
  status: InvitationStatus;
  invited_by_name: string;
  created_at: string;
  accepted_at: string | null;
}

export interface WorkspaceInvitePreview {
  workspace_id: string;
  workspace_name: string;
  email: string;
  role: WorkspaceRole;
  status: InvitationStatus;
  invited_by_name: string;
}

export type NotificationType =
  | "task_assigned"
  | "task_completed"
  | "task_due_soon"
  | "task_overdue"
  | "task_reopened"
  | "task_priority_changed"
  | "task_due_date_changed"
  | "task_comment_added"
  | "task_dependency_completed"
  | "task_checklist_updated"
  | "workspace_invite"
  | "workspace_invite_accepted"
  | "workspace_member_joined"
  | "workspace_member_removed"
  | "workspace_role_changed"
  | "workspace_ownership_transferred"
  | "project_member_added"
  | "project_status_changed"
  | "project_completed"
  | "project_due_soon"
  | "event_participant_added"
  | "event_updated"
  | "event_cancelled"
  | "event_reminder";

export interface AppNotification {
  id: string;
  user_id: string;
  workspace_id: string;
  type: NotificationType;
  title: string;
  message: string;
  related_entity_type: string | null;
  related_entity_id: string | null;
  is_read: boolean;
  created_at: string;
}

export interface NotificationListResponse {
  items: AppNotification[];
  unread_count: number;
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface ReportTaskSummary {
  total: number;
  todo: number;
  in_progress: number;
  blocked: number;
  completed: number;
  overdue: number;
  completion_rate: number;
}

export interface ReportSummary {
  workspace_id: string;
  task_summary: ReportTaskSummary;
  projects: Project[];
  upcoming_events: WorkspaceEvent[];
}

export interface ReportQueryParams {
  workspace_id: string;
  member_id?: string;
  from_date?: string;
  to_date?: string;
}

export type SearchEntityType = "task" | "project" | "event" | "note";

export interface SearchResultItem {
  entity_type: SearchEntityType;
  id: string;
  title: string;
  subtitle: string | null;
}

export interface GlobalSearchResponse {
  query: string;
  results: SearchResultItem[];
}

export interface AuditLog {
  id: string;
  workspace_id: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  summary: string;
  details: string | null;
  actor: TaskUserSummary | null;
  created_at: string;
  resource_available?: boolean;
}

export interface AuditLogQueryParams {
  workspace_id: string;
  page?: number;
  page_size?: number;
  category?: string;
  actor_id?: string;
  from_date?: string;
  to_date?: string;
  entity_type?: string;
  entity_id?: string;
}

export interface AuditLogListResponse {
  items: AuditLog[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}
