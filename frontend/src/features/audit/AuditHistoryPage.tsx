import { History } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useWorkspace } from "../../app/WorkspaceContext";
import { usePermissions } from "../../app/permissions";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorAlert } from "../../components/ui/ErrorAlert";
import { LoadingState } from "../../components/ui/LoadingState";
import { auditApi } from "../../services/auditApi";
import { workspaceApi } from "../../services/workspaceApi";
import type {
  AuditLog,
  AuditLogListResponse,
  WorkspaceMember,
} from "../../types/api";
import {
  formatAuditDateTime,
  getActivityActionLabel,
  getActivityCategory,
  getActivityCategoryLabel,
  getAuditResourceRoute,
  getInitials,
  groupAuditByDate,
} from "./auditHelpers";

const PAGE_SIZE = 20;

export function AuditHistoryPage() {
  const { activeWorkspace } = useWorkspace();
  const { can, canViewNotes, isOwner } = usePermissions();
  const workspaceId = activeWorkspace?.id ?? null;

  const [page, setPage] = useState(1);
  const [category, setCategory] = useState("");
  const [actorId, setActorId] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [data, setData] = useState<AuditLogListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const auditRequestRef = useRef(0);
  const membersRequestRef = useRef(0);
  const previousWorkspaceRef = useRef<string | null>(null);

  useEffect(() => {
    if (previousWorkspaceRef.current === workspaceId) return;
    previousWorkspaceRef.current = workspaceId;
    setPage(1);
    setCategory("");
    setActorId("");
    setFromDate("");
    setToDate("");
    setData(null);
    setError(null);
  }, [workspaceId]);

  useEffect(() => {
    const requestId = ++membersRequestRef.current;
    if (!workspaceId) {
      setMembers([]);
      return;
    }
    setMembers([]);
    workspaceApi
      .listMembers(workspaceId)
      .then((list) => {
        if (membersRequestRef.current !== requestId) return;
        setMembers(list);
      })
      .catch(() => {
        if (membersRequestRef.current !== requestId) return;
        setMembers([]);
      });
  }, [workspaceId]);

  const loadAudit = useCallback(async () => {
    const requestId = ++auditRequestRef.current;
    if (!workspaceId) {
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }
    if (fromDate && toDate && toDate < fromDate) {
      setData(null);
      setLoading(false);
      setError("End date cannot be before start date.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const response = await auditApi.list({
        workspace_id: workspaceId,
        page,
        page_size: PAGE_SIZE,
        category: category || undefined,
        actor_id: actorId || undefined,
        from_date: fromDate || undefined,
        to_date: toDate || undefined,
      });
      if (auditRequestRef.current !== requestId) return;
      setData(response);
    } catch (err) {
      if (auditRequestRef.current !== requestId) return;
      setData(null);
      setError(
        err instanceof Error ? err.message : "Failed to load activity history."
      );
    } finally {
      if (auditRequestRef.current === requestId) {
        setLoading(false);
      }
    }
  }, [workspaceId, page, category, actorId, fromDate, toDate]);

  useEffect(() => {
    void loadAudit();
  }, [loadAudit]);

  const items = useMemo(() => {
    const seen = new Set<string>();
    return (data?.items ?? []).filter((entry) => {
      if (seen.has(entry.id)) return false;
      seen.add(entry.id);
      return true;
    });
  }, [data]);

  const groups = useMemo(() => groupAuditByDate(items), [items]);
  const hasFilters = Boolean(category || actorId || fromDate || toDate);

  const resetFilters = () => {
    setCategory("");
    setActorId("");
    setFromDate("");
    setToDate("");
    setPage(1);
  };

  const navigationPermissions = {
    canViewTasks: can("task.view"),
    canViewProjects: can("project.view"),
    canViewEvents: can("event.view"),
    canViewNotes,
    isOwner,
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Activity</h1>
          <p className="page-description">
            Audit history for <strong>{activeWorkspace?.name}</strong>.
          </p>
        </div>
        {data && (
          <span className="text-muted-sm">
            {data.total} entr{data.total === 1 ? "y" : "ies"}
          </span>
        )}
      </div>

      <div className="card filters-card">
        <div className="filters-grid">
          <div className="filter-selects filter-selects--activity">
            <select
              className="form-input"
              aria-label="Filter activity by type"
              value={category}
              onChange={(e) => {
                setCategory(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All activity types</option>
              <option value="task">Tasks</option>
              <option value="project">Projects</option>
              <option value="event">Events</option>
              <option value="note">Notes</option>
              <option value="workspace">Workspace</option>
            </select>

            <select
              className="form-input"
              aria-label="Filter activity by user"
              value={actorId}
              onChange={(e) => {
                setActorId(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All users</option>
              {members.map((member) => (
                <option key={member.user_id} value={member.user_id}>
                  {member.full_name}
                </option>
              ))}
            </select>

            <input
              type="date"
              className="form-input"
              aria-label="Activity from date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setPage(1);
              }}
            />

            <input
              type="date"
              className="form-input"
              aria-label="Activity to date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setPage(1);
              }}
            />
          </div>

          {hasFilters && (
            <button
              type="button"
              className="btn btn-secondary btn-sm filter-clear"
              onClick={resetFilters}
            >
              Reset Filters
            </button>
          )}
        </div>
      </div>

      {error && <ErrorAlert message={error} onRetry={() => void loadAudit()} />}

      {loading ? (
        <LoadingState label="Loading activity history..." />
      ) : items.length === 0 ? (
        hasFilters ? (
          <EmptyState
            icon={<History size={28} color="var(--primary)" />}
            title="No matching activity"
            description="No activity matches your current filters."
            action={
              <button
                type="button"
                className="btn btn-secondary"
                onClick={resetFilters}
              >
                Reset Filters
              </button>
            }
          />
        ) : (
          <EmptyState
            icon={<History size={28} color="var(--primary)" />}
            title="No activity yet"
            description="Important workspace actions will appear here."
          />
        )
      ) : (
        <div className="card activity-card">
          <div className="activity-timeline">
            {groups.map((group) => (
              <section
                key={group.label}
                className="activity-group"
                aria-label={`${group.label} activity`}
              >
                <h2 className="activity-group-title">{group.label}</h2>
                <div className="timeline-list">
                  {group.items.map((entry) => (
                    <ActivityTimelineItem
                      key={entry.id}
                      entry={entry}
                      navigationPermissions={navigationPermissions}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>

          {data && data.total_pages > 1 && (
            <div className="pagination-bar">
              <span className="text-muted-sm">
                Showing page {data.page} of {data.total_pages}
              </span>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={page <= 1 || loading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={page >= data.total_pages || loading}
                  onClick={() =>
                    setPage((p) => Math.min(data.total_pages, p + 1))
                  }
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ActivityTimelineItem({
  entry,
  navigationPermissions,
}: {
  entry: AuditLog;
  navigationPermissions: {
    canViewTasks: boolean;
    canViewProjects: boolean;
    canViewEvents: boolean;
    canViewNotes: boolean;
    isOwner: boolean;
  };
}) {
  const route = getAuditResourceRoute(entry, navigationPermissions);
  const category = getActivityCategory(entry.entity_type);
  return (
    <article className="activity-item">
      <span className="activity-avatar" aria-hidden="true">
        {getInitials(entry.actor?.full_name)}
      </span>
      <div className="activity-body">
        <div className="activity-head">
          <strong className="activity-actor">
            {entry.actor?.full_name ?? "Deleted user"}
          </strong>
          <span className={`badge activity-category activity-category-${category}`}>
            {getActivityCategoryLabel(entry.entity_type)}
          </span>
          <span className="activity-action-label">
            {getActivityActionLabel(entry.action)}
          </span>
          <time className="text-muted-sm" dateTime={entry.created_at}>
            {formatAuditDateTime(entry.created_at)}
          </time>
        </div>
        <div className="activity-summary">
          {route ? (
            <Link to={route} className="task-title-link">
              {entry.summary}
            </Link>
          ) : (
            <span>{entry.summary}</span>
          )}
        </div>
        {entry.details && <p className="activity-details">{entry.details}</p>}
      </div>
    </article>
  );
}
