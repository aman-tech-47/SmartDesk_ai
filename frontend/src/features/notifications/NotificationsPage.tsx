import { Bell, Check, CheckCheck } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorAlert } from "../../components/ui/ErrorAlert";
import { LoadingState } from "../../components/ui/LoadingState";
import { notificationApi } from "../../services/notificationApi";
import type {
  AppNotification,
  NotificationListResponse,
} from "../../types/api";

const PAGE_SIZE = 15;

export function getNotificationRoute(item: AppNotification): string | null {
  if (!item.related_entity_id) return null;
  switch (item.related_entity_type) {
    case "task":
      return `/app/tasks/${item.related_entity_id}`;
    case "project":
      return `/app/projects/${item.related_entity_id}`;
    case "event":
      return `/app/events/${item.related_entity_id}`;
    case "workspace_invite":
      return `/invite/${item.related_entity_id}`;
    default:
      return null;
  }
}

export function NotificationsPage() {
  const navigate = useNavigate();

  const [unreadOnly, setUnreadOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<NotificationListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadNotifications = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await notificationApi.list({
        unread_only: unreadOnly,
        page,
        page_size: PAGE_SIZE,
      });
      setData(response);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load notifications."
      );
    } finally {
      setLoading(false);
    }
  }, [unreadOnly, page]);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  const handleMarkRead = async (item: AppNotification) => {
    setBusy(true);
    try {
      await notificationApi.markRead(item.id);
      await loadNotifications();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not mark notification as read."
      );
    } finally {
      setBusy(false);
    }
  };

  const handleOpenItem = async (item: AppNotification) => {
    if (!item.is_read) {
      try {
        await notificationApi.markRead(item.id);
      } catch {
        // Navigate even if mark-read fails transiently.
      }
    }
    const route = getNotificationRoute(item);
    if (route) {
      navigate(route);
    } else {
      await loadNotifications();
    }
  };

  const handleMarkAllRead = async () => {
    setBusy(true);
    try {
      await notificationApi.markAllRead();
      await loadNotifications();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not mark all notifications read."
      );
    } finally {
      setBusy(false);
    }
  };

  const items = data?.items ?? [];

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Notifications</h1>
          <p className="page-description">
            Stay up to date on task assignments and workspace invitations.
          </p>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className={`btn btn-sm ${
              !unreadOnly ? "btn-primary" : "btn-secondary"
            }`}
            onClick={() => {
              setUnreadOnly(false);
              setPage(1);
            }}
          >
            All
          </button>
          <button
            type="button"
            className={`btn btn-sm ${
              unreadOnly ? "btn-primary" : "btn-secondary"
            }`}
            onClick={() => {
              setUnreadOnly(true);
              setPage(1);
            }}
          >
            Unread ({data?.unread_count ?? 0})
          </button>
          {(data?.unread_count ?? 0) > 0 && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={busy}
              onClick={() => void handleMarkAllRead()}
            >
              <CheckCheck size={15} />
              <span>Mark All as Read</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <ErrorAlert message={error} onRetry={() => void loadNotifications()} />
      )}

      {loading ? (
        <LoadingState label="Loading notifications..." />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Bell size={28} color="var(--primary)" />}
          title={unreadOnly ? "No unread notifications" : "No notifications yet"}
          description="You will see notifications here when someone assigns you a task or invites you to a workspace."
        />
      ) : (
        <div className="card">
          <ul className="deadline-list">
            {items.map((item) => (
              <li
                key={item.id}
                className={`deadline-item ${
                  !item.is_read ? "notif-unread-row" : ""
                }`}
              >
                <button
                  type="button"
                  className="notif-link-btn"
                  onClick={() => void handleOpenItem(item)}
                >
                  <div style={{ fontWeight: item.is_read ? 500 : 700 }}>
                    {item.title}
                  </div>
                  <div className="text-muted-sm">{item.message}</div>
                  <div className="text-muted-sm" style={{ fontSize: "0.78rem" }}>
                    {new Date(item.created_at).toLocaleString()}
                  </div>
                </button>

                {!item.is_read && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={busy}
                    onClick={() => void handleMarkRead(item)}
                  >
                    <Check size={14} />
                    <span>Mark as Read</span>
                  </button>
                )}
              </li>
            ))}
          </ul>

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
