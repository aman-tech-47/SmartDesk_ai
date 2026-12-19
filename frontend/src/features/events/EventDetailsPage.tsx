import {
  Archive,
  ArrowLeft,
  Calendar,
  FileText,
  Pencil,
  Plus,
  RotateCcw,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useWorkspace } from "../../app/WorkspaceContext";
import { usePermissionErrorHandler, usePermissions } from "../../app/permissions";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorAlert } from "../../components/ui/ErrorAlert";
import { LoadingState } from "../../components/ui/LoadingState";
import { ReadOnlyNotice } from "../../components/ui/PermissionNotice";
import { ProgressBar } from "../../components/ui/ProgressBar";
import { ApiError } from "../../services/apiClient";
import { eventApi } from "../../services/eventApi";
import { taskApi } from "../../services/taskApi";
import { workspaceApi } from "../../services/workspaceApi";
import type {
  Task,
  TaskStatus,
  WorkspaceEventDetail,
  WorkspaceMember,
} from "../../types/api";
import { NoteFormModal } from "../notes/NoteFormModal";
import {
  formatDueDate,
  TaskPriorityBadge,
  TaskStatusBadge,
} from "../tasks/TaskBadges";
import { TaskFormModal } from "../tasks/TaskFormModal";
import { EventFormModal } from "./EventFormModal";
import { formatEventDateTime, isHttpUrl } from "./EventHelpers";

export function EventDetailsPage() {
  const { eventId } = useParams<{ eventId: string }>();
  const { activeWorkspace } = useWorkspace();
  const {
    role,
    canCreateTasks,
    canCreateNotes,
    canEditEventDetails,
    canManageEventParticipants,
    canArchiveEvents,
    canChangeTaskStatus,
  } = usePermissions();
  const permissionError = usePermissionErrorHandler();

  const [event, setEvent] = useState<WorkspaceEventDetail | null>(null);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [editEventOpen, setEditEventOpen] = useState(false);
  const [manageEventOpen, setManageEventOpen] = useState(false);
  const [addTaskOpen, setAddTaskOpen] = useState(false);
  const [addNoteOpen, setAddNoteOpen] = useState(false);

  const loadEvent = useCallback(async () => {
    if (!eventId) return;
    setLoading(true);
    setError(null);
    setNotFound(false);
    try {
      setEvent(await eventApi.get(eventId));
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setNotFound(true);
      } else {
        setError(err instanceof Error ? err.message : "Could not load event.");
      }
    } finally {
      setLoading(false);
    }
  }, [eventId]);

  useEffect(() => {
    void loadEvent();
  }, [loadEvent]);

  useEffect(() => {
    const wsId = event?.workspace_id || activeWorkspace?.id;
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
  }, [event?.workspace_id, activeWorkspace?.id]);

  const handleTogglePrepTask = async (task: Task) => {
    if (!canChangeTaskStatus(task)) return;
    if (task.status !== "completed" && task.status !== "in_progress") return;
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const nextStatus: TaskStatus =
        task.status === "completed" ? "todo" : "completed";
      await taskApi.update(task.id, { status: nextStatus });
      setFeedback(
        nextStatus === "completed"
          ? `Completed "${task.title}".`
          : `Reopened "${task.title}".`
      );
      await loadEvent();
    } catch (err) {
      setError(permissionError(err, "Could not update task."));
    } finally {
      setSaving(false);
    }
  };

  const handleArchive = async () => {
    if (!event || !canArchiveEvents) return;
    if (
      !window.confirm(
        `Archive event "${event.title}"? Its preparation tasks will be archived and only the owner can see or restore them.`
      )
    ) {
      return;
    }
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      await eventApi.archive(event.id);
      setFeedback("Event archived.");
      await loadEvent();
    } catch (err) {
      setError(permissionError(err, "Could not archive event."));
    } finally {
      setSaving(false);
    }
  };

  const handleRestore = async () => {
    if (!event || !canArchiveEvents) return;
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      await eventApi.restore(event.id);
      setFeedback("Event restored.");
      await loadEvent();
    } catch (err) {
      setError(permissionError(err, "Could not restore event."));
    } finally {
      setSaving(false);
    }
  };



  if (loading) return <LoadingState label="Loading event..." />;

  if (notFound) {
    return (
      <div className="card" style={{ maxWidth: 540 }}>
        <h1 className="page-title">Event not found</h1>
        <p className="page-description" style={{ marginBottom: 16 }}>
          This event may have been deleted or the URL is invalid.
        </p>
        <Link to="/app/events" className="btn btn-primary">
          Back to Events
        </Link>
      </div>
    );
  }

  if (error && !event) {
    return (
      <div>
        <ErrorAlert message={error} onRetry={() => void loadEvent()} />
        <Link to="/app/events" className="btn btn-secondary">
          Back to Events
        </Link>
      </div>
    );
  }

  if (!event) return null;

  return (
    <div>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link to="/app/events" className="text-link breadcrumb-link">
          <ArrowLeft size={15} />
          <span>Events</span>
        </Link>
        <span aria-hidden="true">/</span>
        <span>{event.title}</span>
      </nav>

      <div className="page-header">
        <div>
          <h1 className="page-title">{event.title}</h1>
          <div className="badge-row">
            {event.is_archived ? (
              <span className="badge badge-status-todo">Archived</span>
            ) : (
              <span
                className={`badge ${
                  event.is_past
                    ? "badge-status-todo"
                    : "badge-status-in_progress"
                }`}
              >
                {event.is_past ? "Past" : "Upcoming"}
              </span>
            )}
            <span className="text-muted-sm">
              {event.completed_tasks}/{event.total_tasks} preparation tasks ready
            </span>
          </div>
        </div>

        <div className="page-header-actions">
          {canCreateTasks && !event.is_archived && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setAddTaskOpen(true)}
              disabled={saving}
            >
              <Plus size={16} aria-hidden="true" />
              <span>Add Preparation Task</span>
            </button>
          )}
          {canCreateNotes && !event.is_archived && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setAddNoteOpen(true)}
              disabled={saving}
            >
              <FileText size={15} aria-hidden="true" />
              <span>Add Note</span>
            </button>
          )}
          <Link
            to={`/app/calendar?date=${event.starts_at.slice(0, 10)}`}
            className="btn btn-secondary"
          >
            <Calendar size={15} aria-hidden="true" />
            <span>Open Calendar</span>
          </Link>
          {canEditEventDetails && !event.is_archived && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setEditEventOpen(true)}
              disabled={saving}
            >
              <Pencil size={15} aria-hidden="true" />
              <span>Edit Event</span>
            </button>
          )}
          {canManageEventParticipants &&
            !canEditEventDetails &&
            !event.is_archived && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setManageEventOpen(true)}
                disabled={saving}
              >
                <Users size={15} aria-hidden="true" />
                <span>Manage Participants</span>
              </button>
            )}
          {canArchiveEvents && !event.is_archived && (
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
          {canArchiveEvents && event.is_archived && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void handleRestore()}
              disabled={saving}
            >
              <RotateCcw size={15} aria-hidden="true" />
              <span>Restore</span>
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
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div className="card">
            <h2 className="section-heading">Overview</h2>
            <p className="task-description-text" style={{ marginBottom: 16 }}>
              {event.description || "No description provided."}
            </p>
            <ProgressBar
              percent={event.readiness_percent}
              label={`Event Readiness (${event.completed_tasks}/${event.total_tasks} tasks)`}
            />
          </div>

          <div className="card">
            <div className="section-header-row">
              <h2 className="section-heading" style={{ margin: 0 }}>
                Preparation Checklist
              </h2>
              {canCreateTasks && !event.is_archived && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setAddTaskOpen(true)}
                >
                  <Plus size={14} aria-hidden="true" /> Add Task
                </button>
              )}
            </div>

            {event.tasks.length === 0 ? (
              <EmptyState
                title="No preparation tasks yet"
                description="Add preparation tasks with owners and deadlines to track event readiness."
                action={
                  canCreateTasks && !event.is_archived ? (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => setAddTaskOpen(true)}
                    >
                      Add Preparation Task
                    </button>
                  ) : undefined
                }
              />
            ) : (
              <div className="grouped-task-list">
                {event.tasks.map((task) => {
                  const isCompleted = task.status === "completed";
                  return (
                    <div key={task.id} className="grouped-task-row">
                      <div
                        style={{
                          display: "flex",
                          alignItems: "flex-start",
                          gap: 10,
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={isCompleted}
                          disabled={
                            saving ||
                            event.is_archived ||
                            !canChangeTaskStatus(task) ||
                            (task.status !== "completed" &&
                              task.status !== "in_progress")
                          }
                          onChange={() => void handleTogglePrepTask(task)}
                          aria-label={`Mark ${task.title} as ${
                            isCompleted ? "incomplete" : "complete"
                          }`}
                          style={{ marginTop: 4 }}
                        />
                        <div>
                          <Link
                            to={`/app/tasks/${task.id}`}
                            className={`task-title-link ${
                              isCompleted ? "task-completed" : ""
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
                      </div>
                      <div style={{ display: "flex", gap: 6 }}>
                        <TaskStatusBadge status={task.status} />
                        <TaskPriorityBadge priority={task.priority} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="card">
          <h2 className="section-heading">Schedule &amp; Details</h2>
          <dl className="detail-meta-list">
            <div>
              <dt>Starts</dt>
              <dd>{formatEventDateTime(event.starts_at, event.timezone)}</dd>
            </div>
            <div>
              <dt>Ends</dt>
              <dd>{formatEventDateTime(event.ends_at, event.timezone)}</dd>
            </div>
            <div>
              <dt>Timezone</dt>
              <dd>{event.timezone}</dd>
            </div>
            <div>
              <dt>Location / Meeting Link</dt>
              <dd>
                {!event.location_or_url ? (
                  <span className="text-muted-sm">Not specified</span>
                ) : isHttpUrl(event.location_or_url) ? (
                  <a
                    href={event.location_or_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-link"
                  >
                    {event.location_or_url}
                  </a>
                ) : (
                  event.location_or_url
                )}
              </dd>
            </div>
            <div>
              <dt>Organizer</dt>
              <dd>{event.created_by.full_name}</dd>
            </div>
            <div>
              <dt>Participants ({event.participant_count})</dt>
              <dd>
                {event.participants.length === 0 ? (
                  <span className="text-muted-sm">No participants selected.</span>
                ) : (
                  <ul className="member-pill-list">
                    {event.participants.map((p) => (
                      <li key={p.user_id} className="member-pill">
                        {p.full_name}
                      </li>
                    ))}
                  </ul>
                )}
              </dd>
            </div>
          </dl>
        </div>
      </div>

      {canEditEventDetails && !event.is_archived && (
        <EventFormModal
          isOpen={editEventOpen}
          workspaceId={event.workspace_id}
          event={event}
          members={members}
          mode="full"
          onClose={() => setEditEventOpen(false)}
          onSaved={() => {
            setFeedback("Event updated.");
            void loadEvent();
          }}
        />
      )}

      {canManageEventParticipants &&
        !canEditEventDetails &&
        !event.is_archived && (
          <EventFormModal
            isOpen={manageEventOpen}
            workspaceId={event.workspace_id}
            event={event}
            members={members}
            mode="manage"
            onClose={() => setManageEventOpen(false)}
            onSaved={() => {
              setFeedback("Participants updated.");
              void loadEvent();
            }}
          />
        )}

      {canCreateTasks && !event.is_archived && (
        <TaskFormModal
          isOpen={addTaskOpen}
          workspaceId={event.workspace_id}
          defaultEventId={event.id}
          members={members}
          onClose={() => setAddTaskOpen(false)}
          onSaved={(created) => {
            setFeedback(`Added preparation task "${created.title}".`);
            void loadEvent();
          }}
        />
      )}

      {canCreateNotes && !event.is_archived && (
        <NoteFormModal
          isOpen={addNoteOpen}
          workspaceId={event.workspace_id}
          defaultEventId={event.id}
          onClose={() => setAddNoteOpen(false)}
          onSaved={(created) => {
            setFeedback(`Added note "${created.title}" for this event.`);
          }}
        />
      )}
    </div>
  );
}
