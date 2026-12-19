import { apiRequest } from "./apiClient";
import type { AuditLogListResponse } from "../types/api";

export const auditApi = {
  list(params: {
    workspace_id: string;
    page?: number;
    page_size?: number;
  }): Promise<AuditLogListResponse> {
    const query = new URLSearchParams();
    query.set("workspace_id", params.workspace_id);
    if (params.page && params.page > 1) query.set("page", String(params.page));
    if (params.page_size) query.set("page_size", String(params.page_size));
    return apiRequest<AuditLogListResponse>(`/audit?${query.toString()}`);
  },
};
