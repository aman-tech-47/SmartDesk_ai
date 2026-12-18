import { apiRequest } from "./apiClient";
import type {
  AssignableWorkspaceRole,
  Workspace,
  WorkspaceInvitation,
  WorkspaceInvitePreview,
  WorkspaceMember,
} from "../types/api";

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

  remove(workspaceId: string): Promise<void> {
    return apiRequest<void>(`/workspaces/${workspaceId}`, {
      method: "DELETE",
    });
  },

  listMembers(workspaceId: string): Promise<WorkspaceMember[]> {
    return apiRequest<WorkspaceMember[]>(`/workspaces/${workspaceId}/members`);
  },

  updateMemberRole(
    workspaceId: string,
    userId: string,
    role: AssignableWorkspaceRole
  ): Promise<WorkspaceMember> {
    return apiRequest<WorkspaceMember>(
      `/workspaces/${workspaceId}/members/${userId}`,
      {
        method: "PATCH",
        body: { role },
      }
    );
  },

  removeMember(workspaceId: string, userId: string): Promise<void> {
    return apiRequest<void>(`/workspaces/${workspaceId}/members/${userId}`, {
      method: "DELETE",
    });
  },

  listInvitations(workspaceId: string): Promise<WorkspaceInvitation[]> {
    return apiRequest<WorkspaceInvitation[]>(
      `/workspaces/${workspaceId}/invitations`
    );
  },

  createInvitation(
    workspaceId: string,
    email: string,
    role: AssignableWorkspaceRole
  ): Promise<WorkspaceInvitation> {
    return apiRequest<WorkspaceInvitation>(
      `/workspaces/${workspaceId}/invitations`,
      {
        method: "POST",
        body: { email, role },
      }
    );
  },

  revokeInvitation(workspaceId: string, invitationId: string): Promise<void> {
    return apiRequest<void>(
      `/workspaces/${workspaceId}/invitations/${invitationId}`,
      {
        method: "DELETE",
      }
    );
  },

  previewInvitation(token: string): Promise<WorkspaceInvitePreview> {
    return apiRequest<WorkspaceInvitePreview>(
      `/workspaces/invitations/${encodeURIComponent(token)}`
    );
  },

  acceptInvitation(token: string): Promise<Workspace> {
    return apiRequest<Workspace>("/workspaces/invitations/accept", {
      method: "POST",
      body: { token },
    });
  },

  transferOwnership(
    workspaceId: string,
    newOwnerId: string
  ): Promise<Workspace> {
    return apiRequest<Workspace>(
      `/workspaces/${workspaceId}/transfer-ownership`,
      {
        method: "POST",
        body: { new_owner_id: newOwnerId },
      }
    );
  },
};
