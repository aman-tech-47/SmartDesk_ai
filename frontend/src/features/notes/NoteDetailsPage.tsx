import { ArrowLeft, Pencil, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useWorkspace } from "../../app/WorkspaceContext";
import { usePermissionErrorHandler, usePermissions } from "../../app/permissions";
import { ErrorAlert } from "../../components/ui/ErrorAlert";
import { LoadingState } from "../../components/ui/LoadingState";
import { ApiError } from "../../services/apiClient";
import { noteApi } from "../../services/noteApi";
import type { Note } from "../../types/api";
import { NoteFormModal } from "./NoteFormModal";

export function NoteDetailsPage() {
  const { noteId } = useParams<{ noteId: string }>();
  const navigate = useNavigate();
  const { activeWorkspace } = useWorkspace();
  const { role, canEditNote, canDeleteNote } = usePermissions();
  const permissionError = usePermissionErrorHandler();

  const [note, setNote] = useState<Note | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const loadNote = useCallback(async () => {
    if (!noteId) return;
    setLoading(true);
    setError(null);
    setNotFound(false);
    try {
      setNote(await noteApi.get(noteId));
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setNotFound(true);
      } else {
        setError(err instanceof Error ? err.message : "Could not load note.");
      }
    } finally {
      setLoading(false);
    }
  }, [noteId]);

  useEffect(() => {
    void loadNote();
  }, [loadNote]);

  const handleDelete = async () => {
    if (!note || !canDeleteNote(note)) return;
    if (!window.confirm(`Delete note "${note.title}"? This cannot be undone.`)) {
      return;
    }
    setDeleting(true);
    try {
      await noteApi.remove(note.id);
      navigate("/app/notes", { replace: true });
    } catch (err) {
      setError(permissionError(err, "Could not delete note."));
      setDeleting(false);
    }
  };

  if (role === "viewer") {
    return (
      <div className="card" style={{ maxWidth: 540 }}>
        <h1 className="page-title">Notes are not available</h1>
        <p className="page-description" style={{ marginBottom: 16 }}>
          Viewers cannot view or manage notes in this workspace.
        </p>
        <Link to="/app/dashboard" className="btn btn-primary">
          Back to Dashboard
        </Link>
      </div>
    );
  }

  if (loading) return <LoadingState label="Loading note..." />;

  if (notFound) {
    return (
      <div className="card" style={{ maxWidth: 540 }}>
        <h1 className="page-title">Note not found</h1>
        <p className="page-description" style={{ marginBottom: 16 }}>
          This note may have been deleted or the URL is invalid.
        </p>
        <Link to="/app/notes" className="btn btn-primary">
          Back to Notes
        </Link>
      </div>
    );
  }

  if (error && !note) {
    return (
      <div>
        <ErrorAlert message={error} onRetry={() => void loadNote()} />
        <Link to="/app/notes" className="btn btn-secondary">
          Back to Notes
        </Link>
      </div>
    );
  }

  if (!note) return null;

  return (
    <div>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link to="/app/notes" className="text-link breadcrumb-link">
          <ArrowLeft size={15} />
          <span>Notes</span>
        </Link>
        <span aria-hidden="true">/</span>
        <span>{note.title}</span>
      </nav>

      <div className="page-header">
        <div>
          <h1 className="page-title">{note.title}</h1>
          <p className="page-description">
            By {note.created_by.full_name} · Updated{" "}
            {new Date(note.updated_at).toLocaleString()}
          </p>
        </div>

        {(canEditNote(note) || canDeleteNote(note)) && (
          <div className="page-header-actions">
            {canEditNote(note) && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setEditOpen(true)}
                disabled={deleting}
              >
                <Pencil size={15} aria-hidden="true" />
                <span>Edit Note</span>
              </button>
            )}
            {canDeleteNote(note) && (
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => void handleDelete()}
                disabled={deleting}
              >
                <Trash2 size={15} aria-hidden="true" />
                <span>Delete</span>
              </button>
            )}
          </div>
        )}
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
      {activeWorkspace && !canEditNote(note) && !canDeleteNote(note) && (
        <div className="text-muted-sm" style={{ marginBottom: 14 }}>
          Only the note creator can edit or delete this note.
        </div>
      )}

      <div className="task-detail-grid">
        <div className="card">
          <h2 className="section-heading">Content</h2>
          <p className="note-content-text">
            {note.content || "No content yet."}
          </p>
        </div>

        <div className="card">
          <h2 className="section-heading">Links</h2>
          <dl className="detail-meta-list">
            <div>
              <dt>Related Project</dt>
              <dd>
                {note.project ? (
                  <Link
                    to={`/app/projects/${note.project.id}`}
                    className="text-link"
                  >
                    {note.project.name}
                  </Link>
                ) : (
                  <span className="text-muted-sm">None</span>
                )}
              </dd>
            </div>
            <div>
              <dt>Related Event</dt>
              <dd>
                {note.event ? (
                  <Link
                    to={`/app/events/${note.event.id}`}
                    className="text-link"
                  >
                    {note.event.title}
                  </Link>
                ) : (
                  <span className="text-muted-sm">None</span>
                )}
              </dd>
            </div>
          </dl>
        </div>
      </div>

      {canEditNote(note) && (
        <NoteFormModal
          isOpen={editOpen}
          workspaceId={note.workspace_id}
          note={note}
          onClose={() => setEditOpen(false)}
          onSaved={(updated) => {
            setNote(updated);
            setFeedback("Note updated.");
          }}
        />
      )}
    </div>
  );
}
