import {
  CalendarClock,
  CheckSquare,
  FolderKanban,
  Plus,
  Sparkles,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../../app/AuthContext";
import { useWorkspace } from "../../app/WorkspaceContext";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorAlert } from "../../components/ui/ErrorAlert";
import { LoadingState } from "../../components/ui/LoadingState";
import { dashboardApi } from "../../services/dashboardApi";
import type { DashboardSummary } from "../../types/api";
import {
  formatDueDate,
  TaskPriorityBadge,
  TaskStatusBadge,
} from "../tasks/TaskBadges";
import { TaskFormModal } from "../tasks/TaskFormModal";

export function DashboardPage() {
  const { user } = useAuth();
  const { activeWorkspace } = useWorkspace();

  const [rangeDays, setRangeDays] = useState<string>("");
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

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
      <div className="page-header">
        <div>
          <h1 className="page-title">
            Welcome, {user?.full_name.split(" ")[0] || "there"}
          </h1>
          <p className="page-description">
            Active workspace: <strong>{activeWorkspace?.name}</strong> (role:{" "}
            <span style={{ textTransform: "capitalize" }}>
              {activeWorkspace?.role}
            </span>
            )
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <select
            className="form-input"
            style={{ width: "auto" }}
            aria-label="Deadline range"
            value={rangeDays}
            onChange={(e) => setRangeDays(e.target.value)}
          >
            <option value="">All upcoming deadlines</option>
            <option value="7">Next 7 days</option>
            <option value="30">Next 30 days</option>
          </select>
          <Link to="/app/tasks" className="btn btn-secondary">
            View All Tasks
          </Link>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setCreateOpen(true)}
            disabled={!activeWorkspace}
          >
            <Plus size={16} />
            <span>Create Task</span>
          </button>
        </div>
      </div>

      {error && <ErrorAlert message={error} onRetry={() => void loadSummary()} />}

      {loading ? (
        <LoadingState label="Loading dashboard..." />
      ) : (
        <>
          <div className="stats-grid">
            <Link to="/app/tasks?status=todo" className="card stat-card-link">
              <div className="stat-label">To Do</div>
              <div className="stat-value">{counts.todo}</div>
              <span className="text-link" style={{ fontSize: "0.84rem" }}>
                View To Do tasks
              </span>
            </Link>
            <Link
              to="/app/tasks?status=in_progress"
              className="card stat-card-link"
            >
              <div className="stat-label">In Progress</div>
              <div className="stat-value">{counts.in_progress}</div>
              <span className="text-link" style={{ fontSize: "0.84rem" }}>
                View active work
              </span>
            </Link>
            <Link
              to="/app/tasks?status=completed"
              className="card stat-card-link"
            >
              <div className="stat-label">Completed</div>
              <div className="stat-value">{counts.completed}</div>
              <span className="text-link" style={{ fontSize: "0.84rem" }}>
                View completed
              </span>
            </Link>
            <Link
              to="/app/tasks?due_filter=overdue"
              className="card stat-card-link"
            >
              <div className="stat-label">Overdue</div>
              <div
                className={`stat-value ${
                  counts.overdue > 0 ? "text-danger" : ""
                }`}
              >
                {counts.overdue}
              </div>
              <span className="text-link" style={{ fontSize: "0.84rem" }}>
                Review overdue
              </span>
            </Link>
            <Link to="/app/team" className="card stat-card-link">
              <div className="stat-label">Workspace Members</div>
              <div className="stat-value">
                {activeWorkspace?.member_count ?? 1}
              </div>
              <span className="text-link" style={{ fontSize: "0.84rem" }}>
                Manage team
              </span>
            </Link>
          </div>

          <div className="two-col-grid">
            <div className="card">
              <div className="section-header-row">
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <CalendarClock size={18} color="var(--primary)" />
                  <h2 className="section-heading" style={{ margin: 0 }}>
                    Upcoming Deadlines
                  </h2>
                </div>
                <Link to="/app/tasks?due_filter=upcoming" className="text-link" style={{ fontSize: "0.84rem" }}>
                  See all
                </Link>
              </div>

              {summary && summary.upcoming_deadlines.length > 0 ? (
                <ul className="deadline-list">
                  {summary.upcoming_deadlines.map((task) => (
                    <li key={task.id} className="deadline-item">
                      <div>
                        <Link
                          to={`/app/tasks/${task.id}`}
                          className="task-title-link"
                        >
                          {task.title}
                        </Link>
                        <div className="text-muted-sm">
                          Due {formatDueDate(task.due_date)}
                          {task.assignee ? ` · ${task.assignee.full_name}` : ""}
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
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
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setCreateOpen(true)}
                    >
                      Create Task
                    </button>
                  }
                />
              )}
            </div>

            <EmptyState
              icon={<FolderKanban size={28} color="var(--primary)" />}
              title="Projects & Events in Phase 3"
              description="Group tasks under projects and plan events with preparation checklists and timezone support."
              action={
                <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
                  <Link to="/app/projects" className="btn btn-secondary btn-sm">
                    Projects
                  </Link>
                  <Link to="/app/events" className="btn btn-secondary btn-sm">
                    <Sparkles size={14} /> Events
                  </Link>
                </div>
              }
            />
          </div>
        </>
      )}

      {activeWorkspace && (
        <TaskFormModal
          isOpen={createOpen}
          workspaceId={activeWorkspace.id}
          onClose={() => setCreateOpen(false)}
          onSaved={() => {
            void loadSummary();
          }}
        />
      )}
    </div>
  );
}
