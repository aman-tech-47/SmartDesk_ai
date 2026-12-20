import { apiRequest } from "./apiClient";
import type { AuditLogListResponse, AuditLogQueryParams } from "../types/api";

export const auditApi = {
  list(params: AuditLogQueryParams): Promise<AuditLogListResponse> {
    const query = new URLSearchParams();
    query.set("workspace_id", params.workspace_id);
    if (params.page && params.page > 1) query.set("page", String(params.page));
    if (params.page_size) query.set("page_size", String(params.page_size));
    if (params.category) query.set("category", params.category);
    if (params.actor_id) query.set("actor_id", params.actor_id);
    if (params.from_date) query.set("from_date", params.from_date);
    if (params.to_date) query.set("to_date", params.to_date);
    if (params.entity_type) query.set("entity_type", params.entity_type);
    if (params.entity_id) query.set("entity_id", params.entity_id);
    return apiRequest<AuditLogListResponse>(`/audit?${query.toString()}`);
  },
};
