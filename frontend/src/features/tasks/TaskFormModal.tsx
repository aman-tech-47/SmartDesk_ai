import { useEffect, useState, type FormEvent } from "react";
import { ErrorAlert } from "../../components/ui/ErrorAlert";
import { Modal } from "../../components/ui/Modal";
import { ApiError } from "../../services/apiClient";
import { taskApi } from "../../services/taskApi";
import { workspaceApi } from "../../services/workspaceApi";
import type {
  Task,
  TaskPriority,
  TaskStatus,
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
  members?: WorkspaceMember[];
  onClose: () => void;
  onSaved: (task: Task, mode: "create" | "edit") => void;
}

export function TaskFormModal({
  isOpen,
  workspaceId,
  task = null,
  members: providedMembers,
  onClose,
  onSaved,
}: TaskFormModalProps) {
  const isEdit = Boolean(task);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState<TaskStatus>("todo");
  const [priority, setPriority] = useState<TaskPriority>("medium");
  const [dueDate, setDueDate] = useState("");
  const [assigneeId, setAssigneeId] = useState("");

  const [members, setMembers] = useState<WorkspaceMember[]>(providedMembers ?? []);
  const [titleError, setTitleError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setTitle(task?.title ?? "");
    setDescription(task?.description ?? "");
    setStatus(task?.status ?? "todo");
    setPriority(task?.priority ?? "medium");
    setDueDate(toDateTimeLocalValue(task?.due_date ?? null));
    setAssigneeId(task?.assignee?.user_id ?? "");
    setTitleError(null);
    setSubmitError(null);
  }, [isOpen, task]);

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

  const initialTitle = task?.title ?? "";
  const initialDescription = task?.description ?? "";
  const initialStatus: TaskStatus = task?.status ?? "todo";
  const initialPriority: TaskPriority = task?.priority ?? "medium";
  const initialDueDate = toDateTimeLocalValue(task?.due_date ?? null);
  const initialAssigneeId = task?.assignee?.user_id ?? "";

  const isDirty =
    title !== initialTitle ||
    description !== initialDescription ||
    status !== initialStatus ||
    priority !== initialPriority ||
    dueDate !== initialDueDate ||
    assigneeId !== initialAssigneeId;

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

      if (task) {
        const updated = await taskApi.update(task.id, {
          title: cleanedTitle,
          description: cleanedDescription,
          status,
          priority,
          due_date: normalizedDueDate,
          assignee_id: selectedAssignee,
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
            Title <span style={{ color: "var(--danger)" }}>*</span>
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
              {TASK_STATUS_OPTIONS.map((opt) => (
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
              {members.map((member) => (
                <option key={member.user_id} value={member.user_id}>
                  {member.full_name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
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
