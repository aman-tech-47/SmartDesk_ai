import { apiRequest } from "./apiClient";
import type { GlobalSearchResponse } from "../types/api";

export const searchApi = {
  search(
    workspaceId: string,
    query: string,
    limit = 5
  ): Promise<GlobalSearchResponse> {
    const params = new URLSearchParams({
      workspace_id: workspaceId,
      q: query.trim(),
      limit: String(limit),
    });
    return apiRequest<GlobalSearchResponse>(`/search?${params.toString()}`);
  },
};
