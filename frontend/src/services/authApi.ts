import { apiRequest } from "./apiClient";
import type {
  AuthResponse,
  EmailPreferences,
  MessageResponse,
  RegisterResponse,
  User,
} from "../types/api";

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
  register(payload: RegisterPayload): Promise<RegisterResponse> {
    return apiRequest<RegisterResponse>("/auth/register", {
      method: "POST",
      body: payload,
    });
  },

  verifyEmail(token: string): Promise<MessageResponse> {
    return apiRequest<MessageResponse>("/auth/verify-email", {
      method: "POST",
      body: { token },
    });
  },

  resendVerification(email: string): Promise<MessageResponse> {
    return apiRequest<MessageResponse>("/auth/resend-verification", {
      method: "POST",
      body: { email },
    });
  },

  login(payload: LoginPayload): Promise<AuthResponse> {
    return apiRequest<AuthResponse>("/auth/login", {
      method: "POST",
      body: payload,
    });
  },

  googleLogin(credential: string): Promise<AuthResponse> {
    return apiRequest<AuthResponse>("/auth/google", {
      method: "POST",
      body: { credential },
    });
  },

  linkGoogle(credential: string): Promise<MessageResponse> {
    return apiRequest<MessageResponse>("/auth/google/link", {
      method: "POST",
      body: { credential },
    });
  },

  logout(): Promise<void> {
    return apiRequest<void>("/auth/logout", {
      method: "POST",
    });
  },

  refresh(): Promise<AuthResponse> {
    return apiRequest<AuthResponse>("/auth/refresh", {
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

  changePassword(current_password: string, new_password: string): Promise<void> {
    return apiRequest<void>("/auth/change-password", {
      method: "POST",
      body: { current_password, new_password },
    });
  },

  forgotPassword(email: string): Promise<MessageResponse> {
    return apiRequest<MessageResponse>("/auth/forgot-password", {
      method: "POST",
      body: { email },
    });
  },

  resetPassword(token: string, new_password: string): Promise<MessageResponse> {
    return apiRequest<MessageResponse>("/auth/reset-password", {
      method: "POST",
      body: { token, new_password },
    });
  },

  getEmailPreferences(): Promise<EmailPreferences> {
    return apiRequest<EmailPreferences>("/users/me/email-preferences");
  },

  updateEmailPreferences(
    payload: Partial<EmailPreferences>
  ): Promise<EmailPreferences> {
    return apiRequest<EmailPreferences>("/users/me/email-preferences", {
      method: "PATCH",
      body: payload,
    });
  },
};
