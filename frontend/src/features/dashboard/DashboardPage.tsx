import {
  AlertTriangle,
  ArrowRight,
  Ban,
  CalendarClock,
  CheckCircle2,
  CheckSquare,
  Clock,
  FolderKanban,
  History,
  ListChecks,
  MapPin,
  Plus,
  Sparkles,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../../app/AuthContext";
import { useWorkspace } from "../../app/WorkspaceContext";
import { usePermissions } from "../../app/permissions";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorAlert } from "../../components/ui/ErrorAlert";
import { LoadingState } from "../../components/ui/LoadingState";
import { ProgressBar } from "../../components/ui/ProgressBar";
import { dashboardApi } from "../../services/dashboardApi";
import type {
  AuditLog,
  DashboardRange,
  DashboardSummary,
  Task,
} from "../../types/api";
import {
  formatAuditDateTime,
  getActivityActionLabel,
  getActivityCategory,
  getActivityCategoryLabel,
  getAuditResourceRoute,
  getInitials,
} from "../audit/auditHelpers";
import { EventFormModal } from "../events/EventFormModal";
import { formatEventDateTime, isHttpUrl } from "../events/EventHelpers";
import { ProjectFormModal } from "../projects/ProjectFormModal";
import { ProjectStatusBadge, formatDateOnly } from "../projects/ProjectBadges";
import {
  formatDueDate,
  TaskPriorityBadge,
  TaskStatusBadge,
} from "../tasks/TaskBadges";
import { TaskFormModal } from "../tasks/TaskFormModal";

type MyWorkTab =
  | "assigned"
  | "created"
  | "overdue"
  | "due_soon"
  | "recently_completed";

const MY_WORK_TABS: Array<{ key: MyWorkTab; label: string }> = [
  { key: "assigned", label: "Assigned to me" },
  { key: "created", label: "Created by me" },
  { key: "overdue", label: "Overdue" },
  { key: "due_soon", label: "Due soon" },
  { key: "recently_completed", label: "Recently completed" },
];

const MY_WORK_EMPTY: Record<MyWorkTab, { title: string; description: string }> = {
  assigned: {
    title: "No assigned tasks",
    description: "Tasks assigned to you will appear here.",
  },
  created: {
    title: "No created tasks",
    description: "Tasks you create will appear here.",
  },
  overdue: {
    title: "No overdue tasks",
    description: "You have no overdue tasks that need attention.",
  },
  due_soon: {
    title: "Nothing due soon",
    description: "Tasks due in the next 7 days will appear here.",
  },
  recently_completed: {
    title: "No recently completed tasks",
    description: "Tasks completed in the last 7 days will appear here.",
  },
};

function getInitial(name: string | undefined): string {
  return (name || "?").trim().charAt(0).toUpperCase() || "?";
}

function getEventDateParts(iso: string, timezone?: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      ...(timezone ? { timeZone: timezone } : {}),
    });
    const parts = formatter.formatToParts(date);
    const month = parts.find((part) => part.type === "month")?.value ?? "";
    const day = parts.find((part) => part.type === "day")?.value ?? "";
    return { month, day };
  } catch {
    return {
      month: date.toLocaleDateString(undefined, { month: "short" }),
      day: String(date.getDate()),
    };
  }
}

function EventDateChip({ iso, timezone }: { iso: string; timezone?: string }) {
  const parts = getEventDateParts(iso, timezone);
  if (!parts) return null;
  return (
    <span className="event-date-chip" aria-hidden="true">
      <span className="event-date-chip-month">{parts.month}</span>
      <span className="event-date-chip-day">{parts.day}</span>
    </span>
  );
}

function DashboardTaskItem({
  task,
  emphasizeOverdue = false,
}: {
  task: Task;
  emphasizeOverdue?: boolean;
}) {
  const overdue = emphasizeOverdue || task.is_overdue;
  return (
    <li className="deadline-item">
      <div className="deadline-main">
        <div className="deadline-title-row">
          <Link to={`/app/tasks/${task.id}`} className="task-title-link">
            {task.title}
          </Link>
        </div>
        <div className="deadline-meta">
          <span className={`meta-inline ${overdue ? "text-danger" : ""}`}>
            <CalendarClock size={13} aria-hidden="true" />
            {task.due_date ? `Due ${formatDueDate(task.due_date)}` : "No due date"}
          </span>
          {task.project && (
            <Link
              to={`/app/projects/${task.project.id}`}
              className="context-chip"
            >
              {task.project.name}
            </Link>
          )}
          {task.assignee && (
            <span className="meta-inline">
              <span className="avatar-initial" aria-hidden="true">
                {getInitial(task.assignee.full_name)}
              </span>
              {task.assignee.full_name}
            </span>
          )}
        </div>
      </div>
      <div className="deadline-badges">
        {overdue && <span className="badge badge-overdue">Overdue</span>}
        <TaskStatusBadge status={task.status} />
        <TaskPriorityBadge priority={task.priority} />
      </div>
    </li>
  );
}

export function DashboardPage() {
  const { user } = useAuth();
  const { activeWorkspace } = useWorkspace();
  const {
    can,
    canViewNotes,
    isOwner,
    canCreateTasks,
    canCreateProjects,
    canCreateEvents,
    canWriteResources,
  } = usePermissions();
  const canCreateResources =
    canCreateTasks || canCreateProjects || canCreateEvents;

  const [range, setRange] = useState<DashboardRange>("all");
  const [myWorkTab, setMyWorkTab] = useState<MyWorkTab>("assigned");
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  const [createTaskOpen, setCreateTaskOpen] = useState(false);
  const [createProjectOpen, setCreateProjectOpen] = useState(false);
  const [createEventOpen, setCreateEventOpen] = useState(false);

  const workspaceId = activeWorkspace?.id;

  const loadSummary = useCallback(async () => {
    const requestId = ++requestSeqRef.current;
    if (!workspaceId) {
      setSummary(null);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await dashboardApi.getSummary(workspaceId, range);
      if (requestSeqRef.current !== requestId) return;
      setSummary(data);
    } catch (err) {
      if (requestSeqRef.current !== requestId) return;
      setSummary(null);
      setError(
        err instanceof Error ? err.message : "Could not load dashboard summary."
      );
    } finally {
      if (requestSeqRef.current === requestId) {
        setLoading(false);
      }
    }
  }, [workspaceId, range]);

  useEffect(() => {
    // Clear the previous workspace immediately so stale data cannot show.
    setSummary(null);
    setError(null);
    setMyWorkTab("assigned");
  }, [workspaceId]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const counts = summary?.counts ?? {
    total: 0,
    todo: 0,
    in_progress: 0,
    blocked: 0,
    completed: 0,
    overdue: 0,
  };
  const overview = summary?.overview;
  const memberCount =
    overview?.members ?? activeWorkspace?.member_count ?? 1;
  const activeProjectsCount =
    overview?.active_projects ?? summary?.active_projects.length ?? 0;
  const upcomingEventsCount =
    overview?.upcoming_events ?? summary?.upcoming_events.length ?? 0;

  const myWork = summary?.my_work;
  const myWorkTasks = myWork?.[myWorkTab] ?? [];
  const myWorkCount = (tab: MyWorkTab) => myWork?.[tab]?.length ?? 0;
  const overdueDeadlines = summary?.overdue_deadlines ?? [];
  const upcomingDeadlines = summary?.upcoming_deadlines ?? [];
  const recentActivity = summary?.recent_activity ?? [];

  const navigationPermissions = {
    canViewTasks: can("task.view"),
    canViewProjects: can("project.view"),
    canViewEvents: can("event.view"),
    canViewNotes,
    isOwner,
  };

  const myWorkEmpty = MY_WORK_EMPTY[myWorkTab];

  return (
    <div>
      <div className="page-header dashboard-header">
        <div>
          <span className="dashboard-eyebrow">
            <Sparkles size={13} aria-hidden="true" />
            Workspace overview
          </span>
          <h1 className="page-title">
            Welcome, {user?.full_name.split(" ")[0] || "there"}
          </h1>
          <p className="page-description dashboard-workspace-meta">
            <span>
              Active workspace: <strong>{activeWorkspace?.name}</strong>
            </span>
            {activeWorkspace?.role && (
              <span className="role-chip">{activeWorkspace.role}</span>
            )}
          </p>
        </div>
        <div className="page-header-actions dashboard-actions">
          <select
            className="form-input"
            aria-label="Dashboard date range"
            value={range}
            onChange={(e) => setRange(e.target.value as DashboardRange)}
          >
            <option value="all">All time</option>
            <option value="today">Today</option>
            <option value="week">This week</option>
            <option value="month">This month</option>
          </select>
          {canCreateResources && (
            <>
              {canCreateProjects && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setCreateProjectOpen(true)}
                  disabled={!activeWorkspace}
                >
                  <FolderKanban size={15} aria-hidden="true" />
                  <span>Create Project</span>
                </button>
              )}
              {canCreateEvents && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setCreateEventOpen(true)}
                  disabled={!activeWorkspace}
                >
                  <Sparkles size={15} aria-hidden="true" />
                  <span>Create Event</span>
                </button>
              )}
              {canCreateTasks && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setCreateTaskOpen(true)}
                  disabled={!activeWorkspace}
                >
                  <Plus size={16} aria-hidden="true" />
                  <span>Create Task</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {error && <ErrorAlert message={error} onRetry={() => void loadSummary()} />}
      {!canWriteResources && activeWorkspace && (
        <div className="alert alert-info" role="status">
          <span>
            You have view-only access in this workspace. You can browse the
            dashboard, but you cannot create or change items.
          </span>
        </div>
      )}

      {loading ? (
        <LoadingState label="Loading dashboard..." />
      ) : !summary ? (
        !error ? (
          <EmptyState
            icon={<Sparkles size={28} color="var(--primary)" />}
            title="No workspace selected"
            description="Choose a workspace to see its dashboard."
          />
        ) : null
      ) : (
        <>
          <div className="stats-grid dashboard-stats-grid">
            <Link
              to="/app/tasks?status=todo"
              className="card stat-card stat-card-link stat-tone-todo"
            >
              <div className="stat-card-top">
                <span className="stat-icon" aria-hidden="true">
                  <CheckSquare size={17} />
                </span>
              </div>
              <div className="stat-label">To Do</div>
              <div className="stat-value">{counts.todo}</div>
              <span className="stat-link-text">
                View To Do tasks <ArrowRight size={13} aria-hidden="true" />
              </span>
            </Link>
            <Link
              to="/app/tasks?status=in_progress"
              className="card stat-card stat-card-link"
            >
              <div className="stat-card-top">
                <span className="stat-icon" aria-hidden="true">
                  <Clock size={17} />
                </span>
              </div>
              <div className="stat-label">In Progress</div>
              <div className="stat-value">{counts.in_progress}</div>
              <span className="stat-link-text">
                View active work <ArrowRight size={13} aria-hidden="true" />
              </span>
            </Link>
            <Link
              to="/app/tasks?status=completed"
              className="card stat-card stat-card-link stat-tone-completed"
            >
              <div className="stat-card-top">
                <span className="stat-icon" aria-hidden="true">
                  <CheckCircle2 size={17} />
                </span>
              </div>
              <div className="stat-label">Completed</div>
              <div className="stat-value">{counts.completed}</div>
              <span className="stat-link-text">
                View completed <ArrowRight size={13} aria-hidden="true" />
              </span>
            </Link>
            <Link
              to="/app/tasks?due_filter=overdue"
              className="card stat-card stat-card-link stat-tone-overdue"
            >
              <div className="stat-card-top">
                <span className="stat-icon" aria-hidden="true">
                  <AlertTriangle size={17} />
                </span>
              </div>
              <div className="stat-label">Overdue</div>
              <div
                className={`stat-value ${
                  counts.overdue > 0 ? "text-danger" : ""
                }`}
              >
                {counts.overdue}
              </div>
              <span className="stat-link-text">
                Review overdue <ArrowRight size={13} aria-hidden="true" />
              </span>
            </Link>
            <Link
              to="/app/tasks?status=blocked"
              className="card stat-card stat-card-link stat-tone-blocked"
            >
              <div className="stat-card-top">
                <span className="stat-icon" aria-hidden="true">
                  <Ban size={17} />
                </span>
              </div>
              <div className="stat-label">Blocked</div>
              <div className="stat-value">{counts.blocked}</div>
              <span className="stat-link-text">
                Review blocked <ArrowRight size={13} aria-hidden="true" />
              </span>
            </Link>
            <Link
              to="/app/team"
              className="card stat-card stat-card-link stat-tone-members"
            >
              <div className="stat-card-top">
                <span className="stat-icon" aria-hidden="true">
                  <Users size={17} />
                </span>
              </div>
              <div className="stat-label">Workspace Members</div>
              <div className="stat-value">{memberCount}</div>
              <span className="stat-link-text">
                View team <ArrowRight size={13} aria-hidden="true" />
              </span>
            </Link>
            <Link
              to="/app/projects"
              className="card stat-card stat-card-link stat-tone-projects"
            >
              <div className="stat-card-top">
                <span className="stat-icon" aria-hidden="true">
                  <FolderKanban size={17} />
                </span>
              </div>
              <div className="stat-label">Active Projects</div>
              <div className="stat-value">{activeProjectsCount}</div>
              <span className="stat-link-text">
                View projects <ArrowRight size={13} aria-hidden="true" />
              </span>
            </Link>
            <Link
              to="/app/events"
              className="card stat-card stat-card-link stat-tone-events"
            >
              <div className="stat-card-top">
                <span className="stat-icon" aria-hidden="true">
                  <Sparkles size={17} />
                </span>
              </div>
              <div className="stat-label">Upcoming Events</div>
              <div className="stat-value">{upcomingEventsCount}</div>
              <span className="stat-link-text">
                View events <ArrowRight size={13} aria-hidden="true" />
              </span>
            </Link>
          </div>

          <section
            className="card dashboard-panel my-work-panel"
            aria-labelledby="my-work-heading"
          >
            <div className="section-header-row">
              <div className="section-title-wrap">
                <span className="section-icon" aria-hidden="true">
                  <ListChecks size={16} />
                </span>
                <h2
                  className="section-heading"
                  id="my-work-heading"
                  style={{ margin: 0 }}
                >
                  My Work
                </h2>
              </div>
              <Link
                to="/app/tasks"
                className="text-link"
                style={{ fontSize: "0.84rem" }}
              >
                All Tasks
              </Link>
            </div>

            <div
              className="my-work-tabs"
              role="tablist"
              aria-label="My Work groups"
            >
              {MY_WORK_TABS.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={myWorkTab === tab.key}
                  className={`my-work-tab ${
                    myWorkTab === tab.key ? "active" : ""
                  }`}
                  onClick={() => setMyWorkTab(tab.key)}
                >
                  <span>{tab.label}</span>
                  <span className="my-work-tab-count">{myWorkCount(tab.key)}</span>
                </button>
              ))}
            </div>

            {myWorkTasks.length === 0 ? (
              <EmptyState
                icon={<CheckSquare size={24} color="var(--primary)" />}
                title={myWorkEmpty.title}
                description={myWorkEmpty.description}
              />
            ) : (
              <ul className="deadline-list">
                {myWorkTasks.map((task) => (
                  <DashboardTaskItem
                    key={task.id}
                    task={task}
                    emphasizeOverdue={myWorkTab === "overdue"}
                  />
                ))}
              </ul>
            )}
          </section>

          <div className="two-col-grid" style={{ marginBottom: 18 }}>
            <div className="card dashboard-panel">
              <div className="section-header-row">
                <div className="section-title-wrap">
                  <span className="section-icon" aria-hidden="true">
                    <CalendarClock size={16} />
                  </span>
                  <h2 className="section-heading" style={{ margin: 0 }}>
                    Upcoming Deadlines
                  </h2>
                </div>
                <Link
                  to="/app/tasks?due_filter=upcoming"
                  className="text-link"
                  style={{ fontSize: "0.84rem" }}
                >
                  View All Tasks
                </Link>
              </div>

              {overdueDeadlines.length > 0 || upcomingDeadlines.length > 0 ? (
                <div className="deadline-groups">
                  {overdueDeadlines.length > 0 && (
                    <div>
                      <h3 className="deadline-group-title text-danger">
                        Overdue
                      </h3>
                      <ul className="deadline-list">
                        {overdueDeadlines.map((task) => (
                          <DashboardTaskItem
                            key={`overdue-${task.id}`}
                            task={task}
                            emphasizeOverdue
                          />
                        ))}
                      </ul>
                    </div>
                  )}
                  {upcomingDeadlines.length > 0 && (
                    <div>
                      {overdueDeadlines.length > 0 && (
                        <h3 className="deadline-group-title">Upcoming</h3>
                      )}
                      <ul className="deadline-list">
                        {upcomingDeadlines.map((task) => (
                          <DashboardTaskItem key={task.id} task={task} />
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              ) : (
                <EmptyState
                  icon={<CheckSquare size={24} color="var(--primary)" />}
                  title="No upcoming deadlines"
                  description="Tasks with future due dates will appear here so nothing slips through the cracks."
                  action={
                    canCreateTasks ? (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => setCreateTaskOpen(true)}
                      >
                        Create Task
                      </button>
                    ) : undefined
                  }
                />
              )}
            </div>

            <div className="card dashboard-panel">
              <div className="section-header-row">
                <div className="section-title-wrap">
                  <span className="section-icon" aria-hidden="true">
                    <Sparkles size={16} />
                  </span>
                  <h2 className="section-heading" style={{ margin: 0 }}>
                    Upcoming Events
                  </h2>
                </div>
                <Link
                  to="/app/events"
                  className="text-link"
                  style={{ fontSize: "0.84rem" }}
                >
                  All Events
                </Link>
              </div>

              {summary.upcoming_events.length > 0 ? (
                <ul className="deadline-list">
                  {summary.upcoming_events.map((ev) => (
                    <li key={ev.id} className="deadline-item">
                      <div className="event-item-body">
                        <EventDateChip
                          iso={ev.starts_at}
                          timezone={ev.timezone}
                        />
                        <div className="deadline-main">
                          <Link
                            to={`/app/events/${ev.id}`}
                            className="task-title-link"
                          >
                            {ev.title}
                          </Link>
                          <div className="deadline-meta">
                            {formatEventDateTime(ev.starts_at, ev.timezone)} (
                            {ev.timezone})
                          </div>
                          {ev.location_or_url && (
                            <div className="deadline-meta">
                              <MapPin size={13} aria-hidden="true" />
                              {isHttpUrl(ev.location_or_url) ? (
                                <a
                                  href={ev.location_or_url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-link"
                                >
                                  {ev.location_or_url}
                                </a>
                              ) : (
                                <span>{ev.location_or_url}</span>
                              )}
                            </div>
                          )}
                          <div className="deadline-meta">
                            <span className="text-muted-sm">
                              {ev.completed_tasks}/{ev.total_tasks} prep tasks
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="deadline-badges">
                        <span className="badge badge-status-in_progress">
                          {ev.readiness_percent}% ready
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState
                  icon={<Sparkles size={24} color="var(--primary)" />}
                  title="No upcoming events"
                  description="Plan workshops, meetings, or trips and track preparation tasks."
                  action={
                    canCreateEvents ? (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => setCreateEventOpen(true)}
                      >
                        Create Event
                      </button>
                    ) : undefined
                  }
                />
              )}
            </div>
          </div>

          <div className="card dashboard-panel" style={{ marginBottom: 18 }}>
            <div className="section-header-row">
              <div className="section-title-wrap">
                <span className="section-icon" aria-hidden="true">
                  <FolderKanban size={16} />
                </span>
                <h2 className="section-heading" style={{ margin: 0 }}>
                  Active Projects
                </h2>
              </div>
              <Link
                to="/app/projects"
                className="text-link"
                style={{ fontSize: "0.84rem" }}
              >
                All Projects
              </Link>
            </div>

            {summary.active_projects.length > 0 ? (
              <div className="entity-cards-grid">
                {summary.active_projects.map((project) => (
                  <Link
                    key={project.id}
                    to={`/app/projects/${project.id}`}
                    className="card stat-card-link project-mini-card dashboard-project-card"
                  >
                    <div className="entity-card-top">
                      <strong className="task-title-link">
                        {project.name}
                      </strong>
                      <ProjectStatusBadge status={project.status} />
                    </div>
                    {project.description && (
                      <p className="entity-card-desc">{project.description}</p>
                    )}
                    <ProgressBar
                      percent={project.progress_percent}
                      label={`${project.completed_tasks}/${project.total_tasks} active tasks`}
                    />
                    <div className="deadline-meta">
                      <CalendarClock size={13} aria-hidden="true" />
                      {project.due_date
                        ? `Deadline: ${formatDateOnly(project.due_date)}`
                        : "No deadline set"}
                    </div>
                  </Link>
                ))}
              </div>
            ) : (
              <EmptyState
                icon={<FolderKanban size={24} color="var(--primary)" />}
                title="No active projects"
                description="Group related tasks into a project to track shared goals and progress."
                action={
                  canCreateProjects ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setCreateProjectOpen(true)}
                    >
                      Create Project
                    </button>
                  ) : undefined
                }
              />
            )}
          </div>

          <div className="card dashboard-panel">
            <div className="section-header-row">
              <div className="section-title-wrap">
                <span className="section-icon" aria-hidden="true">
                  <History size={16} />
                </span>
                <h2 className="section-heading" style={{ margin: 0 }}>
                  Recent Activity
                </h2>
              </div>
              <Link
                to="/app/audit"
                className="text-link"
                style={{ fontSize: "0.84rem" }}
              >
                View All Activity
              </Link>
            </div>

            {recentActivity.length === 0 ? (
              <EmptyState
                icon={<History size={24} color="var(--primary)" />}
                title="No recent activity"
                description="Important workspace actions will appear here."
              />
            ) : (
              <ul className="dashboard-activity-list">
                {recentActivity.map((entry) => (
                  <DashboardActivityItem
                    key={entry.id}
                    entry={entry}
                    navigationPermissions={navigationPermissions}
                  />
                ))}
              </ul>
            )}
          </div>
        </>
      )}

      {activeWorkspace && canCreateResources && (
        <>
          <TaskFormModal
            isOpen={createTaskOpen}
            workspaceId={activeWorkspace.id}
            onClose={() => setCreateTaskOpen(false)}
            onSaved={() => {
              void loadSummary();
            }}
          />
          <ProjectFormModal
            isOpen={createProjectOpen}
            workspaceId={activeWorkspace.id}
            onClose={() => setCreateProjectOpen(false)}
            onSaved={() => {
              void loadSummary();
            }}
          />
          <EventFormModal
            isOpen={createEventOpen}
            workspaceId={activeWorkspace.id}
            onClose={() => setCreateEventOpen(false)}
            onSaved={() => {
              void loadSummary();
            }}
          />
        </>
      )}
    </div>
  );
}

function DashboardActivityItem({
  entry,
  navigationPermissions,
}: {
  entry: AuditLog;
  navigationPermissions: {
    canViewTasks: boolean;
    canViewProjects: boolean;
    canViewEvents: boolean;
    canViewNotes: boolean;
    isOwner: boolean;
  };
}) {
  const route = getAuditResourceRoute(entry, navigationPermissions);
  const category = getActivityCategory(entry.entity_type);
  return (
    <li className="dashboard-activity-item">
      <span className="activity-avatar" aria-hidden="true">
        {getInitials(entry.actor?.full_name)}
      </span>
      <div className="dashboard-activity-body">
        <div className="dashboard-activity-top">
          {route ? (
            <Link to={route} className="task-title-link">
              {entry.summary}
            </Link>
          ) : (
            <span className="dashboard-activity-summary">{entry.summary}</span>
          )}
          <span className={`badge activity-category activity-category-${category}`}>
            {getActivityCategoryLabel(entry.entity_type)}
          </span>
        </div>
        <div className="deadline-meta">
          <span>{entry.actor?.full_name ?? "Deleted user"}</span>
          <span>{getActivityActionLabel(entry.action)}</span>
          <time dateTime={entry.created_at}>
            {formatAuditDateTime(entry.created_at)}
          </time>
        </div>
      </div>
    </li>
  );
}
