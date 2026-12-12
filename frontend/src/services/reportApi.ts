import { API_BASE_URL, ApiError, apiRequest } from "./apiClient";
import { tokenStorage } from "./tokenStorage";
import type { ReportQueryParams, ReportSummary } from "../types/api";

function buildQuery(params: ReportQueryParams): string {
  const searchParams = new URLSearchParams({
    workspace_id: params.workspace_id,
  });
  if (params.member_id) searchParams.set("member_id", params.member_id);
  if (params.from_date) searchParams.set("from_date", params.from_date);
  if (params.to_date) searchParams.set("to_date", params.to_date);
  return searchParams.toString();
}

export const reportApi = {
  getSummary(params: ReportQueryParams): Promise<ReportSummary> {
    return apiRequest<ReportSummary>(`/reports/summary?${buildQuery(params)}`);
  },

  async exportCsv(params: ReportQueryParams): Promise<string> {
    const token = tokenStorage.get();
    const response = await fetch(
      `${API_BASE_URL}/reports/export?${buildQuery(params)}`,
      {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      }
    );
    if (!response.ok) {
      throw new ApiError(response.status, "Could not export CSV report.");
    }
    return response.text();
  },
};
