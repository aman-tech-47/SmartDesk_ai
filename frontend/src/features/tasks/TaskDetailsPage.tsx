import {
  ArrowLeft,
  CheckCircle2,
  History as HistoryIcon,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { useWorkspace } from "../../app/WorkspaceContext";
import {
  allowedTaskStatusOptions,
  usePermissionErrorHandler,
  usePermissions,
} from "../../app/permissions";
import { ErrorAlert } from "../../components/ui/ErrorAlert";
import { LoadingState } from "../../components/ui/LoadingState";
import { ReadOnlyNotice } from "../../components/ui/PermissionNotice";
import { formatAuditDateTime } from "../../features/audit/auditHelpers";
import { ApiError } from "../../services/apiClient";
import { auditApi } from "../../services/auditApi";
import { labelApi } from "../../services/labelApi";
import { taskApi } from "../../services/taskApi";
import { workspaceApi } from "../../services/workspaceApi";
import type {
  AuditLog,
  Label,
  Task,
  TaskComment,
  TaskPriority,
  TaskStatus,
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

const COMMENTS_PAGE_SIZE = 20;
const HISTORY_PAGE_SIZE = 10;

export function TaskDetailsPage() {
  const { taskId } = useParams<{ taskId: string }>();
  const { activeWorkspace } = useWorkspace();
  const {
    role,
    userId,
    isOwner,
    isAdmin,
    canEditTaskDetails,
    canChangeTaskStatus,
    canReassignTask,
  } = usePermissions();
  const permissionError = usePermissionErrorHandler();

  const [task, setTask] = useState<Task | null>(null);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [labels, setLabels] = useState<Label[]>([]);
  const [workspaceTasks, setWorkspaceTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [editOpen, setEditOpen] = useState(false);

  const [newChecklistTitle, setNewChecklistTitle] = useState("");
  const [dependsOnId, setDependsOnId] = useState("");
  const [newLabelName, setNewLabelName] = useState("");

  const [comments, setComments] = useState<TaskComment[]>([]);
  const [commentsPage, setCommentsPage] = useState(1);
  const [commentsTotalPages, setCommentsTotalPages] = useState(1);
  const [commentBody, setCommentBody] = useState("");
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingCommentBody, setEditingCommentBody] = useState("");

  const [history, setHistory] = useState<AuditLog[]>([]);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyTotalPages, setHistoryTotalPages] = useState(1);

  const loadTask = useCallback(
    async (silent = false) => {
      if (!taskId) return;
      if (!silent) {
        setLoading(true);
        setError(null);
        setNotFound(false);
      }
      try {
        const data = await taskApi.get(taskId);
        if (!data) return;
        setTask(data);
      } catch (err) {
        if (!silent) {
          if (err instanceof ApiError && err.status === 404) {
            setNotFound(true);
          } else {
            setError(
              err instanceof Error
                ? err.message
                : "Could not load task details."
            );
          }
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [taskId]
  );

  const loadComments = useCallback(
    async (page = commentsPage) => {
      if (!taskId) return;
      if (typeof taskApi.listComments !== "function") {
        setComments([]);
        return;
      }
      try {
        const response = await taskApi.listComments(taskId, {
          page,
          page_size: COMMENTS_PAGE_SIZE,
        });
        if (!response) return;
        setComments(response.items);
        setCommentsTotalPages(response.total_pages);
      } catch {
        setComments([]);
      }
    },
    [taskId, commentsPage]
  );

  const loadHistory = useCallback(
    async (workspaceId: string, page = historyPage) => {
      if (!taskId || !workspaceId) return;
      if (typeof auditApi.list !== "function") {
        setHistory([]);
        return;
      }
      try {
        const response = await auditApi.list({
          workspace_id: workspaceId,
          entity_type: "task",
          entity_id: taskId,
          page,
          page_size: HISTORY_PAGE_SIZE,
        });
        if (!response) return;
        setHistory(response.items);
        setHistoryTotalPages(response.total_pages);
      } catch {
        setHistory([]);
      }
    },
    [taskId, historyPage]
  );

  useEffect(() => {
    void loadTask();
  }, [loadTask]);

  useEffect(() => {
    const workspaceId = task?.workspace_id || activeWorkspace?.id;
    if (!workspaceId) return;
    let cancelled = false;
    workspaceApi
      .listMembers(workspaceId)
      .then((list) => {
        if (!cancelled) setMembers(list);
      })
      .catch(() => {
        if (!cancelled) setMembers([]);
      });
    const labelRequest = Promise.resolve(
      typeof labelApi.list === "function"
        ? labelApi.list(workspaceId)
        : { items: [] as Label[], total: 0 }
    );
    labelRequest
      .then((res) => {
        if (!cancelled) setLabels(res?.items ?? []);
      })
      .catch(() => {
        if (!cancelled) setLabels([]);
      });
    const taskListRequest = Promise.resolve(
      typeof taskApi.list === "function"
        ? taskApi.list({ workspace_id: workspaceId, page_size: 100 })
        : {
            items: [] as Task[],
            total: 0,
            page: 1,
            page_size: 100,
            total_pages: 1,
          }
    );
    taskListRequest
      .then((res) => {
        if (!cancelled) setWorkspaceTasks(res?.items ?? []);
      })
      .catch(() => {
        if (!cancelled) setWorkspaceTasks([]);
      });
    return () => {
      cancelled = true;
    };
  }, [task?.workspace_id, activeWorkspace?.id]);

  useEffect(() => {
    if (!task?.id) return;
    void loadComments(commentsPage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task?.id, commentsPage]);

  useEffect(() => {
    if (!task?.id || !task.workspace_id) return;
    void loadHistory(task.workspace_id, historyPage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task?.id, task?.workspace_id, historyPage]);

  const refreshAfterChange = async () => {
    await loadTask(true);
    if (taskId) {
      await Promise.all([
        loadComments(commentsPage),
        task?.workspace_id
          ? loadHistory(task.workspace_id, historyPage)
          : Promise.resolve(),
      ]);
    }
  };

  const handleStatusChange = async (newStatus: TaskStatus) => {
    if (!task || !canChangeTaskStatus(task)) return;
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const updated = await taskApi.update(task.id, { status: newStatus });
      setTask(updated);
      setFeedback("Task status updated.");
      await refreshAfterChange();
    } catch (err) {
      setError(permissionError(err, "Could not update status."));
    } finally {
      setSaving(false);
    }
  };

  const handlePriorityChange = async (newPriority: TaskPriority) => {
    if (!task || !canEditTaskDetails(task)) return;
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const updated = await taskApi.update(task.id, { priority: newPriority });
      setTask(updated);
      setFeedback("Task priority updated.");
      await refreshAfterChange();
    } catch (err) {
      setError(permissionError(err, "Could not update priority."));
    } finally {
      setSaving(false);
    }
  };

  const handleAssigneeChange = async (newAssigneeId: string) => {
    if (!task || !canReassignTask(task)) return;
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const updated = await taskApi.update(task.id, {
        assignee_id: newAssigneeId || null,
      });
      setTask(updated);
      setFeedback("Assignee updated.");
      await refreshAfterChange();
    } catch (err) {
      setError(permissionError(err, "Could not update assignee."));
    } finally {
      setSaving(false);
    }
  };

  const handleLabelToggle = async (labelId: string) => {
    if (!task || !canEditTaskDetails(task)) return;
    const currentIds = (task.labels ?? []).map((label) => label.id);
    const nextIds = currentIds.includes(labelId)
      ? currentIds.filter((id) => id !== labelId)
      : [...currentIds, labelId];
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const updated = await taskApi.update(task.id, { label_ids: nextIds });
      setTask(updated);
      setFeedback("Task labels updated.");
      await refreshAfterChange();
    } catch (err) {
      setError(permissionError(err, "Could not update labels."));
    } finally {
      setSaving(false);
    }
  };

  const handleCreateLabel = async (e: FormEvent) => {
    e.preventDefault();
    if (!task || !(isOwner || isAdmin)) return;
    const cleaned = newLabelName.trim();
    if (!cleaned) return;
    setSaving(true);
    setError(null);
    try {
      await labelApi.create(task.workspace_id, { name: cleaned });
      setNewLabelName("");
      const res = await labelApi.list(task.workspace_id);
      setLabels(res.items);
      setFeedback(`Label "${cleaned}" created.`);
    } catch (err) {
      setError(permissionError(err, "Could not create label."));
    } finally {
      setSaving(false);
    }
  };

  const handleRenameLabel = async (label: Label) => {
    if (!task || !(isOwner || isAdmin)) return;
    const nextName = window.prompt("Rename label", label.name);
    if (!nextName || !nextName.trim() || nextName.trim() === label.name) return;
    setSaving(true);
    setError(null);
    try {
      await labelApi.update(label.id, { name: nextName.trim() });
      const res = await labelApi.list(task.workspace_id);
      setLabels(res.items);
      await refreshAfterChange();
      setFeedback("Label updated.");
    } catch (err) {
      setError(permissionError(err, "Could not update label."));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteLabel = async (label: Label) => {
    if (!task || !(isOwner || isAdmin)) return;
    setSaving(true);
    setError(null);
    try {
      await labelApi.remove(label.id);
      const res = await labelApi.list(task.workspace_id);
      setLabels(res.items);
      await refreshAfterChange();
      setFeedback(`Label "${label.name}" deleted.`);
    } catch (err) {
      setError(permissionError(err, "Could not delete label."));
    } finally {
      setSaving(false);
    }
  };

  const handleChecklistAdd = async (e: FormEvent) => {
    e.preventDefault();
    if (!task || !canEditTaskDetails(task)) return;
    const cleaned = newChecklistTitle.trim();
    if (!cleaned) return;
    setSaving(true);
    setError(null);
    try {
      await taskApi.addChecklistItem(task.id, cleaned);
      setNewChecklistTitle("");
      await refreshAfterChange();
    } catch (err) {
      setError(permissionError(err, "Could not add checklist item."));
    } finally {
      setSaving(false);
    }
  };

  const handleChecklistToggle = async (
    itemId: string,
    isDone: boolean
  ) => {
    if (!task || !canChangeTaskStatus(task)) return;
    setSaving(true);
    setError(null);
    try {
      await taskApi.updateChecklistItem(task.id, itemId, {
        is_done: !isDone,
      });
      await refreshAfterChange();
    } catch (err) {
      setError(permissionError(err, "Could not update checklist item."));
    } finally {
      setSaving(false);
    }
  };

  const handleChecklistDelete = async (itemId: string) => {
    if (!task || !canEditTaskDetails(task)) return;
    setSaving(true);
    setError(null);
    try {
      await taskApi.deleteChecklistItem(task.id, itemId);
      await refreshAfterChange();
    } catch (err) {
      setError(permissionError(err, "Could not delete checklist item."));
    } finally {
      setSaving(false);
    }
  };

  const handleDependencyAdd = async (e: FormEvent) => {
    e.preventDefault();
    if (!task || !canEditTaskDetails(task) || !dependsOnId) return;
    setSaving(true);
    setError(null);
    try {
      await taskApi.addDependency(task.id, dependsOnId);
      setDependsOnId("");
      await refreshAfterChange();
      setFeedback("Dependency added.");
    } catch (err) {
      setError(permissionError(err, "Could not add dependency."));
    } finally {
      setSaving(false);
    }
  };

  const handleDependencyRemove = async (dependsOnTaskId: string) => {
    if (!task || !canEditTaskDetails(task)) return;
    setSaving(true);
    setError(null);
    try {
      await taskApi.removeDependency(task.id, dependsOnTaskId);
      await refreshAfterChange();
      setFeedback("Dependency removed.");
    } catch (err) {
      setError(permissionError(err, "Could not remove dependency."));
    } finally {
      setSaving(false);
    }
  };

  const handleAddComment = async (e: FormEvent) => {
    e.preventDefault();
    if (!task || role === "viewer") return;
    const cleaned = commentBody.trim();
    if (!cleaned) return;
    setSaving(true);
    setError(null);
    try {
      await taskApi.addComment(task.id, cleaned);
      setCommentBody("");
      await refreshAfterChange();
    } catch (err) {
      setError(permissionError(err, "Could not add comment."));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveCommentEdit = async (commentId: string) => {
    if (!task) return;
    const cleaned = editingCommentBody.trim();
    if (!cleaned) return;
    setSaving(true);
    setError(null);
    try {
      await taskApi.updateComment(task.id, commentId, cleaned);
      setEditingCommentId(null);
      setEditingCommentBody("");
      await refreshAfterChange();
    } catch (err) {
      setError(permissionError(err, "Could not update comment."));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    if (!task) return;
    setSaving(true);
    setError(null);
    try {
      await taskApi.deleteComment(task.id, commentId);
      await refreshAfterChange();
    } catch (err) {
      setError(permissionError(err, "Could not delete comment."));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <LoadingState label="Loading task details..." />;
  }

  if (notFound) {
    return (
      <div className="card" style={{ maxWidth: 540 }}>
        <h1 className="page-title">Task not found</h1>
        <p className="page-description" style={{ marginBottom: 16 }}>
          This task may have been deleted or the URL is invalid.
        </p>
        <Link to="/app/tasks" className="btn btn-primary">
          Back to My Tasks
        </Link>
      </div>
    );
  }

  if (error && !task) {
    return (
      <div>
        <ErrorAlert message={error} onRetry={() => void loadTask()} />
        <Link to="/app/tasks" className="btn btn-secondary">
          Back to My Tasks
        </Link>
      </div>
    );
  }

  if (!task) return null;

  const canModify = !task.is_archived;
  const canEdit = canEditTaskDetails(task) && canModify;
  const canStatus = canChangeTaskStatus(task) && canModify;
  const canReassign = canReassignTask(task) && canModify;
  const canComment = role !== "viewer" && canModify;
  const checklist = task.checklist_items ?? [];
  const checklistDone = checklist.filter((item) => item.is_done).length;
  const taskLabels = task.labels ?? [];
  const blockedBy = task.blocked_by ?? [];
  const blocks = task.blocks ?? [];
  const blockedByIds = new Set(blockedBy.map((item) => item.id));
  const dependencyOptions = workspaceTasks.filter(
    (candidate) =>
      candidate.id !== task.id && !blockedByIds.has(candidate.id)
  );
  const staleAssignee =
    task.assignee && task.assignee_is_workspace_member === false;

  return (
    <div>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link to="/app/tasks" className="text-link breadcrumb-link">
          <ArrowLeft size={15} aria-hidden="true" />
          <span>My Tasks</span>
        </Link>
        <span aria-hidden="true">/</span>
        <span>{task.title}</span>
      </nav>

      <div className="page-header">
        <div>
          <h1 className="page-title">{task.title}</h1>
          <div className="badge-row">
            <TaskStatusBadge status={task.status} />
            <TaskPriorityBadge priority={task.priority} />
            {task.is_overdue && (
              <span className="badge badge-overdue">Overdue</span>
            )}
            {taskLabels.map((label) => (
              <span key={label.id} className="label-chip">
                {label.name}
              </span>
            ))}
          </div>
        </div>

        <div className="page-header-actions">
          {canStatus && task.status === "in_progress" && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void handleStatusChange("completed")}
              disabled={saving}
            >
              <CheckCircle2 size={16} aria-hidden="true" />
              <span>Mark Complete</span>
            </button>
          )}
          {canStatus && task.status === "completed" && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void handleStatusChange("todo")}
              disabled={saving}
            >
              <RotateCcw size={15} aria-hidden="true" />
              <span>Reopen Task</span>
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setEditOpen(true)}
              disabled={saving}
            >
              <Pencil size={15} aria-hidden="true" />
              <span>Edit Task</span>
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

      {error && <ErrorAlert message={error} />}
      {role === "viewer" && activeWorkspace && <ReadOnlyNotice />}

      <div className="task-detail-grid">
        <div className="card">
          <div className="section-header-row">
            <h2 className="section-heading" style={{ margin: 0 }}>
              Description
            </h2>
          </div>
          {task.description ? (
            <p className="task-description-text">{task.description}</p>
          ) : (
            <p className="text-muted-sm" style={{ margin: 0 }}>
              No description provided.
            </p>
          )}
        </div>

        <div className="card">
          <div className="section-header-row">
            <h2 className="section-heading" style={{ margin: 0 }}>
              Details
            </h2>
          </div>
          <div className="form-group">
            <label htmlFor="detail-status-select" className="form-label">
              Change Status
            </label>
            <select
              id="detail-status-select"
              className="form-input"
              value={task.status}
              disabled={saving || !canStatus}
              onChange={(e) =>
                void handleStatusChange(e.target.value as TaskStatus)
              }
            >
              {TASK_STATUS_OPTIONS.filter((opt) =>
                allowedTaskStatusOptions(task.status).includes(opt.value)
              ).map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="form-group">
            <label htmlFor="detail-priority-select" className="form-label">
              Priority
            </label>
            <select
              id="detail-priority-select"
              className="form-input"
              value={task.priority}
              disabled={saving || !canEdit}
              onChange={(e) =>
                void handlePriorityChange(e.target.value as TaskPriority)
              }
            >
              {TASK_PRIORITY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="form-group">
            <label htmlFor="detail-assignee-select" className="form-label">
              Assignee
            </label>
            <select
              id="detail-assignee-select"
              className="form-input"
              value={task.assignee?.user_id ?? ""}
              disabled={saving || !canReassign}
              onChange={(e) => void handleAssigneeChange(e.target.value)}
            >
              <option value="">Unassigned</option>
              {staleAssignee && task.assignee && (
                <option value={task.assignee.user_id}>
                  {task.assignee.full_name} (removed from workspace)
                </option>
              )}
              {members
                .filter((member) => member.role !== "viewer")
                .map((member) => (
                  <option key={member.user_id} value={member.user_id}>
                    {member.full_name}
                  </option>
                ))}
            </select>
            {staleAssignee && task.assignee && (
              <span className="field-hint text-danger">
                {task.assignee.full_name} is no longer a workspace member and
                cannot receive task notifications.
              </span>
            )}
          </div>

          <dl className="detail-meta-list">
            <div>
              <dt>Due Date</dt>
              <dd className={task.is_overdue ? "text-danger" : ""}>
                {formatDueDate(task.due_date)}
              </dd>
            </div>
            <div>
              <dt>Linked Project</dt>
              <dd>
                {task.project ? (
                  <Link
                    to={`/app/projects/${task.project.id}`}
                    className="text-link"
                  >
                    {task.project.name}
                  </Link>
                ) : (
                  <span className="text-muted-sm">None</span>
                )}
              </dd>
            </div>
            <div>
              <dt>Linked Event</dt>
              <dd>
                {task.event ? (
                  <Link
                    to={`/app/events/${task.event.id}`}
                    className="text-link"
                  >
                    {task.event.title}
                  </Link>
                ) : (
                  <span className="text-muted-sm">None</span>
                )}
              </dd>
            </div>
            <div>
              <dt>Created By</dt>
              <dd>{task.created_by.full_name}</dd>
            </div>
            <div>
              <dt>Created At</dt>
              <dd>{new Date(task.created_at).toLocaleString()}</dd>
            </div>
            <div>
              <dt>Last Updated</dt>
              <dd>{new Date(task.updated_at).toLocaleString()}</dd>
            </div>
          </dl>
        </div>
      </div>

      <div className="card task-section-card">
        <h2 className="section-heading">Labels</h2>
        {labels.length === 0 && taskLabels.length === 0 ? (
          <p className="text-muted-sm">No labels in this workspace yet.</p>
        ) : (
          <div className="label-checkbox-grid">
            {(labels.length > 0 ? labels : []).map((label) => {
              const checked = taskLabels.some((item) => item.id === label.id);
              return (
                <label key={label.id} className="label-checkbox-item">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={saving || !canEdit}
                    onChange={() => void handleLabelToggle(label.id)}
                  />
                  <span>{label.name}</span>
                </label>
              );
            })}
          </div>
        )}
        {(isOwner || isAdmin) && (
          <div className="label-manager">
            <form className="inline-form" onSubmit={handleCreateLabel}>
              <input
                type="text"
                className="form-input"
                placeholder="New label name"
                aria-label="New label name"
                value={newLabelName}
                maxLength={60}
                onChange={(e) => setNewLabelName(e.target.value)}
              />
              <button
                type="submit"
                className="btn btn-secondary btn-sm"
                disabled={saving || !newLabelName.trim()}
              >
                Add Label
              </button>
            </form>
            {labels.length > 0 && (
              <ul className="label-manager-list">
                {labels.map((label) => (
                  <li key={label.id}>
                    <span>{label.name}</span>
                    <span className="row-actions">
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        aria-label={`Rename label ${label.name}`}
                        disabled={saving}
                        onClick={() => void handleRenameLabel(label)}
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        aria-label={`Delete label ${label.name}`}
                        disabled={saving}
                        onClick={() => void handleDeleteLabel(label)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <div className="card task-section-card">
        <div className="section-header-row">
          <h2 className="section-heading" style={{ margin: 0 }}>
            Checklist
          </h2>
          {checklist.length > 0 && (
            <span className="text-muted-sm">
              {checklistDone}/{checklist.length} complete
            </span>
          )}
        </div>
        {checklist.length === 0 ? (
          <p className="text-muted-sm">No checklist items yet.</p>
        ) : (
          <ul className="checklist-list">
            {checklist.map((item) => (
              <li key={item.id} className="checklist-item">
                <label>
                  <input
                    type="checkbox"
                    checked={item.is_done}
                    disabled={saving || !canStatus}
                    onChange={() =>
                      void handleChecklistToggle(item.id, item.is_done)
                    }
                    aria-label={`Mark ${item.title} as ${
                      item.is_done ? "incomplete" : "complete"
                    }`}
                  />
                  <span className={item.is_done ? "task-completed" : ""}>
                    {item.title}
                  </span>
                </label>
                {canEdit && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    aria-label={`Delete checklist item ${item.title}`}
                    disabled={saving}
                    onClick={() => void handleChecklistDelete(item.id)}
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {canEdit && (
          <form className="inline-form" onSubmit={handleChecklistAdd}>
            <input
              type="text"
              className="form-input"
              placeholder="Add checklist item..."
              aria-label="New checklist item"
              value={newChecklistTitle}
              maxLength={200}
              onChange={(e) => setNewChecklistTitle(e.target.value)}
            />
            <button
              type="submit"
              className="btn btn-secondary btn-sm"
              disabled={saving || !newChecklistTitle.trim()}
            >
              <Plus size={14} aria-hidden="true" />
              Add
            </button>
          </form>
        )}
      </div>

      <div className="card task-section-card">
        <h2 className="section-heading">Dependencies</h2>
        <div className="dependency-columns">
          <div>
            <h3 className="subheading">Blocked by</h3>
            {blockedBy.length === 0 ? (
              <p className="text-muted-sm">No blocking tasks.</p>
            ) : (
              <ul className="dependency-list">
                {blockedBy.map((dep) => (
                  <li key={dep.id}>
                    <Link to={`/app/tasks/${dep.id}`} className="text-link">
                      {dep.title}
                    </Link>
                    <TaskStatusBadge status={dep.status} />
                    {dep.is_archived && (
                      <span className="text-muted-sm">Archived</span>
                    )}
                    {canEdit && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        aria-label={`Remove dependency ${dep.title}`}
                        disabled={saving}
                        onClick={() => void handleDependencyRemove(dep.id)}
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <h3 className="subheading">Blocks</h3>
            {blocks.length === 0 ? (
              <p className="text-muted-sm">This task blocks no other tasks.</p>
            ) : (
              <ul className="dependency-list">
                {blocks.map((dep) => (
                  <li key={dep.id}>
                    <Link to={`/app/tasks/${dep.id}`} className="text-link">
                      {dep.title}
                    </Link>
                    <TaskStatusBadge status={dep.status} />
                    {dep.is_archived && (
                      <span className="text-muted-sm">Archived</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
        {canEdit && (
          <form className="inline-form" onSubmit={handleDependencyAdd}>
            <select
              className="form-input"
              aria-label="Add blocking task"
              value={dependsOnId}
              onChange={(e) => setDependsOnId(e.target.value)}
            >
              <option value="">Select a task this task depends on...</option>
              {dependencyOptions.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.title}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="btn btn-secondary btn-sm"
              disabled={saving || !dependsOnId}
            >
              <Plus size={14} aria-hidden="true" />
              Add Dependency
            </button>
          </form>
        )}
      </div>

      <div className="card task-section-card">
        <h2 className="section-heading">Comments</h2>
        {comments.length === 0 ? (
          <p className="text-muted-sm">No comments yet.</p>
        ) : (
          <ul className="comment-list">
            {comments.map((comment) => {
              const isOwn = comment.author.user_id === userId;
              const isEditing = editingCommentId === comment.id;
              return (
                <li key={comment.id} className="comment-item">
                  <div className="comment-meta">
                    <strong>{comment.author.full_name}</strong>
                    <span className="text-muted-sm">
                      {formatAuditDateTime(comment.created_at)}
                      {comment.edited_at ? " (edited)" : ""}
                    </span>
                  </div>
                  {isEditing ? (
                    <div className="comment-edit">
                      <textarea
                        className="form-input"
                        rows={2}
                        aria-label="Edit comment"
                        value={editingCommentBody}
                        onChange={(e) => setEditingCommentBody(e.target.value)}
                      />
                      <div className="row-actions">
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={saving}
                          onClick={() => void handleSaveCommentEdit(comment.id)}
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            setEditingCommentId(null);
                            setEditingCommentBody("");
                          }}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <p className="comment-body">{comment.body}</p>
                      {isOwn && canComment && (
                        <div className="row-actions">
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            aria-label="Edit comment"
                            onClick={() => {
                              setEditingCommentId(comment.id);
                              setEditingCommentBody(comment.body);
                            }}
                          >
                            <Pencil size={13} />
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            aria-label="Delete comment"
                            disabled={saving}
                            onClick={() => void handleDeleteComment(comment.id)}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {commentsTotalPages > 1 && (
          <div className="pagination-bar">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={commentsPage <= 1}
              onClick={() => setCommentsPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </button>
            <span className="text-muted-sm">
              Page {commentsPage} of {commentsTotalPages}
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={commentsPage >= commentsTotalPages}
              onClick={() =>
                setCommentsPage((p) => Math.min(commentsTotalPages, p + 1))
              }
            >
              Next
            </button>
          </div>
        )}
        {canComment ? (
          <form className="comment-form" onSubmit={handleAddComment}>
            <textarea
              className="form-input"
              rows={2}
              placeholder="Add a comment..."
              aria-label="New comment"
              maxLength={2000}
              value={commentBody}
              onChange={(e) => setCommentBody(e.target.value)}
            />
            <button
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={saving || !commentBody.trim()}
            >
              Add Comment
            </button>
          </form>
        ) : (
          <p className="text-muted-sm">Comments are read-only for your role.</p>
        )}
      </div>

      <div className="card task-section-card">
        <div className="section-header-row">
          <h2 className="section-heading" style={{ margin: 0 }}>
            <HistoryIcon size={16} aria-hidden="true" /> History
          </h2>
        </div>
        {history.length === 0 ? (
          <p className="text-muted-sm">No history entries yet.</p>
        ) : (
          <ul className="history-list">
            {history.map((entry) => (
              <li key={entry.id} className="history-item">
                <div className="history-meta">
                  <strong>{entry.actor?.full_name ?? "System"}</strong>
                  <span className="text-muted-sm">
                    {formatAuditDateTime(entry.created_at)}
                  </span>
                </div>
                <div>{entry.summary}</div>
                {entry.details && (
                  <div className="text-muted-sm">{entry.details}</div>
                )}
              </li>
            ))}
          </ul>
        )}
        {historyTotalPages > 1 && (
          <div className="pagination-bar">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={historyPage <= 1}
              onClick={() => setHistoryPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </button>
            <span className="text-muted-sm">
              Page {historyPage} of {historyTotalPages}
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={historyPage >= historyTotalPages}
              onClick={() =>
                setHistoryPage((p) => Math.min(historyTotalPages, p + 1))
              }
            >
              Next
            </button>
          </div>
        )}
      </div>

      {canEdit && (
        <TaskFormModal
          isOpen={editOpen}
          workspaceId={task.workspace_id}
          task={task}
          members={members}
          onClose={() => setEditOpen(false)}
          onSaved={(updated) => {
            setTask(updated);
            setFeedback("Task updated.");
            void loadHistory(updated.workspace_id, historyPage);
          }}
        />
      )}
    </div>
  );
}
