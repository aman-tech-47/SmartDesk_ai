import { Archive, ArrowLeft, Pencil, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useWorkspace } from "../../app/WorkspaceContext";
import { usePermissionErrorHandler, usePermissions } from "../../app/permissions";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorAlert } from "../../components/ui/ErrorAlert";
import { LoadingState } from "../../components/ui/LoadingState";
import { ReadOnlyNotice } from "../../components/ui/PermissionNotice";
import { ProgressBar } from "../../components/ui/ProgressBar";
import { ApiError } from "../../services/apiClient";
import { projectApi } from "../../services/projectApi";
import { taskApi } from "../../services/taskApi";
import { workspaceApi } from "../../services/workspaceApi";
import type {
  ProjectDetail,
  TaskStatus,
  WorkspaceMember,
} from "../../types/api";
import {
  formatDueDate,
  TASK_STATUS_OPTIONS,
  TaskPriorityBadge,
} from "../tasks/TaskBadges";
import { TaskFormModal } from "../tasks/TaskFormModal";
import { formatDateOnly, ProjectStatusBadge } from "./ProjectBadges";
import { ProjectFormModal } from "./ProjectFormModal";

export function ProjectDetailsPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();
  const { activeWorkspace } = useWorkspace();
  const {
    canCreateResources,
    canEditResources,
    canDeleteResources,
    canWriteResources,
  } = usePermissions();
  const permissionError = usePermissionErrorHandler();

  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [editProjectOpen, setEditProjectOpen] = useState(false);
  const [addTaskOpen, setAddTaskOpen] = useState(false);

  const loadProject = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    setError(null);
    setNotFound(false);
    try {
      setProject(await projectApi.get(projectId));
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setNotFound(true);
      } else {
        setError(
          err instanceof Error ? err.message : "Could not load project."
        );
      }
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void loadProject();
  }, [loadProject]);

  useEffect(() => {
    const wsId = project?.workspace_id || activeWorkspace?.id;
    if (!wsId) return;
    let cancelled = false;
    workspaceApi
      .listMembers(wsId)
      .then((list) => {
        if (!cancelled) setMembers(list);
      })
      .catch(() => {
        if (!cancelled) setMembers([]);
      });
    return () => {
      cancelled = true;
    };
  }, [project?.workspace_id, activeWorkspace?.id]);

  const handleTaskStatusChange = async (taskId: string, status: TaskStatus) => {
    if (!canEditResources) return;
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      await taskApi.update(taskId, { status });
      setFeedback("Task status updated.");
      await loadProject();
    } catch (err) {
      setError(permissionError(err, "Could not update task."));
    } finally {
      setSaving(false);
    }
  };

  const handleArchive = async () => {
    if (!project || !canEditResources) return;
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      await projectApi.update(project.id, { status: "archived" });
      setFeedback("Project archived.");
      await loadProject();
    } catch (err) {
      setError(permissionError(err, "Could not archive project."));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!project || !canDeleteResources) return;
    const linkedNote =
      project.total_tasks > 0
        ? ` Its ${project.total_tasks} linked task(s) will be kept in My Tasks and unlinked.`
        : "";
    if (!window.confirm(`Delete project "${project.name}"?${linkedNote}`)) {
      return;
    }
    setSaving(true);
    try {
      await projectApi.remove(project.id);
      navigate("/app/projects", { replace: true });
    } catch (err) {
      setError(permissionError(err, "Could not delete project."));
      setSaving(false);
    }
  };

  if (loading) return <LoadingState label="Loading project..." />;

  if (notFound) {
    return (
      <div className="card" style={{ maxWidth: 540 }}>
        <h1 className="page-title">Project not found</h1>
        <p className="page-description" style={{ marginBottom: 16 }}>
          This project may have been deleted or the URL is invalid.
        </p>
        <Link to="/app/projects" className="btn btn-primary">
          Back to Projects
        </Link>
      </div>
    );
  }

  if (error && !project) {
    return (
      <div>
        <ErrorAlert message={error} onRetry={() => void loadProject()} />
        <Link to="/app/projects" className="btn btn-secondary">
          Back to Projects
        </Link>
      </div>
    );
  }

  if (!project) return null;

  return (
    <div>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link to="/app/projects" className="text-link breadcrumb-link">
          <ArrowLeft size={15} />
          <span>Projects</span>
        </Link>
        <span aria-hidden="true">/</span>
        <span>{project.name}</span>
      </nav>

      <div className="page-header">
        <div>
          <h1 className="page-title">{project.name}</h1>
          <div className="badge-row">
            <ProjectStatusBadge status={project.status} />
            <span className="text-muted-sm">
              {project.completed_tasks}/{project.total_tasks} tasks completed
            </span>
          </div>
        </div>

        <div className="page-header-actions">
          {canCreateResources && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setAddTaskOpen(true)}
              disabled={saving}
            >
              <Plus size={16} aria-hidden="true" />
              <span>Add Task</span>
            </button>
          )}
          {canEditResources && (
            <>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setEditProjectOpen(true)}
                disabled={saving}
              >
                <Pencil size={15} aria-hidden="true" />
                <span>Edit Project</span>
              </button>
              {project.status !== "archived" && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => void handleArchive()}
                  disabled={saving}
                >
                  <Archive size={15} aria-hidden="true" />
                  <span>Archive</span>
                </button>
              )}
            </>
          )}
          {canDeleteResources && (
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => void handleDelete()}
              disabled={saving}
            >
              <Trash2 size={15} aria-hidden="true" />
              <span>Delete Project</span>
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
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div className="card">
            <h2 className="section-heading">Overview</h2>
            <p className="task-description-text" style={{ marginBottom: 16 }}>
              {project.description || "No project description provided."}
            </p>
            <ProgressBar
              percent={project.progress_percent}
              label={`Overall Progress (${project.completed_tasks}/${project.total_tasks} tasks)`}
            />
          </div>

          <div className="card">
            <div className="section-header-row">
              <h2 className="section-heading" style={{ margin: 0 }}>
                Project Tasks
              </h2>
              {canCreateResources && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setAddTaskOpen(true)}
                >
                  <Plus size={14} aria-hidden="true" /> Add Task
                </button>
              )}
            </div>

            {project.tasks.length === 0 ? (
              <EmptyState
                title="No linked tasks yet"
                description="Add a task directly to this project to start tracking progress."
                action={
                  canCreateResources ? (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => setAddTaskOpen(true)}
                    >
                      Add First Task
                    </button>
                  ) : undefined
                }
              />
            ) : (
              <div className="grouped-task-sections">
                {TASK_STATUS_OPTIONS.map((group) => {
                  const groupTasks = project.tasks.filter(
                    (t) => t.status === group.value
                  );
                  if (groupTasks.length === 0) return null;
                  return (
                    <div key={group.value} className="grouped-task-section">
                      <h3 className="grouped-task-heading">
                        {group.label} ({groupTasks.length})
                      </h3>
                      <div className="grouped-task-list">
                        {groupTasks.map((task) => (
                          <div key={task.id} className="grouped-task-row">
                            <div>
                              <Link
                                to={`/app/tasks/${task.id}`}
                                className={`task-title-link ${
                                  task.status === "completed"
                                    ? "task-completed"
                                    : ""
                                }`}
                              >
                                {task.title}
                              </Link>
                              <div className="text-muted-sm">
                                {task.assignee
                                  ? task.assignee.full_name
                                  : "Unassigned"}{" "}
                                · {formatDueDate(task.due_date)}
                              </div>
                            </div>
                            <div
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: 8,
                              }}
                            >
                              <TaskPriorityBadge priority={task.priority} />
                              {canEditResources ? (
                                <select
                                  className="form-input compact-select"
                                  aria-label={`Status for ${task.title}`}
                                  value={task.status}
                                  disabled={saving}
                                  onChange={(e) =>
                                    void handleTaskStatusChange(
                                      task.id,
                                      e.target.value as TaskStatus
                                    )
                                  }
                                >
                                  {TASK_STATUS_OPTIONS.map((opt) => (
                                    <option key={opt.value} value={opt.value}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <span className="role-badge">
                                  {TASK_STATUS_OPTIONS.find(
                                    (opt) => opt.value === task.status
                                  )?.label ?? task.status}
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="card">
          <h2 className="section-heading">Details & Members</h2>
          <dl className="detail-meta-list">
            <div>
              <dt>Start Date</dt>
              <dd>{formatDateOnly(project.start_date)}</dd>
            </div>
            <div>
              <dt>Due Date</dt>
              <dd>{formatDateOnly(project.due_date)}</dd>
            </div>
            <div>
              <dt>Created By</dt>
              <dd>{project.created_by.full_name}</dd>
            </div>
            <div>
              <dt>Members ({project.member_count})</dt>
              <dd>
                {project.members.length === 0 ? (
                  <span className="text-muted-sm">No members assigned.</span>
                ) : (
                  <ul className="member-pill-list">
                    {project.members.map((member) => (
                      <li key={member.user_id} className="member-pill">
                        <span className="avatar-initial" aria-hidden="true">
                          {member.full_name.trim().charAt(0).toUpperCase()}
                        </span>
                        {member.full_name}
                      </li>
                    ))}
                  </ul>
                )}
              </dd>
            </div>
          </dl>
        </div>
      </div>

      {canEditResources && (
        <ProjectFormModal
          isOpen={editProjectOpen}
        workspaceId={project.workspace_id}
        project={project}
        members={members}
        onClose={() => setEditProjectOpen(false)}
          onSaved={() => {
            setFeedback("Project updated.");
            void loadProject();
          }}
        />
      )}

      {canCreateResources && (
        <TaskFormModal
          isOpen={addTaskOpen}
        workspaceId={project.workspace_id}
        defaultProjectId={project.id}
        members={members}
        onClose={() => setAddTaskOpen(false)}
          onSaved={(created) => {
            setFeedback(`Added task "${created.title}" to project.`);
            void loadProject();
          }}
        />
      )}
    </div>
  );
}
