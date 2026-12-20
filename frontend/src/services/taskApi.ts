import { apiRequest } from "./apiClient";
import type {
  Task,
  TaskChecklistItem,
  TaskComment,
  TaskCommentListResponse,
  TaskCreatePayload,
  TaskDependencyListResponse,
  TaskListResponse,
  TaskQueryParams,
  TaskUpdatePayload,
} from "../types/api";

export function buildTaskQuery(params: TaskQueryParams): string {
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
  if (params.unassigned) {
    searchParams.set("unassigned", "true");
  } else if (params.assigned_to_me) {
    searchParams.set("assigned_to_me", "true");
  } else if (params.assignee_id) {
    searchParams.set("assignee_id", params.assignee_id);
  }
  if (params.created_by_me) {
    searchParams.set("created_by_me", "true");
  } else if (params.created_by_id) {
    searchParams.set("created_by_id", params.created_by_id);
  }
  if (params.label_id) {
    searchParams.set("label_id", params.label_id);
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
  if (params.timezone_offset_minutes !== undefined) {
    searchParams.set(
      "timezone_offset_minutes",
      String(params.timezone_offset_minutes)
    );
  }
  if (params.sort) {
    searchParams.set("sort", params.sort);
  }
  if (params.order) {
    searchParams.set("order", params.order);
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
    return apiRequest<TaskListResponse>(`/tasks?${buildTaskQuery(params)}`);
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

  listChecklist(taskId: string): Promise<TaskChecklistItem[]> {
    return apiRequest<TaskChecklistItem[]>(`/tasks/${taskId}/checklist`);
  },

  addChecklistItem(taskId: string, title: string): Promise<TaskChecklistItem> {
    return apiRequest<TaskChecklistItem>(`/tasks/${taskId}/checklist`, {
      method: "POST",
      body: { title },
    });
  },

  updateChecklistItem(
    taskId: string,
    itemId: string,
    payload: { title?: string; is_done?: boolean }
  ): Promise<TaskChecklistItem> {
    return apiRequest<TaskChecklistItem>(
      `/tasks/${taskId}/checklist/${itemId}`,
      {
        method: "PATCH",
        body: payload,
      }
    );
  },

  deleteChecklistItem(taskId: string, itemId: string): Promise<void> {
    return apiRequest<void>(`/tasks/${taskId}/checklist/${itemId}`, {
      method: "DELETE",
    });
  },

  getDependencies(taskId: string): Promise<TaskDependencyListResponse> {
    return apiRequest<TaskDependencyListResponse>(
      `/tasks/${taskId}/dependencies`
    );
  },

  addDependency(
    taskId: string,
    dependsOnTaskId: string
  ): Promise<TaskDependencyListResponse> {
    return apiRequest<TaskDependencyListResponse>(
      `/tasks/${taskId}/dependencies`,
      {
        method: "POST",
        body: { depends_on_task_id: dependsOnTaskId },
      }
    );
  },

  removeDependency(taskId: string, dependsOnTaskId: string): Promise<void> {
    return apiRequest<void>(
      `/tasks/${taskId}/dependencies/${dependsOnTaskId}`,
      { method: "DELETE" }
    );
  },

  listComments(
    taskId: string,
    params?: { page?: number; page_size?: number }
  ): Promise<TaskCommentListResponse> {
    const query = new URLSearchParams();
    if (params?.page && params.page > 1) query.set("page", String(params.page));
    if (params?.page_size) query.set("page_size", String(params.page_size));
    const suffix = query.toString() ? `?${query.toString()}` : "";
    return apiRequest<TaskCommentListResponse>(
      `/tasks/${taskId}/comments${suffix}`
    );
  },

  addComment(taskId: string, body: string): Promise<TaskComment> {
    return apiRequest<TaskComment>(`/tasks/${taskId}/comments`, {
      method: "POST",
      body: { body },
    });
  },

  updateComment(
    taskId: string,
    commentId: string,
    body: string
  ): Promise<TaskComment> {
    return apiRequest<TaskComment>(
      `/tasks/${taskId}/comments/${commentId}`,
      {
        method: "PATCH",
        body: { body },
      }
    );
  },

  deleteComment(taskId: string, commentId: string): Promise<void> {
    return apiRequest<void>(`/tasks/${taskId}/comments/${commentId}`, {
      method: "DELETE",
    });
  },
};
