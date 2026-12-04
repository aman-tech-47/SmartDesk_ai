export type WorkspaceRole = "owner" | "admin" | "member";

export interface User {
  id: string;
  full_name: string;
  email: string;
  is_active: boolean;
  created_at: string;
}

export interface AuthResponse {
  user: User;
  access_token: string;
  token_type: string;
}

export interface Workspace {
  id: string;
  name: string;
  owner_id: string;
  role: WorkspaceRole;
  member_count: number;
  created_at: string;
}

export interface WorkspaceMember {
  user_id: string;
  full_name: string;
  email: string;
  role: WorkspaceRole;
  joined_at: string;
}
