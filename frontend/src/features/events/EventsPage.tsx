import {
  Archive,
  MapPin,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useWorkspace } from "../../app/WorkspaceContext";
import { usePermissionErrorHandler, usePermissions } from "../../app/permissions";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorAlert } from "../../components/ui/ErrorAlert";
import { LoadingState } from "../../components/ui/LoadingState";
import { ReadOnlyNotice } from "../../components/ui/PermissionNotice";
import { ProgressBar } from "../../components/ui/ProgressBar";
import { eventApi } from "../../services/eventApi";
import { workspaceApi } from "../../services/workspaceApi";
import type {
  EventListResponse,
  EventTimeFilter,
  WorkspaceEvent,
  WorkspaceMember,
} from "../../types/api";
import { EventFormModal } from "./EventFormModal";
import { formatEventDateTime, isHttpUrl } from "./EventHelpers";

const PAGE_SIZE = 9;

export function EventsPage() {
  const { activeWorkspace } = useWorkspace();
  const {
    role,
    isOwner,
    canCreateEvents,
    canEditEventDetails,
    canManageEventParticipants,
    canArchiveEvents,
  } = usePermissions();
  const permissionError = usePermissionErrorHandler();
  const [searchParams, setSearchParams] = useSearchParams();

  const [search, setSearch] = useState("");
  const [timeFilter, setTimeFilter] = useState<EventTimeFilter>("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [page, setPage] = useState(1);

  const [data, setData] = useState<EventListResponse | null>(null);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<"full" | "manage">("full");
  const [editingEvent, setEditingEvent] = useState<WorkspaceEvent | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (searchParams.get("new") === "1") {
      if (canCreateEvents) {
        setEditingEvent(null);
        setModalMode("full");
        setModalOpen(true);
      }
      const next = new URLSearchParams(searchParams);
      next.delete("new");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams, canCreateEvents]);

  useEffect(() => {
    if (!isOwner && showArchived) setShowArchived(false);
  }, [isOwner, showArchived]);

  const loadMembers = useCallback(async () => {
    if (!activeWorkspace) return;
    try {
      setMembers(await workspaceApi.listMembers(activeWorkspace.id));
    } catch {
      setMembers([]);
    }
  }, [activeWorkspace]);

  const loadEvents = useCallback(async () => {
    if (!activeWorkspace) return;
    setLoading(true);
    setError(null);
    try {
      const response = await eventApi.list({
        workspace_id: activeWorkspace.id,
        search,
        time_filter: timeFilter,
        from_date: fromDate ? new Date(`${fromDate}T00:00:00`).toISOString() : undefined,
        to_date: toDate ? new Date(`${toDate}T23:59:59`).toISOString() : undefined,
        archived: isOwner && showArchived,
        page,
        page_size: PAGE_SIZE,
      });
      setData(response);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load events.");
    } finally {
      setLoading(false);
    }
  }, [activeWorkspace, search, timeFilter, fromDate, toDate, isOwner, showArchived, page]);

  useEffect(() => {
    setPage(1);
  }, [activeWorkspace?.id]);

  useEffect(() => {
    void loadMembers();
  }, [loadMembers]);

  useEffect(() => {
    void loadEvents();
  }, [loadEvents]);

  const handleArchive = async (ev: WorkspaceEvent) => {
    if (!canArchiveEvents) return;
    if (
      !window.confirm(
        `Archive event "${ev.title}"? Its preparation tasks will be archived and only the owner can see or restore them.`
      )
    ) {
      return;
    }
    setBusyId(ev.id);
    setError(null);
    setFeedback(null);
    try {
      await eventApi.archive(ev.id);
      setFeedback(`Archived event "${ev.title}".`);
      await loadEvents();
    } catch (err) {
      setError(permissionError(err, "Could not archive event."));
    } finally {
      setBusyId(null);
    }
  };

  const handleRestore = async (ev: WorkspaceEvent) => {
    if (!canArchiveEvents) return;
    setBusyId(ev.id);
    setError(null);
    setFeedback(null);
    try {
      await eventApi.restore(ev.id);
      setFeedback(`Restored event "${ev.title}".`);
      await loadEvents();
    } catch (err) {
      setError(permissionError(err, "Could not restore event."));
    } finally {
      setBusyId(null);
    }
  };

  const hasFilters = Boolean(
    search.trim() || timeFilter !== "all" || fromDate || toDate || showArchived
  );

  const clearFilters = () => {
    setSearch("");
    setTimeFilter("all");
    setFromDate("");
    setToDate("");
    setShowArchived(false);
    setPage(1);
  };

  const events = data?.items ?? [];

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Events</h1>
          <p className="page-description">
            Plan meetings, workshops, trips, and preparation checklists in{" "}
            <strong>{activeWorkspace?.name}</strong>.
          </p>
        </div>
        <div className="page-header-actions">
          {data && (
            <span className="text-muted-sm">
              {data.total} event{data.total === 1 ? "" : "s"}
            </span>
          )}
          {canCreateEvents && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setEditingEvent(null);
                setModalMode("full");
                setModalOpen(true);
              }}
            >
              <Plus size={16} aria-hidden="true" />
              <span>New Event</span>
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
        <ErrorAlert message={error} onRetry={() => void loadEvents()} />
      )}
      {role === "viewer" && activeWorkspace && <ReadOnlyNotice />}

      <div className="card filters-card">
        <div className="filters-grid">
          <div className="filter-search-wrap">
            <Search size={15} className="search-icon" aria-hidden="true" />
            <input
              type="search"
              className="form-input filter-search-input"
              placeholder="Search events by title, description, or location..."
              aria-label="Search events"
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
              aria-label="Filter events by time"
              value={timeFilter}
              onChange={(e) => {
                setTimeFilter(e.target.value as EventTimeFilter);
                setPage(1);
              }}
            >
              <option value="all">All events</option>
              <option value="upcoming">Upcoming</option>
              <option value="past">Past</option>
            </select>

            <input
              type="date"
              className="form-input"
              aria-label="From date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setPage(1);
              }}
            />

            <input
              type="date"
              className="form-input"
              aria-label="To date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setPage(1);
              }}
            />
            {isOwner && (
              <label className="checkbox-item">
                <input
                  type="checkbox"
                  checked={showArchived}
                  onChange={(e) => {
                    setShowArchived(e.target.checked);
                    setPage(1);
                  }}
                />
                <span>Show archived</span>
              </label>
            )}
          </div>

          {hasFilters && (
            <button
              type="button"
              className="btn btn-secondary btn-sm filter-clear"
              onClick={clearFilters}
            >
              Clear Filters
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <LoadingState label="Loading events..." />
      ) : events.length === 0 ? (
        hasFilters ? (
          <EmptyState
            icon={<Sparkles size={28} color="var(--primary)" />}
            title="No matching events"
            description="No events match your current search or date filters."
            action={
              <button
                type="button"
                className="btn btn-secondary"
                onClick={clearFilters}
              >
                Clear Filters
              </button>
            }
          />
        ) : (
          <EmptyState
            icon={<Sparkles size={28} color="var(--primary)" />}
            title="No events scheduled"
            description="Create an event to coordinate dates, meeting links, participants, and preparation checklists."
            action={
              canCreateEvents ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    setEditingEvent(null);
                    setModalMode("full");
                    setModalOpen(true);
                  }}
                >
                  Create Event
                </button>
              ) : undefined
            }
          />
        )
      ) : (
        <>
          <div className="entity-cards-grid">
            {events.map((ev) => {
              const isBusy = busyId === ev.id;
              return (
                <article key={ev.id} className="card entity-card">
                  <div className="entity-card-top">
                    <div className="section-title-wrap">
                      <span className="entity-icon" aria-hidden="true">
                        <Sparkles size={16} />
                      </span>
                      <Link
                        to={`/app/events/${ev.id}`}
                        className="entity-card-title"
                      >
                        {ev.title}
                      </Link>
                    </div>
                    {ev.is_archived ? (
                      <span className="badge badge-status-todo">Archived</span>
                    ) : (
                      <span
                        className={`badge ${
                          ev.is_past
                            ? "badge-status-todo"
                            : "badge-status-in_progress"
                        }`}
                      >
                        {ev.is_past ? "Past" : "Upcoming"}
                      </span>
                    )}
                  </div>

                  <div className="text-muted-sm">
                    {formatEventDateTime(ev.starts_at, ev.timezone)} ({ev.timezone})
                  </div>

                  {ev.location_or_url && (
                    <div className="text-muted-sm" style={{ display: "flex", alignItems: "center", gap: 5 }}>
                      <MapPin size={13} />
                      {isHttpUrl(ev.location_or_url) ? (
                        <a
                          href={ev.location_or_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-link"
                        >
                          Meeting link
                        </a>
                      ) : (
                        <span>{ev.location_or_url}</span>
                      )}
                    </div>
                  )}

                  <ProgressBar
                    percent={ev.readiness_percent}
                    label={`Readiness (${ev.completed_tasks}/${ev.total_tasks} prep tasks)`}
                  />

                  <div className="entity-card-meta">
                    <span>Owner: {ev.created_by.full_name}</span>
                    <span>
                      {ev.participant_count} participant
                      {ev.participant_count === 1 ? "" : "s"}
                    </span>
                  </div>

                  <div className="entity-card-actions">
                    <Link
                      to={`/app/events/${ev.id}`}
                      className="btn btn-secondary btn-sm"
                    >
                      Open
                    </Link>
                    <div style={{ display: "flex", gap: 4 }}>
                      {canEditEventDetails && !ev.is_archived && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm row-action-btn"
                          aria-label={`Edit ${ev.title}`}
                          title="Edit event"
                          onClick={() => {
                            setEditingEvent(ev);
                            setModalMode("full");
                            setModalOpen(true);
                          }}
                          disabled={isBusy}
                        >
                          <Pencil size={15} />
                        </button>
                      )}
                      {canManageEventParticipants &&
                        !canEditEventDetails &&
                        !ev.is_archived && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm row-action-btn"
                            aria-label={`Manage participants for ${ev.title}`}
                            title="Manage participants"
                            onClick={() => {
                              setEditingEvent(ev);
                              setModalMode("manage");
                              setModalOpen(true);
                            }}
                            disabled={isBusy}
                          >
                            <Users size={15} />
                          </button>
                        )}
                      {canArchiveEvents && !ev.is_archived && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm row-action-btn"
                          aria-label={`Archive ${ev.title}`}
                          title="Archive event"
                          onClick={() => void handleArchive(ev)}
                          disabled={isBusy}
                        >
                          <Archive size={15} />
                        </button>
                      )}
                      {canArchiveEvents && ev.is_archived && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm row-action-btn"
                          aria-label={`Restore ${ev.title}`}
                          title="Restore event"
                          onClick={() => void handleRestore(ev)}
                          disabled={isBusy}
                        >
                          <RotateCcw size={15} />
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
        <EventFormModal
          isOpen={modalOpen}
          workspaceId={activeWorkspace.id}
          event={editingEvent}
          members={members}
          mode={modalMode}
          onClose={() => {
            setModalOpen(false);
            setEditingEvent(null);
            setModalMode("full");
          }}
          onSaved={(saved, mode) => {
            setFeedback(
              mode === "create"
                ? `Created event "${saved.title}".`
                : `Updated event "${saved.title}".`
            );
            void loadEvents();
          }}
        />
      )}
    </div>
  );
}
