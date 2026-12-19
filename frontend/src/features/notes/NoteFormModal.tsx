import { useEffect, useState, type FormEvent } from "react";
import { usePermissions } from "../../app/permissions";
import { ErrorAlert } from "../../components/ui/ErrorAlert";
import { Modal } from "../../components/ui/Modal";
import { ApiError } from "../../services/apiClient";
import { eventApi } from "../../services/eventApi";
import { noteApi } from "../../services/noteApi";
import { projectApi } from "../../services/projectApi";
import type { Note, Project, WorkspaceEvent } from "../../types/api";

interface NoteFormModalProps {
  isOpen: boolean;
  workspaceId: string;
  note?: Note | null;
  defaultProjectId?: string;
  defaultEventId?: string;
  projects?: Project[];
  events?: WorkspaceEvent[];
  onClose: () => void;
  onSaved: (note: Note, mode: "create" | "edit") => void;
}

export function NoteFormModal({
  isOpen,
  workspaceId,
  note = null,
  defaultProjectId = "",
  defaultEventId = "",
  projects: providedProjects,
  events: providedEvents,
  onClose,
  onSaved,
}: NoteFormModalProps) {
  const isEdit = Boolean(note);
  const { canCreateNotes, canEditNote } = usePermissions();
  const canSave = isEdit
    ? Boolean(note && canEditNote(note))
    : canCreateNotes;

  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [projectId, setProjectId] = useState("");
  const [eventId, setEventId] = useState("");

  const [projects, setProjects] = useState<Project[]>(providedProjects ?? []);
  const [events, setEvents] = useState<WorkspaceEvent[]>(providedEvents ?? []);
  const [titleError, setTitleError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const initialProjectId = note?.project?.id ?? defaultProjectId;
  const initialEventId = note?.event?.id ?? defaultEventId;

  useEffect(() => {
    if (!isOpen) return;
    setTitle(note?.title ?? "");
    setContent(note?.content ?? "");
    setProjectId(note?.project?.id ?? defaultProjectId);
    setEventId(note?.event?.id ?? defaultEventId);
    setTitleError(null);
    setSubmitError(null);
  }, [isOpen, note, defaultProjectId, defaultEventId]);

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

  const isDirty =
    title !== (note?.title ?? "") ||
    content !== (note?.content ?? "") ||
    projectId !== initialProjectId ||
    eventId !== initialEventId;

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
      setSubmitError("You do not have permission to save notes in this workspace.");
      return;
    }

    const cleanedTitle = title.trim();
    if (!cleanedTitle) {
      setTitleError("Note title is required.");
      return;
    }

    setSubmitting(true);
    try {
      const selectedProject = projectId || null;
      const selectedEvent = eventId || null;
      if (note) {
        const updated = await noteApi.update(note.id, {
          title: cleanedTitle,
          content,
          project_id: selectedProject,
          event_id: selectedEvent,
        });
        onSaved(updated, "edit");
      } else {
        const created = await noteApi.create({
          workspace_id: workspaceId,
          title: cleanedTitle,
          content,
          project_id: selectedProject,
          event_id: selectedEvent,
        });
        onSaved(created, "create");
      }
      onClose();
    } catch (err) {
      setSubmitError(
        err instanceof ApiError ? err.message : "Could not save note."
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen || !canSave) return null;

  return (
    <Modal
      title={isEdit ? "Edit Note" : "Create Note"}
      isOpen={isOpen}
      isDirty={isDirty}
      onClose={onClose}
    >
      {submitError && <ErrorAlert message={submitError} />}
      <form onSubmit={handleSubmit} noValidate>
        <div className="form-group">
          <label htmlFor="note-title-input" className="form-label">
            Title <span className="text-danger">*</span>
          </label>
          <input
            id="note-title-input"
            type="text"
            className="form-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g., Kickoff meeting summary"
            maxLength={200}
            required
          />
          {titleError && <span className="field-error">{titleError}</span>}
        </div>

        <div className="form-group">
          <label htmlFor="note-content-input" className="form-label">
            Content
          </label>
          <textarea
            id="note-content-input"
            className="form-input"
            rows={6}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="Write meeting notes, decisions, or checklists..."
          />
        </div>

        <div className="form-two-col">
          <div className="form-group">
            <label htmlFor="note-project-select" className="form-label">
              Related Project
            </label>
            <select
              id="note-project-select"
              className="form-input"
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
            >
              <option value="">None</option>
              {projects
                .filter((p) => !p.is_archived || p.id === projectId)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          </div>

          <div className="form-group">
            <label htmlFor="note-event-select" className="form-label">
              Related Event
            </label>
            <select
              id="note-event-select"
              className="form-input"
              value={eventId}
              onChange={(e) => setEventId(e.target.value)}
            >
              <option value="">None</option>
              {events
                .filter((ev) => !ev.is_archived || ev.id === eventId)
                .map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.title}
                  </option>
                ))}
            </select>
          </div>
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
            {submitting ? "Saving..." : "Save Note"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
