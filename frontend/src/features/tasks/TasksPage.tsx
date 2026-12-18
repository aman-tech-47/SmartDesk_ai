import {
  CalendarClock,
  CheckSquare,
  Pencil,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useWorkspace } from "../../app/WorkspaceContext";
import { usePermissionErrorHandler, usePermissions } from "../../app/permissions";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorAlert } from "../../components/ui/ErrorAlert";
import { LoadingState } from "../../components/ui/LoadingState";
import { ReadOnlyNotice } from "../../components/ui/PermissionNotice";
import { eventApi } from "../../services/eventApi";
import { projectApi } from "../../services/projectApi";
import { taskApi } from "../../services/taskApi";
import { workspaceApi } from "../../services/workspaceApi";
import type {
  Project,
  Task,
  TaskDueFilter,
  TaskListResponse,
  TaskPriority,
  TaskStatus,
  WorkspaceEvent,
  WorkspaceMember,
} from "../../types/api";
import {
  formatDueDate,
  TASK_PRIORITY_OPTIONS,
  TASK_STATUS_OPTIONS,
  TaskPriorityBadge,
  TaskStatusBadge,
} from "./TaskBadges";
import { TaskFormModal } from "./TaskFormModal";

const PAGE_SIZE = 10;

const VALID_STATUSES = new Set<TaskStatus>([
  "todo",
  "in_progress",
  "blocked",
  "completed",
]);
const VALID_PRIORITIES = new Set<TaskPriority>(["low", "medium", "high"]);
const VALID_DUE_FILTERS = new Set<TaskDueFilter>([
  "overdue",
  "today",
  "upcoming",
  "no_due_date",
]);

function parseStatusParam(raw: string | null): TaskStatus | "" {
  return raw && VALID_STATUSES.has(raw as TaskStatus) ? (raw as TaskStatus) : "";
}

function parsePriorityParam(raw: string | null): TaskPriority | "" {
  return raw && VALID_PRIORITIES.has(raw as TaskPriority)
    ? (raw as TaskPriority)
    : "";
}

function parseDueParam(raw: string | null): TaskDueFilter | "" {
  return raw && VALID_DUE_FILTERS.has(raw as TaskDueFilter)
    ? (raw as TaskDueFilter)
    : "";
}

export function TasksPage() {
  const { activeWorkspace } = useWorkspace();
  const {
    canCreateResources,
    canEditResources,
    canDeleteResources,
    canWriteResources,
  } = usePermissions();
  const permissionError = usePermissionErrorHandler();
  const [searchParams, setSearchParams] = useSearchParams();

  const [search, setSearch] = useState(() => searchParams.get("search") ?? "");
  const [statusFilter, setStatusFilter] = useState<TaskStatus | "">(() =>
    parseStatusParam(searchParams.get("status"))
  );
  const [priorityFilter, setPriorityFilter] = useState<TaskPriority | "">(() =>
    parsePriorityParam(searchParams.get("priority"))
  );
  const [assigneeFilter, setAssigneeFilter] = useState<string>(
    () => searchParams.get("assignee") ?? ""
  );
  const [projectFilter, setProjectFilter] = useState<string>(
    () => searchParams.get("project_id") ?? ""
  );
  const [eventFilter, setEventFilter] = useState<string>(
    () => searchParams.get("event_id") ?? ""
  );
  const [dueFilter, setDueFilter] = useState<TaskDueFilter | "">(() =>
    parseDueParam(searchParams.get("due_filter"))
  );
  const [page, setPage] = useState(1);

  const [tasksData, setTasksData] = useState<TaskListResponse | null>(null);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [events, setEvents] = useState<WorkspaceEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);

  useEffect(() => {
    const paramStatus = parseStatusParam(searchParams.get("status"));
    const paramDue = parseDueParam(searchParams.get("due_filter"));
    const shouldOpenNew = searchParams.get("new") === "1";

    if (paramStatus) setStatusFilter(paramStatus);
    if (paramDue) setDueFilter(paramDue);
    if (shouldOpenNew) {
      if (canCreateResources) {
        setEditingTask(null);
        setModalOpen(true);
      }
      const next = new URLSearchParams(searchParams);
      next.delete("new");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams, canCreateResources]);

  const loadWorkspaceLists = useCallback(async () => {
    if (!activeWorkspace) return;
    const [membersRes, projectsRes, eventsRes] = await Promise.allSettled([
      workspaceApi.listMembers(activeWorkspace.id),
      projectApi.list({ workspace_id: activeWorkspace.id, page_size: 100 }),
      eventApi.list({ workspace_id: activeWorkspace.id, page_size: 100 }),
    ]);
    setMembers(membersRes.status === "fulfilled" ? membersRes.value : []);
    setProjects(
      projectsRes.status === "fulfilled" ? projectsRes.value.items : []
    );
    setEvents(eventsRes.status === "fulfilled" ? eventsRes.value.items : []);
  }, [activeWorkspace]);

  const loadTasks = useCallback(async () => {
    if (!activeWorkspace) return;
    setLoading(true);
    setError(null);
    try {
      const assignedToMe = assigneeFilter === "me";
      const response = await taskApi.list({
        workspace_id: activeWorkspace.id,
        search,
        status: statusFilter,
        priority: priorityFilter,
        assigned_to_me: assignedToMe,
        assignee_id: !assignedToMe && assigneeFilter ? assigneeFilter : undefined,
        project_id: projectFilter || undefined,
        event_id: eventFilter || undefined,
        due_filter: dueFilter,
        page,
        page_size: PAGE_SIZE,
      });
      setTasksData(response);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load tasks.");
    } finally {
      setLoading(false);
    }
  }, [
    activeWorkspace,
    search,
    statusFilter,
    priorityFilter,
    assigneeFilter,
    projectFilter,
    eventFilter,
    dueFilter,
    page,
  ]);

  useEffect(() => {
    setPage(1);
  }, [activeWorkspace?.id]);

  useEffect(() => {
    void loadWorkspaceLists();
  }, [loadWorkspaceLists]);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  const hasActiveFilters = Boolean(
    search.trim() ||
      statusFilter ||
      priorityFilter ||
      assigneeFilter ||
      projectFilter ||
      eventFilter ||
      dueFilter
  );

  const handleClearFilters = () => {
    setSearch("");
    setStatusFilter("");
    setPriorityFilter("");
    setAssigneeFilter("");
    setProjectFilter("");
    setEventFilter("");
    setDueFilter("");
    setPage(1);
    setSearchParams({}, { replace: true });
  };

  const handleToggleComplete = async (task: Task) => {
    if (!canEditResources) return;
    setBusyTaskId(task.id);
    setFeedback(null);
    setError(null);
    try {
      const nextStatus: TaskStatus =
        task.status === "completed" ? "todo" : "completed";
      const updated = await taskApi.update(task.id, { status: nextStatus });
      setFeedback(
        updated.status === "completed"
          ? `Marked "${updated.title}" as completed.`
          : `Reopened "${updated.title}".`
      );
      await loadTasks();
    } catch (err) {
      setError(permissionError(err, "Could not update task."));
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleDeleteTask = async (task: Task) => {
    if (!canDeleteResources) return;
    if (!window.confirm(`Delete task "${task.title}"? This cannot be undone.`)) {
      return;
    }
    setBusyTaskId(task.id);
    setFeedback(null);
    setError(null);
    try {
      await taskApi.remove(task.id);
      setFeedback(`Deleted task "${task.title}".`);
      await loadTasks();
    } catch (err) {
      setError(permissionError(err, "Could not delete task."));
    } finally {
      setBusyTaskId(null);
    }
  };

  const openCreateModal = () => {
    if (!canCreateResources) return;
    setEditingTask(null);
    setModalOpen(true);
  };

  const openEditModal = (task: Task) => {
    if (!canEditResources) return;
    setEditingTask(task);
    setModalOpen(true);
  };

  const handleSaved = (savedTask: Task, mode: "create" | "edit") => {
    setFeedback(
      mode === "create"
        ? `Created task "${savedTask.title}".`
        : `Updated task "${savedTask.title}".`
    );
    void loadTasks();
  };

  const tasks = tasksData?.items ?? [];

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">My Tasks</h1>
          <p className="page-description">
            Track, filter, assign, and complete work in{" "}
            <strong>{activeWorkspace?.name}</strong>.
          </p>
        </div>
        <div className="page-header-actions">
          {tasksData && (
            <span className="text-muted-sm">
              {tasksData.total} task{tasksData.total === 1 ? "" : "s"}
            </span>
          )}
          {canCreateResources && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={openCreateModal}
            >
              <Plus size={16} aria-hidden="true" />
              <span>New Task</span>
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div className="alert alert-success" role="status">
          <span>{feedback}</span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setFeedback(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {error && <ErrorAlert message={error} onRetry={() => void loadTasks()} />}
      {!canWriteResources && activeWorkspace && <ReadOnlyNotice />}

      <div className="card filters-card">
        <div className="filters-grid">
          <div className="filter-search-wrap">
            <Search size={15} className="search-icon" aria-hidden="true" />
            <input
              type="search"
              className="form-input filter-search-input"
              placeholder="Search tasks by title or description..."
              aria-label="Search tasks"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>

          <div className="filter-selects">
            <select
              className="form-input"
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as TaskStatus | "");
                setPage(1);
              }}
            >
              <option value="">All statuses</option>
              {TASK_STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <select
              className="form-input"
              aria-label="Filter by priority"
              value={priorityFilter}
              onChange={(e) => {
                setPriorityFilter(e.target.value as TaskPriority | "");
                setPage(1);
              }}
            >
              <option value="">All priorities</option>
              {TASK_PRIORITY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <select
              className="form-input"
              aria-label="Filter by assignee"
              value={assigneeFilter}
              onChange={(e) => {
                setAssigneeFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All assignees</option>
              <option value="me">Assigned to me</option>
              {members.map((member) => (
                <option key={member.user_id} value={member.user_id}>
                  {member.full_name}
                </option>
              ))}
            </select>

            <select
              className="form-input"
              aria-label="Filter by due date"
              value={dueFilter}
              onChange={(e) => {
                setDueFilter(e.target.value as TaskDueFilter | "");
                setPage(1);
              }}
            >
              <option value="">All due dates</option>
              <option value="overdue">Overdue</option>
              <option value="today">Due today</option>
              <option value="upcoming">Upcoming</option>
              <option value="no_due_date">No due date</option>
            </select>

            <select
              className="form-input"
              aria-label="Filter by project"
              value={projectFilter}
              onChange={(e) => {
                setProjectFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All projects</option>
              {projects.map((proj) => (
                <option key={proj.id} value={proj.id}>
                  {proj.name}
                </option>
              ))}
            </select>

            <select
              className="form-input"
              aria-label="Filter by event"
              value={eventFilter}
              onChange={(e) => {
                setEventFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All events</option>
              {events.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.title}
                </option>
              ))}
            </select>
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              className="btn btn-secondary btn-sm filter-clear"
              onClick={handleClearFilters}
            >
              Clear Filters
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <LoadingState label="Loading tasks..." />
      ) : tasks.length === 0 ? (
        hasActiveFilters ? (
          <EmptyState
            icon={<CheckSquare size={28} color="var(--primary)" />}
            title="No matching tasks"
            description="No tasks match your current search or filter criteria."
            action={
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleClearFilters}
              >
                Clear Filters
              </button>
            }
          />
        ) : (
          <EmptyState
            icon={<CheckSquare size={28} color="var(--primary)" />}
            title="No tasks yet"
            description="Create your first task to start tracking deadlines and responsibilities in this workspace."
            action={
              canCreateResources ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={openCreateModal}
                >
                  Create Task
                </button>
              ) : undefined
            }
          />
        )
      ) : (
        <div className="card">
          <div
            className="table-wrapper"
            tabIndex={0}
            role="region"
            aria-label="Tasks table"
          >
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ width: 44 }}>Done</th>
                  <th>Title</th>
                  <th>Status</th>
                  <th>Priority</th>
                  <th>Due Date</th>
                  <th>Assignee</th>
                  {canWriteResources && (
                    <th style={{ textAlign: "right" }}>Actions</th>
                  )}
                </tr>
              </thead>
              <tbody>
                {tasks.map((task) => {
                  const isCompleted = task.status === "completed";
                  const isBusy = busyTaskId === task.id;
                  return (
                    <tr key={task.id}>
                      <td>
                        <input
                          type="checkbox"
                          checked={isCompleted}
                          disabled={isBusy || !canEditResources}
                          onChange={() => void handleToggleComplete(task)}
                          aria-label={`Mark ${task.title} as ${
                            isCompleted ? "incomplete" : "complete"
                          }`}
                        />
                      </td>
                      <td>
                        <div className="task-title-cell">
                          <div className="task-title-row">
                            <Link
                              to={`/app/tasks/${task.id}`}
                              className={`task-title-link ${
                                isCompleted ? "task-completed" : ""
                              }`}
                            >
                              {task.title}
                            </Link>
                            {task.is_overdue && (
                              <span className="badge badge-overdue">
                                Overdue
                              </span>
                            )}
                          </div>
                          {(task.project || task.event) && (
                            <div className="task-meta-row">
                              {task.project && (
                                <Link
                                  to={`/app/projects/${task.project.id}`}
                                  className="context-chip"
                                >
                                  Project: {task.project.name}
                                </Link>
                              )}
                              {task.event && (
                                <Link
                                  to={`/app/events/${task.event.id}`}
                                  className="context-chip"
                                >
                                  Event: {task.event.title}
                                </Link>
                              )}
                            </div>
                          )}
                        </div>
                      </td>
                      <td>
                        <TaskStatusBadge status={task.status} />
                      </td>
                      <td>
                        <TaskPriorityBadge priority={task.priority} />
                      </td>
                      <td>
                        <span
                          className={`due-cell ${
                            task.is_overdue ? "overdue" : ""
                          }`}
                        >
                          <CalendarClock size={13} aria-hidden="true" />
                          {formatDueDate(task.due_date)}
                        </span>
                      </td>
                      <td>
                        {task.assignee ? (
                          <span className="assignee-cell">
                            <span className="avatar-initial" aria-hidden="true">
                              {task.assignee.full_name
                                .trim()
                                .charAt(0)
                                .toUpperCase()}
                            </span>
                            <span>{task.assignee.full_name}</span>
                          </span>
                        ) : (
                          <span className="text-muted-sm">Unassigned</span>
                        )}
                      </td>
                      {canWriteResources && (
                        <td>
                          <div className="row-actions">
                            {canEditResources && (
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm row-action-btn"
                                onClick={() => openEditModal(task)}
                                aria-label={`Edit ${task.title}`}
                                title="Edit task"
                                disabled={isBusy}
                              >
                                <Pencil size={15} />
                              </button>
                            )}
                            {canDeleteResources && (
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm text-danger row-action-btn"
                                onClick={() => void handleDeleteTask(task)}
                                aria-label={`Delete ${task.title}`}
                                title="Delete task"
                                disabled={isBusy}
                              >
                                <Trash2 size={15} />
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {tasksData && tasksData.total_pages > 1 && (
            <div className="pagination-bar">
              <span className="text-muted-sm">
                Showing page {tasksData.page} of {tasksData.total_pages} (
                {tasksData.total} total)
              </span>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={page >= tasksData.total_pages}
                  onClick={() =>
                    setPage((p) => Math.min(tasksData.total_pages, p + 1))
                  }
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {activeWorkspace && (
        <TaskFormModal
          isOpen={modalOpen}
          workspaceId={activeWorkspace.id}
          task={editingTask}
          members={members}
          projects={projects}
          events={events}
          onClose={() => {
            setModalOpen(false);
            setEditingTask(null);
          }}
          onSaved={handleSaved}
        />
      )}
    </div>
  );
}
