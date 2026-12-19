import {
  AlertTriangle,
  ArrowRight,
  Ban,
  CalendarClock,
  CheckCircle2,
  CheckSquare,
  Clock,
  FolderKanban,
  Plus,
  Sparkles,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../../app/AuthContext";
import { useWorkspace } from "../../app/WorkspaceContext";
import { usePermissions } from "../../app/permissions";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorAlert } from "../../components/ui/ErrorAlert";
import { LoadingState } from "../../components/ui/LoadingState";
import { ProgressBar } from "../../components/ui/ProgressBar";
import { dashboardApi } from "../../services/dashboardApi";
import type { DashboardSummary } from "../../types/api";
import { EventFormModal } from "../events/EventFormModal";
import { formatEventDateTime } from "../events/EventHelpers";
import { ProjectStatusBadge } from "../projects/ProjectBadges";
import { ProjectFormModal } from "../projects/ProjectFormModal";
import {
  formatDueDate,
  TaskPriorityBadge,
  TaskStatusBadge,
} from "../tasks/TaskBadges";
import { TaskFormModal } from "../tasks/TaskFormModal";

function getInitial(name: string | undefined): string {
  return (name || "?").trim().charAt(0).toUpperCase() || "?";
}

function EventDateChip({ iso }: { iso: string }) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return (
    <span className="event-date-chip" aria-hidden="true">
      <span className="event-date-chip-month">
        {date.toLocaleDateString(undefined, { month: "short" })}
      </span>
      <span className="event-date-chip-day">{date.getDate()}</span>
    </span>
  );
}

export function DashboardPage() {
  const { user } = useAuth();
  const { activeWorkspace } = useWorkspace();
  const {
    canCreateTasks,
    canCreateProjects,
    canCreateEvents,
    canWriteResources,
  } = usePermissions();
  const canCreateResources =
    canCreateTasks || canCreateProjects || canCreateEvents;

  const [rangeDays, setRangeDays] = useState<string>("");
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createTaskOpen, setCreateTaskOpen] = useState(false);
  const [createProjectOpen, setCreateProjectOpen] = useState(false);
  const [createEventOpen, setCreateEventOpen] = useState(false);

  const loadSummary = useCallback(async () => {
    if (!activeWorkspace) return;
    setLoading(true);
    setError(null);
    try {
      const parsedDays = rangeDays ? Number(rangeDays) : undefined;
      const data = await dashboardApi.getSummary(activeWorkspace.id, parsedDays);
      setSummary(data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not load dashboard summary."
      );
    } finally {
      setLoading(false);
    }
  }, [activeWorkspace, rangeDays]);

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
            aria-label="Deadline range"
            value={rangeDays}
            onChange={(e) => setRangeDays(e.target.value)}
          >
            <option value="">All upcoming items</option>
            <option value="7">Next 7 days</option>
            <option value="30">Next 30 days</option>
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
      ) : (
        <>
          <div className="stats-grid">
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
            <Link to="/app/team" className="card stat-card stat-card-link stat-tone-members">
              <div className="stat-card-top">
                <span className="stat-icon" aria-hidden="true">
                  <Users size={17} />
                </span>
              </div>
              <div className="stat-label">Workspace Members</div>
              <div className="stat-value">
                {activeWorkspace?.member_count ?? 1}
              </div>
              <span className="stat-link-text">
                Manage team <ArrowRight size={13} aria-hidden="true" />
              </span>
            </Link>
          </div>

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

              {summary && summary.upcoming_deadlines.length > 0 ? (
                <ul className="deadline-list">
                  {summary.upcoming_deadlines.map((task) => (
                    <li key={task.id} className="deadline-item">
                      <div className="deadline-main">
                        <div className="deadline-title-row">
                          <Link
                            to={`/app/tasks/${task.id}`}
                            className="task-title-link"
                          >
                            {task.title}
                          </Link>
                        </div>
                        <div className="deadline-meta">
                          <span className="meta-inline">
                            <CalendarClock size={13} aria-hidden="true" />
                            Due {formatDueDate(task.due_date)}
                          </span>
                          {task.assignee && (
                            <span className="meta-inline">
                              <span
                                className="avatar-initial"
                                aria-hidden="true"
                              >
                                {getInitial(task.assignee.full_name)}
                              </span>
                              {task.assignee.full_name}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="deadline-badges">
                        <TaskStatusBadge status={task.status} />
                        <TaskPriorityBadge priority={task.priority} />
                      </div>
                    </li>
                  ))}
                </ul>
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

              {summary && summary.upcoming_events.length > 0 ? (
                <ul className="deadline-list">
                  {summary.upcoming_events.map((ev) => (
                    <li key={ev.id} className="deadline-item">
                      <div className="event-item-body">
                        <EventDateChip iso={ev.starts_at} />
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

          <div className="card dashboard-panel">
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

            {summary && summary.active_projects.length > 0 ? (
              <div className="entity-cards-grid">
                {summary.active_projects.map((project) => (
                  <Link
                    key={project.id}
                    to={`/app/projects/${project.id}`}
                    className="card stat-card-link project-mini-card"
                  >
                    <div className="entity-card-top">
                      <strong className="task-title-link">
                        {project.name}
                      </strong>
                      <ProjectStatusBadge status={project.status} />
                    </div>
                    <ProgressBar
                      percent={project.progress_percent}
                      label={`${project.completed_tasks}/${project.total_tasks} tasks`}
                    />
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
