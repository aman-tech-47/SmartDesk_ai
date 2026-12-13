import { apiRequest } from "./apiClient";
import type { CalendarResponse } from "../types/api";

export const calendarApi = {
  list(params: {
    workspace_id: string;
    from: string;
    to: string;
  }): Promise<CalendarResponse> {
    const query = new URLSearchParams({
      workspace_id: params.workspace_id,
      from: params.from,
      to: params.to,
    });
    return apiRequest<CalendarResponse>(`/calendar?${query.toString()}`);
  },
};
