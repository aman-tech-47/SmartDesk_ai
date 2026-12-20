import { FileText, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useWorkspace } from "../../app/WorkspaceContext";
import { usePermissionErrorHandler, usePermissions } from "../../app/permissions";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorAlert } from "../../components/ui/ErrorAlert";
import { LoadingState } from "../../components/ui/LoadingState";
import { eventApi } from "../../services/eventApi";
import { noteApi } from "../../services/noteApi";
import { projectApi } from "../../services/projectApi";
import type {
  Note,
  NoteListResponse,
  Project,
  WorkspaceEvent,
} from "../../types/api";
import { NoteFormModal } from "./NoteFormModal";

const PAGE_SIZE = 9;

export function NotesPage() {
  const { activeWorkspace } = useWorkspace();
  const {
    role,
    canCreateNotes,
    canEditNote,
    canDeleteNote,
  } = usePermissions();
  const permissionError = usePermissionErrorHandler();
  const [searchParams, setSearchParams] = useSearchParams();

  const [search, setSearch] = useState("");
  const [projectFilter, setProjectFilter] = useState("");
  const [eventFilter, setEventFilter] = useState("");
  const [page, setPage] = useState(1);

  const [data, setData] = useState<NoteListResponse | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [events, setEvents] = useState<WorkspaceEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingNote, setEditingNote] = useState<Note | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (searchParams.get("new") === "1") {
      if (canCreateNotes) {
        setEditingNote(null);
        setModalOpen(true);
      }
      const next = new URLSearchParams(searchParams);
      next.delete("new");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams, canCreateNotes]);

  const loadLinks = useCallback(async () => {
    if (!activeWorkspace) return;
    const [projRes, evRes] = await Promise.allSettled([
      projectApi.list({ workspace_id: activeWorkspace.id, page_size: 100 }),
      eventApi.list({ workspace_id: activeWorkspace.id, page_size: 100 }),
    ]);
    setProjects(projRes.status === "fulfilled" ? projRes.value.items : []);
    setEvents(evRes.status === "fulfilled" ? evRes.value.items : []);
  }, [activeWorkspace]);

  const loadNotes = useCallback(async () => {
    if (!activeWorkspace) return;
    setLoading(true);
    setError(null);
    try {
      const response = await noteApi.list({
        workspace_id: activeWorkspace.id,
        search,
        project_id: projectFilter || undefined,
        event_id: eventFilter || undefined,
        page,
        page_size: PAGE_SIZE,
      });
      setData(response);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load notes.");
    } finally {
      setLoading(false);
    }
  }, [activeWorkspace, search, projectFilter, eventFilter, page]);

  useEffect(() => {
    setPage(1);
  }, [activeWorkspace?.id]);

  useEffect(() => {
    void loadLinks();
  }, [loadLinks]);

  useEffect(() => {
    void loadNotes();
  }, [loadNotes]);

  const handleDelete = async (note: Note) => {
    if (!canDeleteNote(note)) return;
    if (!window.confirm(`Delete note "${note.title}"? This cannot be undone.`)) {
      return;
    }
    setBusyId(note.id);
    setError(null);
    setFeedback(null);
    try {
      await noteApi.remove(note.id);
      setFeedback(`Deleted note "${note.title}".`);
      await loadNotes();
    } catch (err) {
      setError(permissionError(err, "Could not delete note."));
    } finally {
      setBusyId(null);
    }
  };

  const hasFilters = Boolean(search.trim() || projectFilter || eventFilter);
  const notes = data?.items ?? [];

  if (role === "viewer") {
    return (
      <div>
        <div className="page-header">
          <div>
            <h1 className="page-title">Notes</h1>
            <p className="page-description">
              Capture workspace, project, and event notes.
            </p>
          </div>
        </div>
        <div className="card" style={{ maxWidth: 540 }}>
          <h2 className="section-heading">Notes are not available</h2>
          <p className="page-description">
            Viewers cannot view or manage notes in this workspace.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Notes</h1>
          <p className="page-description">
            Capture workspace, project, and event notes in{" "}
            <strong>{activeWorkspace?.name}</strong>.
          </p>
        </div>
        <div className="page-header-actions">
          {data && (
            <span className="text-muted-sm">
              {data.total} note{data.total === 1 ? "" : "s"}
            </span>
          )}
          {canCreateNotes && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setEditingNote(null);
                setModalOpen(true);
              }}
            >
              <Plus size={16} aria-hidden="true" />
              <span>New Note</span>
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

      {error && (
        <ErrorAlert message={error} onRetry={() => void loadNotes()} />
      )}

      <div className="card filters-card">
        <div className="filters-grid">
          <div className="filter-search-wrap">
            <Search size={15} className="search-icon" aria-hidden="true" />
            <input
              type="search"
              className="form-input filter-search-input"
              placeholder="Search note title or content..."
              aria-label="Search notes"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>

          <div className="filter-selects">
            <select
              className="form-input"
              aria-label="Filter notes by project"
              value={projectFilter}
              onChange={(e) => {
                setProjectFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All projects</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>

            <select
              className="form-input"
              aria-label="Filter notes by event"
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
          </div>

          {hasFilters && (
            <button
              type="button"
              className="btn btn-secondary btn-sm filter-clear"
              onClick={() => {
                setSearch("");
                setProjectFilter("");
                setEventFilter("");
                setPage(1);
              }}
            >
              Clear Filters
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <LoadingState label="Loading notes..." />
      ) : notes.length === 0 ? (
        hasFilters ? (
          <EmptyState
            icon={<FileText size={28} color="var(--primary)" />}
            title="No matching notes"
            description="No notes match your current search or linked filter."
            action={
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setSearch("");
                  setProjectFilter("");
                  setEventFilter("");
                  setPage(1);
                }}
              >
                Clear Filters
              </button>
            }
          />
        ) : (
          <EmptyState
            icon={<FileText size={28} color="var(--primary)" />}
            title="No notes yet"
            description="Create a note to capture meeting decisions, ideas, or project documentation."
            action={
              canCreateNotes ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    setEditingNote(null);
                    setModalOpen(true);
                  }}
                >
                  Create Note
                </button>
              ) : undefined
            }
          />
        )
      ) : (
        <>
          <div className="entity-cards-grid">
            {notes.map((note) => {
              const isBusy = busyId === note.id;
              return (
                <article key={note.id} className="card entity-card">
                  <div className="note-card-top">
                    <span className="entity-icon" aria-hidden="true">
                      <FileText size={16} />
                    </span>
                    <Link
                      to={`/app/notes/${note.id}`}
                      className="entity-card-title"
                    >
                      {note.title}
                    </Link>
                  </div>

                  <p className="entity-card-desc">
                    {note.content || "Empty note."}
                  </p>

                  {(note.project || note.event) && (
                    <div className="task-links-row">
                      {note.project && (
                        <Link
                          to={`/app/projects/${note.project.id}`}
                          className="context-chip"
                        >
                          Project: {note.project.name}
                        </Link>
                      )}
                      {note.event && (
                        <Link
                          to={`/app/events/${note.event.id}`}
                          className="context-chip"
                        >
                          Event: {note.event.title}
                        </Link>
                      )}
                    </div>
                  )}

                  <div className="entity-card-meta">
                    <span>By {note.created_by.full_name}</span>
                    <span>
                      Updated {new Date(note.updated_at).toLocaleDateString()}
                    </span>
                  </div>

                  <div className="entity-card-actions">
                    <Link
                      to={`/app/notes/${note.id}`}
                      className="btn btn-secondary btn-sm"
                    >
                      Open
                    </Link>
                    <div style={{ display: "flex", gap: 4 }}>
                      {canEditNote(note) && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm row-action-btn"
                          aria-label={`Edit ${note.title}`}
                          title="Edit note"
                          onClick={() => {
                            setEditingNote(note);
                            setModalOpen(true);
                          }}
                          disabled={isBusy}
                        >
                          <Pencil size={15} />
                        </button>
                      )}
                      {canDeleteNote(note) && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm text-danger row-action-btn"
                          aria-label={`Delete ${note.title}`}
                          title="Delete note"
                          onClick={() => void handleDelete(note)}
                          disabled={isBusy}
                        >
                          <Trash2 size={15} />
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {data && data.total_pages > 1 && (
            <div className="pagination-bar">
              <span className="text-muted-sm">
                Showing page {data.page} of {data.total_pages} ({data.total}{" "}
                total)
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
                  disabled={page >= data.total_pages}
                  onClick={() =>
                    setPage((p) => Math.min(data.total_pages, p + 1))
                  }
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {activeWorkspace && (
        <NoteFormModal
          isOpen={modalOpen}
          workspaceId={activeWorkspace.id}
          note={editingNote}
          projects={projects}
          events={events}
          onClose={() => {
            setModalOpen(false);
            setEditingNote(null);
          }}
          onSaved={(saved, mode) => {
            setFeedback(
              mode === "create"
                ? `Created note "${saved.title}".`
                : `Updated note "${saved.title}".`
            );
            void loadNotes();
          }}
        />
      )}
    </div>
  );
}
