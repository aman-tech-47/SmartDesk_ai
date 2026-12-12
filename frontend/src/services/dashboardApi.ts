import { apiRequest } from "./apiClient";
import type { DashboardSummary } from "../types/api";

export const dashboardApi = {
  getSummary(workspaceId: string, rangeDays?: number): Promise<DashboardSummary> {
    const params = new URLSearchParams({ workspace_id: workspaceId });
    if (rangeDays !== undefined) {
      params.set("range_days", String(rangeDays));
    }
    return apiRequest<DashboardSummary>(`/dashboard/summary?${params.toString()}`);
  },
};
