import { apiRequest } from "./apiClient";
import type { Workspace, WorkspaceMember } from "../types/api";

export const workspaceApi = {
  list(): Promise<Workspace[]> {
    return apiRequest<Workspace[]>("/workspaces");
  },

  create(name: string): Promise<Workspace> {
    return apiRequest<Workspace>("/workspaces", {
      method: "POST",
      body: { name },
    });
  },

  get(workspaceId: string): Promise<Workspace> {
    return apiRequest<Workspace>(`/workspaces/${workspaceId}`);
  },

  update(workspaceId: string, name: string): Promise<Workspace> {
    return apiRequest<Workspace>(`/workspaces/${workspaceId}`, {
      method: "PATCH",
      body: { name },
    });
  },

  listMembers(workspaceId: string): Promise<WorkspaceMember[]> {
    return apiRequest<WorkspaceMember[]>(`/workspaces/${workspaceId}/members`);
  },
};
