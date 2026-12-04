import { apiRequest } from "./apiClient";
import type { AuthResponse, User } from "../types/api";

export interface RegisterPayload {
  full_name: string;
  email: string;
  password: string;
}

export interface LoginPayload {
  email: string;
  password: string;
}

export const authApi = {
  register(payload: RegisterPayload): Promise<AuthResponse> {
    return apiRequest<AuthResponse>("/auth/register", {
      method: "POST",
      body: payload,
    });
  },

  login(payload: LoginPayload): Promise<AuthResponse> {
    return apiRequest<AuthResponse>("/auth/login", {
      method: "POST",
      body: payload,
    });
  },

  logout(): Promise<void> {
    return apiRequest<void>("/auth/logout", {
      method: "POST",
    });
  },

  getMe(): Promise<User> {
    return apiRequest<User>("/users/me");
  },

  updateMe(full_name: string): Promise<User> {
    return apiRequest<User>("/users/me", {
      method: "PATCH",
      body: { full_name },
    });
  },
};
