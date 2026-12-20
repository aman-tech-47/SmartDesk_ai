import { useEffect, useState, type FormEvent } from "react";
import {
  allowedTaskStatusOptions,
  usePermissions,
} from "../../app/permissions";
import { ErrorAlert } from "../../components/ui/ErrorAlert";
import { Modal } from "../../components/ui/Modal";
import { ApiError } from "../../services/apiClient";
import { eventApi } from "../../services/eventApi";
import { labelApi } from "../../services/labelApi";
import { projectApi } from "../../services/projectApi";
import { taskApi } from "../../services/taskApi";
import { workspaceApi } from "../../services/workspaceApi";
import type {
  Label,
  Project,
  Task,
  TaskPriority,
  TaskStatus,
  WorkspaceEvent,
  WorkspaceMember,
} from "../../types/api";
import {
  fromDateTimeLocalValue,
  TASK_PRIORITY_OPTIONS,
  TASK_STATUS_OPTIONS,
  toDateTimeLocalValue,
} from "./TaskBadges";

interface TaskFormModalProps {
  isOpen: boolean;
  workspaceId: string;
  task?: Task | null;
  defaultProjectId?: string;
  defaultEventId?: string;
  defaultDueDate?: string;
  members?: WorkspaceMember[];
  projects?: Project[];
  events?: WorkspaceEvent[];
  onClose: () => void;
  onSaved: (task: Task, mode: "create" | "edit") => void;
}

export function TaskFormModal({
  isOpen,
  workspaceId,
  task = null,
  defaultProjectId = "",
  defaultEventId = "",
  defaultDueDate = "",
  members: providedMembers,
  projects: providedProjects,
  events: providedEvents,
  onClose,
  onSaved,
}: TaskFormModalProps) {
  const isEdit = Boolean(task);
  const { canCreateTasks, canEditTaskDetails } = usePermissions();
  const canSave = isEdit
    ? Boolean(task && canEditTaskDetails(task))
    : canCreateTasks;

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState<TaskStatus>("todo");
  const [priority, setPriority] = useState<TaskPriority>("medium");
  const [dueDate, setDueDate] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [eventId, setEventId] = useState("");
  const [labelIds, setLabelIds] = useState<string[]>([]);

  const [labels, setLabels] = useState<Label[]>([]);
  const [members, setMembers] = useState<WorkspaceMember[]>(providedMembers ?? []);
  const [projects, setProjects] = useState<Project[]>(providedProjects ?? []);
  const [events, setEvents] = useState<WorkspaceEvent[]>(providedEvents ?? []);
  const [titleError, setTitleError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const initialProjectId = task?.project?.id ?? defaultProjectId;
  const initialEventId = task?.event?.id ?? defaultEventId;

  useEffect(() => {
    if (!isOpen) return;
    setTitle(task?.title ?? "");
    setDescription(task?.description ?? "");
    setStatus(task?.status ?? "todo");
    setPriority(task?.priority ?? "medium");
    setDueDate(
      task
        ? toDateTimeLocalValue(task.due_date)
        : defaultDueDate
        ? `${defaultDueDate}T09:00`
        : ""
    );
    setAssigneeId(task?.assignee?.user_id ?? "");
    setProjectId(task?.project?.id ?? defaultProjectId);
    setEventId(task?.event?.id ?? defaultEventId);
    setLabelIds((task?.labels ?? []).map((label) => label.id));
    setTitleError(null);
    setSubmitError(null);
  }, [isOpen, task, defaultProjectId, defaultEventId, defaultDueDate]);

  useEffect(() => {
    if (!isOpen || !workspaceId) return;
    let cancelled = false;
    const request = Promise.resolve(
      typeof labelApi.list === "function"
        ? labelApi.list(workspaceId)
        : { items: [] as Label[], total: 0 }
    );
    request
      .then((res) => {
        if (!cancelled) setLabels(res?.items ?? []);
      })
      .catch(() => {
        if (!cancelled) setLabels([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, workspaceId]);

  useEffect(() => {
    if (providedMembers) {
      setMembers(providedMembers);
      return;
    }
    if (!isOpen || !workspaceId) return;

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
  }, [isOpen, workspaceId, providedMembers]);

  useEffect(() => {
    if (providedProjects) {
      setProjects(providedProjects);
      return;
    }
    if (!isOpen || !workspaceId) return;

    let cancelled = false;
    projectApi
      .list({ workspace_id: workspaceId, page_size: 100 })
      .then((res) => {
        if (!cancelled) setProjects(res.items);
      })
      .catch(() => {
        if (!cancelled) setProjects([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, workspaceId, providedProjects]);

  useEffect(() => {
    if (providedEvents) {
      setEvents(providedEvents);
      return;
    }
    if (!isOpen || !workspaceId) return;

    let cancelled = false;
    eventApi
      .list({ workspace_id: workspaceId, page_size: 100 })
      .then((res) => {
        if (!cancelled) setEvents(res.items);
      })
      .catch(() => {
        if (!cancelled) setEvents([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, workspaceId, providedEvents]);

  const initialTitle = task?.title ?? "";
  const initialDescription = task?.description ?? "";
  const initialStatus: TaskStatus = task?.status ?? "todo";
  const initialPriority: TaskPriority = task?.priority ?? "medium";
  const initialDueDate = task
    ? toDateTimeLocalValue(task.due_date)
    : defaultDueDate
    ? `${defaultDueDate}T09:00`
    : "";
  const initialAssigneeId = task?.assignee?.user_id ?? "";
  const initialLabelIds = (task?.labels ?? []).map((label) => label.id).sort();
  const sortedLabelIds = [...labelIds].sort();

  const isDirty =
    title !== initialTitle ||
    description !== initialDescription ||
    status !== initialStatus ||
    priority !== initialPriority ||
    dueDate !== initialDueDate ||
    assigneeId !== initialAssigneeId ||
    projectId !== initialProjectId ||
    eventId !== initialEventId ||
    sortedLabelIds.join(",") !== initialLabelIds.join(",");

  const handleCancel = () => {
    if (isDirty && !window.confirm("Discard unsaved changes?")) {
      return;
    }
    onClose();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setTitleError(null);
    setSubmitError(null);
    if (!canSave) {
      setSubmitError("You do not have permission to save tasks in this workspace.");
      return;
    }

    const cleanedTitle = title.trim();
    if (!cleanedTitle) {
      setTitleError("Task title is required.");
      return;
    }

    setSubmitting(true);
    try {
      const normalizedDueDate = fromDateTimeLocalValue(dueDate);
      const cleanedDescription = description.trim() || null;
      const selectedAssignee = assigneeId || null;
      const selectedProject = projectId || null;
      const selectedEvent = eventId || null;

      if (task) {
        const updated = await taskApi.update(task.id, {
          title: cleanedTitle,
          description: cleanedDescription,
          status,
          priority,
          due_date: normalizedDueDate,
          assignee_id: selectedAssignee,
          project_id: selectedProject,
          event_id: selectedEvent,
          label_ids: labelIds,
        });
        onSaved(updated, "edit");
      } else {
        const created = await taskApi.create({
          workspace_id: workspaceId,
          title: cleanedTitle,
          description: cleanedDescription,
          status,
          priority,
          due_date: normalizedDueDate,
          assignee_id: selectedAssignee,
          project_id: selectedProject,
          event_id: selectedEvent,
          label_ids: labelIds,
        });
        onSaved(created, "create");
      }
      onClose();
    } catch (err) {
      setSubmitError(
        err instanceof ApiError ? err.message : "Could not save task."
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen || !canSave) return null;

  return (
    <Modal
      title={isEdit ? "Edit Task" : "Create Task"}
      isOpen={isOpen}
      isDirty={isDirty}
      onClose={onClose}
    >
      {submitError && <ErrorAlert message={submitError} />}
      <form onSubmit={handleSubmit} noValidate>
        <div className="form-group">
          <label htmlFor="task-title-input" className="form-label">
            Title <span className="text-danger">*</span>
          </label>
          <input
            id="task-title-input"
            type="text"
            className="form-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g., Prepare sprint review notes"
            maxLength={200}
            required
          />
          {titleError && <span className="field-error">{titleError}</span>}
        </div>

        <div className="form-group">
          <label htmlFor="task-description-input" className="form-label">
            Description
          </label>
          <textarea
            id="task-description-input"
            className="form-input"
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Add context, acceptance criteria, or notes..."
          />
        </div>

        <div className="form-two-col">
          <div className="form-group">
            <label htmlFor="task-status-select" className="form-label">
              Status
            </label>
            <select
              id="task-status-select"
              className="form-input"
              value={status}
              onChange={(e) => setStatus(e.target.value as TaskStatus)}
            >
              {(task
                ? TASK_STATUS_OPTIONS.filter((opt) =>
                    allowedTaskStatusOptions(task.status).includes(opt.value)
                  )
                : TASK_STATUS_OPTIONS.filter(
                    (opt) => opt.value === "todo" || opt.value === "in_progress"
                  )
              ).map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="form-group">
            <label htmlFor="task-priority-select" className="form-label">
              Priority
            </label>
            <select
              id="task-priority-select"
              className="form-input"
              value={priority}
              onChange={(e) => setPriority(e.target.value as TaskPriority)}
            >
              {TASK_PRIORITY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="form-two-col">
          <div className="form-group">
            <label htmlFor="task-due-input" className="form-label">
              Due Date
            </label>
            <input
              id="task-due-input"
              type="datetime-local"
              className="form-input"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
            />
          </div>

          <div className="form-group">
            <label htmlFor="task-assignee-select" className="form-label">
              Assignee
            </label>
            <select
              id="task-assignee-select"
              className="form-input"
              value={assigneeId}
              onChange={(e) => setAssigneeId(e.target.value)}
            >
              <option value="">Unassigned</option>
              {members
                .filter((member) => member.role !== "viewer")
                .map((member) => (
                  <option key={member.user_id} value={member.user_id}>
                    {member.full_name}
                  </option>
                ))}
            </select>
          </div>
        </div>

        <div className="form-two-col">
          <div className="form-group">
            <label htmlFor="task-project-select" className="form-label">
              Project
            </label>
            <select
              id="task-project-select"
              className="form-input"
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
            >
              <option value="">No project</option>
              {projects
                .filter((proj) => !proj.is_archived)
                .map((proj) => (
                  <option key={proj.id} value={proj.id}>
                    {proj.name}
                  </option>
                ))}
            </select>
          </div>

          <div className="form-group">
            <label htmlFor="task-event-select" className="form-label">
              Event
            </label>
            <select
              id="task-event-select"
              className="form-input"
              value={eventId}
              onChange={(e) => setEventId(e.target.value)}
            >
              <option value="">No event</option>
              {events
                .filter((ev) => !ev.is_archived)
                .map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.title}
                  </option>
                ))}
            </select>
          </div>
        </div>

        <div className="form-group">
          <label className="form-label">Labels</label>
          {labels.length === 0 ? (
            <p className="text-muted-sm" style={{ margin: 0 }}>
              No workspace labels yet.
            </p>
          ) : (
            <div className="label-checkbox-grid">
              {labels.map((label) => {
                const checked = labelIds.includes(label.id);
                return (
                  <label key={label.id} className="label-checkbox-item">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setLabelIds((prev) =>
                          checked
                            ? prev.filter((id) => id !== label.id)
                            : [...prev, label.id]
                        )
                      }
                    />
                    <span>{label.name}</span>
                  </label>
                );
              })}
            </div>
          )}
        </div>

        <div className="modal-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={handleCancel}
            disabled={submitting}
          >
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting
              ? isEdit
                ? "Updating..."
                : "Saving..."
              : isEdit
              ? "Update Task"
              : "Save Task"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
