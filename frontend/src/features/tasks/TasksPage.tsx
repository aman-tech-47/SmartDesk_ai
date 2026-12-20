import {
  CalendarClock,
  CheckSquare,
  Pencil,
  Plus,
  Search,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useWorkspace } from "../../app/WorkspaceContext";
import { usePermissionErrorHandler, usePermissions } from "../../app/permissions";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorAlert } from "../../components/ui/ErrorAlert";
import { LoadingState } from "../../components/ui/LoadingState";
import { ReadOnlyNotice } from "../../components/ui/PermissionNotice";
import { eventApi } from "../../services/eventApi";
import { labelApi } from "../../services/labelApi";
import { projectApi } from "../../services/projectApi";
import { taskApi } from "../../services/taskApi";
import { workspaceApi } from "../../services/workspaceApi";
import type {
  Label,
  Project,
  Task,
  TaskDueFilter,
  TaskListResponse,
  TaskOrder,
  TaskPriority,
  TaskSort,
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
const SEARCH_DEBOUNCE_MS = 250;

const VALID_STATUSES = new Set<TaskStatus>([
  "todo",
  "in_progress",
  "blocked",
  "completed",
]);
const VALID_PRIORITIES = new Set<TaskPriority>([
  "low",
  "medium",
  "high",
  "critical",
]);
const VALID_DUE_FILTERS = new Set<TaskDueFilter>([
  "overdue",
  "today",
  "upcoming",
  "no_due_date",
]);
const VALID_SORTS = new Set<TaskSort>([
  "due_date",
  "priority",
  "title",
  "created_at",
  "updated_at",
]);
const VALID_ORDERS = new Set<TaskOrder>(["asc", "desc"]);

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

function parseSortParam(raw: string | null): TaskSort {
  return raw && VALID_SORTS.has(raw as TaskSort)
    ? (raw as TaskSort)
    : "due_date";
}

function parseOrderParam(raw: string | null): TaskOrder | "" {
  return raw && VALID_ORDERS.has(raw as TaskOrder) ? (raw as TaskOrder) : "";
}

export function TasksPage() {
  const { activeWorkspace } = useWorkspace();
  const {
    role,
    userId,
    canCreateTasks,
    canEditTaskDetails,
    canChangeTaskStatus,
  } = usePermissions();
  const permissionError = usePermissionErrorHandler();
  const [searchParams, setSearchParams] = useSearchParams();

  const [searchInput, setSearchInput] = useState(
    () => searchParams.get("search") ?? ""
  );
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
  const [creatorFilter, setCreatorFilter] = useState<string>(
    () => searchParams.get("creator") ?? ""
  );
  const [labelFilter, setLabelFilter] = useState<string>(
    () => searchParams.get("label_id") ?? ""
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
  const [sort, setSort] = useState<TaskSort>(() =>
    parseSortParam(searchParams.get("sort"))
  );
  const [order, setOrder] = useState<TaskOrder | "">(() =>
    parseOrderParam(searchParams.get("order"))
  );
  const [page, setPage] = useState(1);

  const [tasksData, setTasksData] = useState<TaskListResponse | null>(null);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [events, setEvents] = useState<WorkspaceEvent[]>([]);
  const [labels, setLabels] = useState<Label[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const requestSeq = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(searchInput);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const paramStatus = parseStatusParam(searchParams.get("status"));
    const paramDue = parseDueParam(searchParams.get("due_filter"));
    const shouldOpenNew = searchParams.get("new") === "1";

    if (paramStatus) setStatusFilter(paramStatus);
    if (paramDue) setDueFilter(paramDue);
    if (shouldOpenNew) {
      if (canCreateTasks) {
        setEditingTask(null);
        setModalOpen(true);
      }
      const next = new URLSearchParams(searchParams);
      next.delete("new");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams, canCreateTasks]);

  const loadWorkspaceLists = useCallback(async () => {
    if (!activeWorkspace) return;
    const labelRequest =
      typeof labelApi.list === "function"
        ? labelApi.list(activeWorkspace.id)
        : Promise.resolve({ items: [] as Label[], total: 0 });
    const [membersRes, projectsRes, eventsRes, labelsRes] =
      await Promise.allSettled([
        workspaceApi.listMembers(activeWorkspace.id),
        projectApi.list({ workspace_id: activeWorkspace.id, page_size: 100 }),
        eventApi.list({ workspace_id: activeWorkspace.id, page_size: 100 }),
        labelRequest,
      ]);
    setMembers(
      membersRes.status === "fulfilled" && membersRes.value
        ? membersRes.value
        : []
    );
    setProjects(
      projectsRes.status === "fulfilled" && projectsRes.value
        ? projectsRes.value.items ?? []
        : []
    );
    setEvents(
      eventsRes.status === "fulfilled" && eventsRes.value
        ? eventsRes.value.items ?? []
        : []
    );
    setLabels(
      labelsRes.status === "fulfilled" && labelsRes.value
        ? labelsRes.value.items ?? []
        : []
    );
  }, [activeWorkspace]);

  const loadTasks = useCallback(async () => {
    if (!activeWorkspace) return;
    const seq = ++requestSeq.current;
    setLoading(true);
    setError(null);
    try {
      const assignedToMe = assigneeFilter === "me";
      const unassigned = assigneeFilter === "unassigned";
      const createdByMe = creatorFilter === "me";
      const response = await taskApi.list({
        workspace_id: activeWorkspace.id,
        search,
        status: statusFilter,
        priority: priorityFilter,
        assigned_to_me: assignedToMe,
        unassigned,
        assignee_id:
          !assignedToMe && !unassigned && assigneeFilter
            ? assigneeFilter
            : undefined,
        created_by_me: createdByMe,
        created_by_id:
          !createdByMe && creatorFilter ? creatorFilter : undefined,
        label_id: labelFilter || undefined,
        project_id: projectFilter || undefined,
        event_id: eventFilter || undefined,
        due_filter: dueFilter,
        timezone_offset_minutes: -new Date().getTimezoneOffset(),
        sort,
        order: order || undefined,
        page,
        page_size: PAGE_SIZE,
      });
      if (seq !== requestSeq.current) return;
      setTasksData(response);
    } catch (err) {
      if (seq !== requestSeq.current) return;
      setError(err instanceof Error ? err.message : "Failed to load tasks.");
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [
    activeWorkspace,
    search,
    statusFilter,
    priorityFilter,
    assigneeFilter,
    creatorFilter,
    labelFilter,
    projectFilter,
    eventFilter,
    dueFilter,
    sort,
    order,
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
    searchInput.trim() ||
      statusFilter ||
      priorityFilter ||
      assigneeFilter ||
      creatorFilter ||
      labelFilter ||
      projectFilter ||
      eventFilter ||
      dueFilter
  );

  const handleClearFilters = () => {
    setSearchInput("");
    setSearch("");
    setStatusFilter("");
    setPriorityFilter("");
    setAssigneeFilter("");
    setCreatorFilter("");
    setLabelFilter("");
    setProjectFilter("");
    setEventFilter("");
    setDueFilter("");
    setPage(1);
    setSearchParams({}, { replace: true });
  };

  const handleToggleComplete = async (task: Task) => {
    if (!canChangeTaskStatus(task)) return;
    if (task.status !== "completed" && task.status !== "in_progress") return;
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

  const openCreateModal = () => {
    if (!canCreateTasks) return;
    setEditingTask(null);
    setModalOpen(true);
  };

  const openEditModal = (task: Task) => {
    if (!canEditTaskDetails(task)) return;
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
  const showActions = tasks.some((task) => canEditTaskDetails(task));
  const assignableFilterMembers = members.filter(
    (member) => member.user_id !== userId && member.role !== "viewer"
  );
  const creatorFilterMembers = members.filter(
    (member) => member.user_id !== userId && member.role !== "viewer"
  );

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
          {canCreateTasks && (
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
      {role === "viewer" && activeWorkspace && <ReadOnlyNotice />}

      <div className="card filters-card">
        <div className="filters-grid">
          <div className="filter-search-wrap">
            <Search size={15} className="search-icon" aria-hidden="true" />
            <input
              type="search"
              className="form-input filter-search-input"
              placeholder="Search tasks by title or description..."
              aria-label="Search tasks"
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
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
              {role !== "viewer" && <option value="me">Assigned to me</option>}
              <option value="unassigned">Unassigned</option>
              {assignableFilterMembers.map((member) => (
                <option key={member.user_id} value={member.user_id}>
                  {member.full_name}
                </option>
              ))}
            </select>

            <select
              className="form-input"
              aria-label="Filter by creator"
              value={creatorFilter}
              onChange={(e) => {
                setCreatorFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All creators</option>
              {role !== "viewer" && (
                <option value="me">Created by me</option>
              )}
              {creatorFilterMembers.map((member) => (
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

            <select
              className="form-input"
              aria-label="Filter by label"
              value={labelFilter}
              onChange={(e) => {
                setLabelFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All labels</option>
              {labels.map((label) => (
                <option key={label.id} value={label.id}>
                  {label.name}
                </option>
              ))}
            </select>

            <select
              className="form-input"
              aria-label="Sort tasks by"
              value={sort}
              onChange={(e) => {
                setSort(e.target.value as TaskSort);
                setPage(1);
              }}
            >
              <option value="due_date">Sort: Due date</option>
              <option value="priority">Sort: Priority</option>
              <option value="title">Sort: Title</option>
              <option value="created_at">Sort: Recently created</option>
              <option value="updated_at">Sort: Recently updated</option>
            </select>

            <select
              className="form-input"
              aria-label="Sort direction"
              value={order}
              onChange={(e) => {
                setOrder(e.target.value as TaskOrder | "");
                setPage(1);
              }}
            >
              <option value="">Sort: Default direction</option>
              <option value="asc">Ascending</option>
              <option value="desc">Descending</option>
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
              canCreateTasks ? (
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
                  {showActions && (
                    <th style={{ textAlign: "right" }}>Actions</th>
                  )}
                </tr>
              </thead>
              <tbody>
                {tasks.map((task) => {
                  const isCompleted = task.status === "completed";
                  const isBusy = busyTaskId === task.id;
                  const canToggle =
                    canChangeTaskStatus(task) &&
                    (task.status === "completed" ||
                      task.status === "in_progress");
                  const checklistTotal = task.checklist_total ?? 0;
                  const checklistDone = task.checklist_done ?? 0;
                  return (
                    <tr key={task.id}>
                      <td>
                        <input
                          type="checkbox"
                          checked={isCompleted}
                          disabled={isBusy || !canToggle}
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
                            {(task.labels ?? []).map((label) => (
                              <span key={label.id} className="label-chip">
                                {label.name}
                              </span>
                            ))}
                            {checklistTotal > 0 && (
                              <span className="context-chip">
                                Checklist {checklistDone}/{checklistTotal}
                              </span>
                            )}
                          </div>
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
                            <span>
                              {task.assignee.full_name}
                              {task.assignee_is_workspace_member === false
                                ? " (removed)"
                                : ""}
                            </span>
                          </span>
                        ) : (
                          <span className="text-muted-sm">Unassigned</span>
                        )}
                      </td>
                      {showActions && (
                        <td>
                          <div className="row-actions">
                            {canEditTaskDetails(task) && (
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
