import {
  ArrowLeft,
  CheckCircle2,
  History as HistoryIcon,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Link, useParams } from "react-router-dom";
import { useAuth } from "../../app/AuthContext";
import { useWorkspace } from "../../app/WorkspaceContext";
import {
  allowedTaskStatusOptions,
  usePermissionErrorHandler,
  usePermissions,
} from "../../app/permissions";
import { ErrorAlert } from "../../components/ui/ErrorAlert";
import { LoadingState } from "../../components/ui/LoadingState";
import { ReadOnlyNotice } from "../../components/ui/PermissionNotice";
import {
  formatAuditDateTime,
  getInitials,
} from "../../features/audit/auditHelpers";
import { ApiError } from "../../services/apiClient";
import { auditApi } from "../../services/auditApi";
import { taskApi } from "../../services/taskApi";
import { workspaceApi } from "../../services/workspaceApi";
import type {
  AuditLog,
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
  const { user } = useAuth();
  const { activeWorkspace } = useWorkspace();
  const {
    role,
    userId,
    canEditTaskDetails,
    canChangeTaskStatus,
    canReassignTask,
  } = usePermissions();
  const permissionError = usePermissionErrorHandler();

  const [task, setTask] = useState<Task | null>(null);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [workspaceTasks, setWorkspaceTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [editOpen, setEditOpen] = useState(false);

  const [newChecklistTitle, setNewChecklistTitle] = useState("");
  const [dependsOnId, setDependsOnId] = useState("");

  const [comments, setComments] = useState<TaskComment[]>([]);
  const [commentsPage, setCommentsPage] = useState(1);
  const [commentsTotal, setCommentsTotal] = useState(0);
  const [commentsTotalPages, setCommentsTotalPages] = useState(1);
  const [commentBody, setCommentBody] = useState("");
  const [commentSubmitting, setCommentSubmitting] = useState(false);
  const [commentActionId, setCommentActionId] = useState<string | null>(null);
  const [commentError, setCommentError] = useState<string | null>(null);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingCommentBody, setEditingCommentBody] = useState("");
  const commentLockRef = useRef(false);
  const commentsEndRef = useRef<HTMLDivElement | null>(null);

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
        setCommentsTotal(0);
        setCommentsTotalPages(1);
        return;
      }
      try {
        const response = await taskApi.listComments(taskId, {
          page,
          page_size: COMMENTS_PAGE_SIZE,
        });
        if (!response) return;
        setComments(response.items);
        setCommentsTotal(response.total);
        setCommentsTotalPages(response.total_pages);
      } catch {
        // Keep the current list on refresh errors so the page does not blank.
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

  const scrollToLatestComment = () => {
    window.setTimeout(() => {
      commentsEndRef.current?.scrollIntoView?.({ block: "nearest" });
    }, 0);
  };

  const handleAddComment = async (e: FormEvent) => {
    e.preventDefault();
    if (!task || role === "viewer") return;
    const cleaned = commentBody.trim();
    if (!cleaned || commentLockRef.current) return;

    commentLockRef.current = true;
    const tempId = `pending-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 8)}`;
    const optimisticComment: TaskComment = {
      id: tempId,
      workspace_id: task.workspace_id,
      task_id: task.id,
      body: cleaned,
      author: {
        user_id: user?.id ?? userId ?? "",
        full_name: user?.full_name ?? "You",
        email: user?.email ?? "",
      },
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      edited_at: null,
    };

    const wasOnLastPage = commentsPage === commentsTotalPages;
    const appendInPlace =
      wasOnLastPage && comments.length < COMMENTS_PAGE_SIZE;
    const nextTotal = commentsTotal + 1;
    const nextTotalPages = Math.max(
      1,
      Math.ceil(nextTotal / COMMENTS_PAGE_SIZE)
    );

    setCommentSubmitting(true);
    setCommentError(null);
    setComments((prev) => [...prev, optimisticComment]);
    setCommentBody("");
    scrollToLatestComment();

    try {
      const saved = await taskApi.addComment(task.id, cleaned);
      setCommentsTotal(nextTotal);
      setCommentsTotalPages(nextTotalPages);
      setTask((prev) =>
        prev
          ? { ...prev, comment_count: (prev.comment_count ?? 0) + 1 }
          : prev
      );
      if (appendInPlace) {
        setComments((prev) =>
          prev.map((item) => (item.id === tempId ? saved : item))
        );
        scrollToLatestComment();
      } else {
        setComments((prev) => prev.filter((item) => item.id !== tempId));
        setCommentsPage(nextTotalPages);
      }
      if (task.workspace_id) {
        void loadHistory(task.workspace_id, historyPage);
      }
    } catch (err) {
      setComments((prev) => prev.filter((item) => item.id !== tempId));
      setCommentBody(cleaned);
      setCommentError(permissionError(err, "Could not add comment."));
    } finally {
      commentLockRef.current = false;
      setCommentSubmitting(false);
    }
  };

  const handleSaveCommentEdit = async (commentId: string) => {
    if (!task || commentLockRef.current) return;
    const cleaned = editingCommentBody.trim();
    if (!cleaned) return;

    commentLockRef.current = true;
    const previousComments = comments;
    setCommentActionId(commentId);
    setCommentError(null);
    setEditingCommentId(null);
    setEditingCommentBody("");
    setComments((prev) =>
      prev.map((item) =>
        item.id === commentId
          ? {
              ...item,
              body: cleaned,
              updated_at: new Date().toISOString(),
              edited_at: new Date().toISOString(),
            }
          : item
      )
    );

    try {
      const saved = await taskApi.updateComment(task.id, commentId, cleaned);
      setComments((prev) =>
        prev.map((item) => (item.id === commentId ? saved : item))
      );
      await loadComments(commentsPage);
      if (task.workspace_id) {
        void loadHistory(task.workspace_id, historyPage);
      }
    } catch (err) {
      setComments(previousComments);
      setEditingCommentId(commentId);
      setEditingCommentBody(cleaned);
      setCommentError(permissionError(err, "Could not update comment."));
    } finally {
      commentLockRef.current = false;
      setCommentActionId(null);
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    if (!task || commentLockRef.current) return;

    commentLockRef.current = true;
    const previousComments = comments;
    const wasLastItemOnPage = comments.length === 1 && commentsPage > 1;
    setCommentActionId(commentId);
    setCommentError(null);
    setComments((prev) => prev.filter((item) => item.id !== commentId));
    if (editingCommentId === commentId) {
      setEditingCommentId(null);
      setEditingCommentBody("");
    }

    try {
      await taskApi.deleteComment(task.id, commentId);
      setCommentsTotal((prev) => Math.max(0, prev - 1));
      setTask((prev) =>
        prev
          ? { ...prev, comment_count: Math.max(0, (prev.comment_count ?? 1) - 1) }
          : prev
      );
      if (wasLastItemOnPage) {
        setCommentsPage((prev) => Math.max(1, prev - 1));
      } else {
        await loadComments(commentsPage);
      }
      if (task.workspace_id) {
        void loadHistory(task.workspace_id, historyPage);
      }
    } catch (err) {
      setComments(previousComments);
      setCommentError(permissionError(err, "Could not delete comment."));
    } finally {
      commentLockRef.current = false;
      setCommentActionId(null);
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

      <div className="task-detail-layout">
        <div className="task-detail-column task-detail-column-left">
          <section className="card task-detail-card task-card-description">
            <div className="section-header-row">
              <h2 className="section-heading">Description</h2>
            </div>
            {task.description ? (
              <p className="task-description-text">{task.description}</p>
            ) : (
              <p className="text-muted-sm task-empty-text">
                No description provided.
              </p>
            )}
          </section>

          <section className="card task-detail-card task-card-checklist">
            <div className="section-header-row">
              <h2 className="section-heading">Checklist</h2>
              {checklist.length > 0 && (
                <span className="text-muted-sm">
                  {checklistDone}/{checklist.length} complete
                </span>
              )}
            </div>
            {checklist.length === 0 ? (
              <p className="text-muted-sm task-empty-text">
                No checklist items yet.
              </p>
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
          </section>

          <section className="card task-detail-card task-card-comments">
            <div className="section-header-row">
              <h2 className="section-heading">Comments</h2>
              {commentsTotal > 0 && (
                <span className="text-muted-sm">
                  {commentsTotal} comment{commentsTotal === 1 ? "" : "s"}
                </span>
              )}
            </div>
            {commentError && <ErrorAlert message={commentError} />}
            {comments.length === 0 ? (
              <p className="text-muted-sm task-empty-text">No comments yet.</p>
            ) : (
              <ul className="comment-list">
                {comments.map((comment) => {
                  const isOwn = comment.author.user_id === userId;
                  const isEditing = editingCommentId === comment.id;
                  const isPending = comment.id.startsWith("pending-");
                  const isBusy = commentActionId === comment.id;
                  return (
                    <li
                      key={comment.id}
                      className={`comment-item${
                        isPending ? " comment-item-pending" : ""
                      }`}
                      aria-busy={isBusy || isPending}
                    >
                      <div className="comment-layout">
                        <span className="comment-avatar" aria-hidden="true">
                          {getInitials(comment.author.full_name)}
                        </span>
                        <div className="comment-content">
                          <div className="comment-meta">
                            <strong>{comment.author.full_name}</strong>
                            <span className="text-muted-sm">
                              {formatAuditDateTime(comment.created_at)}
                              {comment.edited_at ? " (edited)" : ""}
                              {isPending ? " · Sending..." : ""}
                            </span>
                          </div>
                          {isEditing ? (
                            <div className="comment-edit">
                              <textarea
                                className="form-input"
                                rows={2}
                                aria-label="Edit comment"
                                value={editingCommentBody}
                                maxLength={2000}
                                disabled={isBusy}
                                onChange={(e) =>
                                  setEditingCommentBody(e.target.value)
                                }
                              />
                              <div className="row-actions">
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  disabled={
                                    isBusy || !editingCommentBody.trim()
                                  }
                                  aria-busy={isBusy}
                                  onClick={() =>
                                    void handleSaveCommentEdit(comment.id)
                                  }
                                >
                                  {isBusy ? "Saving..." : "Save"}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  disabled={isBusy}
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
                              {isOwn && canComment && !isPending && (
                                <div className="row-actions comment-actions">
                                  <button
                                    type="button"
                                    className="btn btn-ghost btn-sm"
                                    aria-label="Edit comment"
                                    disabled={commentActionId !== null}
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
                                    disabled={commentActionId !== null}
                                    onClick={() =>
                                      void handleDeleteComment(comment.id)
                                    }
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            <div ref={commentsEndRef} />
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
                    setCommentsPage((p) =>
                      Math.min(commentsTotalPages, p + 1)
                    )
                  }
                >
                  Next
                </button>
              </div>
            )}
            {canComment ? (
              <form
                className="comment-form"
                onSubmit={handleAddComment}
                aria-busy={commentSubmitting}
              >
                <textarea
                  className="form-input"
                  rows={2}
                  placeholder="Add a comment..."
                  aria-label="New comment"
                  maxLength={2000}
                  value={commentBody}
                  disabled={commentSubmitting}
                  onChange={(e) => setCommentBody(e.target.value)}
                />
                <div className="comment-form-footer">
                  <span className="text-muted-sm">
                    {commentBody.length}/2000
                  </span>
                  <button
                    type="submit"
                    className="btn btn-primary btn-sm"
                    disabled={commentSubmitting || !commentBody.trim()}
                  >
                    {commentSubmitting ? "Posting..." : "Add Comment"}
                  </button>
                </div>
              </form>
            ) : (
              <p className="text-muted-sm task-empty-text">
                Comments are read-only for your role.
              </p>
            )}
          </section>
        </div>

        <div className="task-detail-column task-detail-column-right">
          <section className="card task-detail-card task-card-details">
            <div className="section-header-row">
              <h2 className="section-heading">Task Details</h2>
            </div>
            <div className="task-detail-controls">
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
                    {task.assignee.full_name} is no longer a workspace member
                    and cannot receive task notifications.
                  </span>
                )}
              </div>
            </div>

            <dl className="detail-meta-list task-detail-meta">
              <div>
                <dt>Due Date</dt>
                <dd className={task.is_overdue ? "text-danger" : ""}>
                  {formatDueDate(task.due_date)}
                </dd>
              </div>
              <div>
                <dt>Created By</dt>
                <dd>{task.created_by.full_name}</dd>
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
                <dt>Created At</dt>
                <dd>{new Date(task.created_at).toLocaleString()}</dd>
              </div>
              <div>
                <dt>Last Updated</dt>
                <dd>{new Date(task.updated_at).toLocaleString()}</dd>
              </div>
            </dl>
          </section>

          <section className="card task-detail-card task-card-dependencies">
            <div className="section-header-row">
              <h2 className="section-heading">Dependencies</h2>
            </div>
            <div className="dependency-columns">
              <div>
                <h3 className="subheading">Blocked by</h3>
                {blockedBy.length === 0 ? (
                  <p className="text-muted-sm task-empty-text">
                    No blocking tasks.
                  </p>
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
                  <p className="text-muted-sm task-empty-text">
                    This task blocks no other tasks.
                  </p>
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
                  <option value="">
                    Select a task this task depends on...
                  </option>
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
          </section>

          <section className="card task-detail-card task-card-history">
            <div className="section-header-row">
              <h2 className="section-heading task-history-heading">
                <HistoryIcon size={16} aria-hidden="true" />
                <span>Task History</span>
              </h2>
            </div>
            {history.length === 0 ? (
              <p className="text-muted-sm task-empty-text">
                No history entries yet.
              </p>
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
                    setHistoryPage((p) =>
                      Math.min(historyTotalPages, p + 1)
                    )
                  }
                >
                  Next
                </button>
              </div>
            )}
          </section>
        </div>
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
