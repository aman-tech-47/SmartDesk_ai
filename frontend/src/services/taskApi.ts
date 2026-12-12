import { apiRequest } from "./apiClient";
import type {
  Task,
  TaskCreatePayload,
  TaskListResponse,
  TaskQueryParams,
  TaskUpdatePayload,
} from "../types/api";

function buildQuery(params: TaskQueryParams): string {
  const searchParams = new URLSearchParams();
  searchParams.set("workspace_id", params.workspace_id);
  if (params.search && params.search.trim()) {
    searchParams.set("search", params.search.trim());
  }
  if (params.status) {
    searchParams.set("status", params.status);
  }
  if (params.priority) {
    searchParams.set("priority", params.priority);
  }
  if (params.assigned_to_me) {
    searchParams.set("assigned_to_me", "true");
  } else if (params.assignee_id) {
    searchParams.set("assignee_id", params.assignee_id);
  }
  if (params.project_id) {
    searchParams.set("project_id", params.project_id);
  }
  if (params.event_id) {
    searchParams.set("event_id", params.event_id);
  }
  if (params.due_filter) {
    searchParams.set("due_filter", params.due_filter);
  }
  if (params.page && params.page > 1) {
    searchParams.set("page", String(params.page));
  }
  if (params.page_size) {
    searchParams.set("page_size", String(params.page_size));
  }
  return searchParams.toString();
}

export const taskApi = {
  list(params: TaskQueryParams): Promise<TaskListResponse> {
    return apiRequest<TaskListResponse>(`/tasks?${buildQuery(params)}`);
  },

  get(taskId: string): Promise<Task> {
    return apiRequest<Task>(`/tasks/${taskId}`);
  },

  create(payload: TaskCreatePayload): Promise<Task> {
    return apiRequest<Task>("/tasks", {
      method: "POST",
      body: payload,
    });
  },

  update(taskId: string, payload: TaskUpdatePayload): Promise<Task> {
    return apiRequest<Task>(`/tasks/${taskId}`, {
      method: "PATCH",
      body: payload,
    });
  },

  remove(taskId: string): Promise<void> {
    return apiRequest<void>(`/tasks/${taskId}`, {
      method: "DELETE",
    });
  },
};
