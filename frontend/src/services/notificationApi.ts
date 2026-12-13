import { apiRequest } from "./apiClient";
import type {
  AppNotification,
  NotificationListResponse,
} from "../types/api";

export const notificationApi = {
  list(params?: {
    workspace_id?: string;
    unread_only?: boolean;
    page?: number;
    page_size?: number;
  }): Promise<NotificationListResponse> {
    const query = new URLSearchParams();
    if (params?.workspace_id) query.set("workspace_id", params.workspace_id);
    if (params?.unread_only) query.set("unread_only", "true");
    if (params?.page && params.page > 1) query.set("page", String(params.page));
    if (params?.page_size) query.set("page_size", String(params.page_size));
    const qs = query.toString();
    return apiRequest<NotificationListResponse>(
      `/notifications${qs ? `?${qs}` : ""}`
    );
  },

  markRead(notificationId: string): Promise<AppNotification> {
    return apiRequest<AppNotification>(`/notifications/${notificationId}/read`, {
      method: "PATCH",
    });
  },

  markAllRead(workspaceId?: string): Promise<{ marked_count: number }> {
    return apiRequest<{ marked_count: number }>("/notifications/read-all", {
      method: "POST",
      body: workspaceId ? { workspace_id: workspaceId } : {},
    });
  },
};
