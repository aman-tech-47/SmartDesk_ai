import { apiRequest } from "./apiClient";
import type { Label, LabelListResponse } from "../types/api";

export const labelApi = {
  list(workspaceId: string): Promise<LabelListResponse> {
    const query = new URLSearchParams({ workspace_id: workspaceId });
    return apiRequest<LabelListResponse>(`/labels?${query.toString()}`);
  },

  create(
    workspaceId: string,
    payload: { name: string; color?: string | null }
  ): Promise<Label> {
    return apiRequest<Label>("/labels", {
      method: "POST",
      body: { workspace_id: workspaceId, ...payload },
    });
  },

  update(
    labelId: string,
    payload: { name?: string; color?: string | null }
  ): Promise<Label> {
    return apiRequest<Label>(`/labels/${labelId}`, {
      method: "PATCH",
      body: payload,
    });
  },

  remove(labelId: string): Promise<void> {
    return apiRequest<void>(`/labels/${labelId}`, {
      method: "DELETE",
    });
  },
};
