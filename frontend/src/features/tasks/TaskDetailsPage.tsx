import { ArrowLeft, CheckCircle2, Pencil, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useWorkspace } from "../../app/WorkspaceContext";
import { usePermissionErrorHandler, usePermissions } from "../../app/permissions";
import { ErrorAlert } from "../../components/ui/ErrorAlert";
import { LoadingState } from "../../components/ui/LoadingState";
import { ReadOnlyNotice } from "../../components/ui/PermissionNotice";
import { ApiError } from "../../services/apiClient";
import { taskApi } from "../../services/taskApi";
import { workspaceApi } from "../../services/workspaceApi";
import type { Task, TaskStatus, WorkspaceMember } from "../../types/api";
import {
  formatDueDate,
  TASK_STATUS_OPTIONS,
  TaskPriorityBadge,
  TaskStatusBadge,
} from "./TaskBadges";
import { TaskFormModal } from "./TaskFormModal";

export function TaskDetailsPage() {
  const { taskId } = useParams<{ taskId: string }>();
  const navigate = useNavigate();
  const { activeWorkspace } = useWorkspace();
  const {
    canEditResources,
    canDeleteResources,
    canWriteResources,
  } = usePermissions();
  const permissionError = usePermissionErrorHandler();

  const [task, setTask] = useState<Task | null>(null);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [editOpen, setEditOpen] = useState(false);

  const loadTask = useCallback(async () => {
    if (!taskId) return;
    setLoading(true);
    setError(null);
    setNotFound(false);
    try {
      const data = await taskApi.get(taskId);
      setTask(data);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setNotFound(true);
      } else {
        setError(
          err instanceof Error ? err.message : "Could not load task details."
        );
      }
    } finally {
      setLoading(false);
    }
  }, [taskId]);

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
    return () => {
      cancelled = true;
    };
  }, [task?.workspace_id, activeWorkspace?.id]);

  const handleStatusChange = async (newStatus: TaskStatus) => {
    if (!task || !canEditResources) return;
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const updated = await taskApi.update(task.id, { status: newStatus });
      setTask(updated);
      setFeedback("Task status updated.");
    } catch (err) {
      setError(permissionError(err, "Could not update status."));
    } finally {
      setSaving(false);
    }
  };

  const handleAssigneeChange = async (newAssigneeId: string) => {
    if (!task || !canEditResources) return;
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const updated = await taskApi.update(task.id, {
        assignee_id: newAssigneeId || null,
      });
      setTask(updated);
      setFeedback("Assignee updated.");
    } catch (err) {
      setError(permissionError(err, "Could not update assignee."));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!task || !canDeleteResources) return;
    if (!window.confirm(`Delete task "${task.title}"? This cannot be undone.`)) {
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await taskApi.remove(task.id);
      navigate("/app/tasks", { replace: true });
    } catch (err) {
      setError(permissionError(err, "Could not delete task."));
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
          </div>
        </div>

        <div className="page-header-actions">
          {canEditResources && task.status !== "completed" && (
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
          {canEditResources && (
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
          {canDeleteResources && (
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => void handleDelete()}
              disabled={saving}
            >
              <Trash2 size={15} aria-hidden="true" />
              <span>Delete Task</span>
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
      {!canWriteResources && activeWorkspace && <ReadOnlyNotice />}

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
              disabled={saving || !canEditResources}
              onChange={(e) =>
                void handleStatusChange(e.target.value as TaskStatus)
              }
            >
              {TASK_STATUS_OPTIONS.map((opt) => (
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
              disabled={saving || !canEditResources}
              onChange={(e) => void handleAssigneeChange(e.target.value)}
            >
              <option value="">Unassigned</option>
              {members.map((member) => (
                <option key={member.user_id} value={member.user_id}>
                  {member.full_name}
                </option>
              ))}
            </select>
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

      {canEditResources && (
        <TaskFormModal
          isOpen={editOpen}
        workspaceId={task.workspace_id}
        task={task}
        members={members}
        onClose={() => setEditOpen(false)}
          onSaved={(updated) => {
            setTask(updated);
            setFeedback("Task updated.");
          }}
        />
      )}
    </div>
  );
}
