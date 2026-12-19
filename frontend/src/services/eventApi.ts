import { apiRequest } from "./apiClient";
import type {
  EventCreatePayload,
  EventListResponse,
  EventQueryParams,
  EventUpdatePayload,
  WorkspaceEvent,
  WorkspaceEventDetail,
} from "../types/api";

function buildQuery(params: EventQueryParams): string {
  const searchParams = new URLSearchParams();
  searchParams.set("workspace_id", params.workspace_id);
  if (params.search && params.search.trim()) {
    searchParams.set("search", params.search.trim());
  }
  if (params.time_filter && params.time_filter !== "all") {
    searchParams.set("time_filter", params.time_filter);
  }
  if (params.from_date) {
    searchParams.set("from_date", params.from_date);
  }
  if (params.to_date) {
    searchParams.set("to_date", params.to_date);
  }
  if (params.archived) {
    searchParams.set("archived", "true");
  }
  if (params.page && params.page > 1) {
    searchParams.set("page", String(params.page));
  }
  if (params.page_size) {
    searchParams.set("page_size", String(params.page_size));
  }
  return searchParams.toString();
}

export const eventApi = {
  list(params: EventQueryParams): Promise<EventListResponse> {
    return apiRequest<EventListResponse>(`/events?${buildQuery(params)}`);
  },

  get(eventId: string): Promise<WorkspaceEventDetail> {
    return apiRequest<WorkspaceEventDetail>(`/events/${eventId}`);
  },

  create(payload: EventCreatePayload): Promise<WorkspaceEvent> {
    return apiRequest<WorkspaceEvent>("/events", {
      method: "POST",
      body: payload,
    });
  },

  update(
    eventId: string,
    payload: EventUpdatePayload
  ): Promise<WorkspaceEvent> {
    return apiRequest<WorkspaceEvent>(`/events/${eventId}`, {
      method: "PATCH",
      body: payload,
    });
  },

  archive(eventId: string): Promise<WorkspaceEvent> {
    return apiRequest<WorkspaceEvent>(`/events/${eventId}/archive`, {
      method: "POST",
    });
  },

  restore(eventId: string): Promise<WorkspaceEvent> {
    return apiRequest<WorkspaceEvent>(`/events/${eventId}/restore`, {
      method: "POST",
    });
  },
};
