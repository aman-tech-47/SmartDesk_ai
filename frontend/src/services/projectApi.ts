import { apiRequest } from "./apiClient";
import type {
  Project,
  ProjectCreatePayload,
  ProjectDetail,
  ProjectListResponse,
  ProjectQueryParams,
  ProjectUpdatePayload,
} from "../types/api";

function buildQuery(params: ProjectQueryParams): string {
  const searchParams = new URLSearchParams();
  searchParams.set("workspace_id", params.workspace_id);
  if (params.search && params.search.trim()) {
    searchParams.set("search", params.search.trim());
  }
  if (params.status) {
    searchParams.set("status", params.status);
  }
  if (params.page && params.page > 1) {
    searchParams.set("page", String(params.page));
  }
  if (params.page_size) {
    searchParams.set("page_size", String(params.page_size));
  }
  return searchParams.toString();
}

export const projectApi = {
  list(params: ProjectQueryParams): Promise<ProjectListResponse> {
    return apiRequest<ProjectListResponse>(`/projects?${buildQuery(params)}`);
  },

  get(projectId: string): Promise<ProjectDetail> {
    return apiRequest<ProjectDetail>(`/projects/${projectId}`);
  },

  create(payload: ProjectCreatePayload): Promise<Project> {
    return apiRequest<Project>("/projects", {
      method: "POST",
      body: payload,
    });
  },

  update(projectId: string, payload: ProjectUpdatePayload): Promise<Project> {
    return apiRequest<Project>(`/projects/${projectId}`, {
      method: "PATCH",
      body: payload,
    });
  },

  archive(projectId: string): Promise<Project> {
    return apiRequest<Project>(`/projects/${projectId}/archive`, {
      method: "POST",
    });
  },

  restore(projectId: string): Promise<Project> {
    return apiRequest<Project>(`/projects/${projectId}/restore`, {
      method: "POST",
    });
  },
};
