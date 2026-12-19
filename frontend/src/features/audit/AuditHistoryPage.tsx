import { History } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useWorkspace } from "../../app/WorkspaceContext";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorAlert } from "../../components/ui/ErrorAlert";
import { LoadingState } from "../../components/ui/LoadingState";
import { auditApi } from "../../services/auditApi";
import type { AuditLogListResponse } from "../../types/api";

const PAGE_SIZE = 20;

export function AuditHistoryPage() {
  const { activeWorkspace } = useWorkspace();
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AuditLogListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadAudit = useCallback(async () => {
    if (!activeWorkspace) return;
    setLoading(true);
    setError(null);
    try {
      setData(
        await auditApi.list({
          workspace_id: activeWorkspace.id,
          page,
          page_size: PAGE_SIZE,
        })
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load activity history."
      );
    } finally {
      setLoading(false);
    }
  }, [activeWorkspace, page]);

  useEffect(() => {
    setPage(1);
  }, [activeWorkspace?.id]);

  useEffect(() => {
    void loadAudit();
  }, [loadAudit]);

  const items = data?.items ?? [];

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

      {error && <ErrorAlert message={error} onRetry={() => void loadAudit()} />}

      {loading ? (
        <LoadingState label="Loading activity history..." />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<History size={28} color="var(--primary)" />}
          title="No activity yet"
          description="Important workspace actions will appear here."
        />
      ) : (
        <div className="card">
          <div className="table-wrapper" tabIndex={0} role="region" aria-label="Activity history">
            <table className="data-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Actor</th>
                  <th>Summary</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {items.map((entry) => (
                  <tr key={entry.id}>
                    <td>
                      <span className="text-muted-sm">
                        {new Date(entry.created_at).toLocaleString()}
                      </span>
                    </td>
                    <td>{entry.actor?.full_name ?? "Deleted user"}</td>
                    <td>{entry.summary}</td>
                    <td>
                      <span className="text-muted-sm">
                        {entry.details || "—"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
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
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={page >= data.total_pages}
                  onClick={() => setPage((p) => Math.min(data.total_pages, p + 1))}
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
