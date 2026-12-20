import { apiRequest } from "./apiClient";
import type { DashboardRange, DashboardSummary } from "../types/api";

export const dashboardApi = {
  getSummary(
    workspaceId: string,
    rangeOrDays?: DashboardRange | number
  ): Promise<DashboardSummary> {
    const params = new URLSearchParams({ workspace_id: workspaceId });
    if (typeof rangeOrDays === "number") {
      params.set("range_days", String(rangeOrDays));
    } else if (rangeOrDays && rangeOrDays !== "all") {
      params.set("range", rangeOrDays);
    }
    return apiRequest<DashboardSummary>(
      `/dashboard/summary?${params.toString()}`
    );
  },
};
