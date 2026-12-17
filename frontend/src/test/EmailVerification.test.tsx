import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../app/App";
import { ApiError } from "../services/apiClient";
import { authApi } from "../services/authApi";
import { tokenStorage } from "../services/tokenStorage";

vi.mock("../services/authApi", () => ({
  authApi: {
    getMe: vi.fn(),
    login: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
    refresh: vi.fn(),
    updateMe: vi.fn(),
    verifyEmail: vi.fn(),
    resendVerification: vi.fn(),
    forgotPassword: vi.fn(),
    resetPassword: vi.fn(),
  },
}));

describe("Email Verification Frontend Flows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tokenStorage.clear();
    vi.mocked(authApi.refresh).mockRejectedValue(
      new ApiError(401, "No active session.")
    );
  });

  it("shows verification instructions after registration and allows resending", async () => {
    vi.mocked(authApi.register).mockResolvedValueOnce({
      verification_required: true,
      message: "Account created. Please check your email to verify your address.",
      user: {
        id: "u-1",
        full_name: "Alex Rivera",
        email: "alex@example.com",
        is_active: true,
        is_email_verified: false,
        created_at: "2026-12-15T00:00:00Z",
      },
    });
    vi.mocked(authApi.resendVerification).mockResolvedValueOnce({
      message: "If an unverified account matches this email, a verification link has been sent.",
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/register"]}>
        <App />
      </MemoryRouter>
    );

    await user.type(await screen.findByLabelText("Full Name"), "Alex Rivera");
    await user.type(screen.getByLabelText("Email"), "alex@example.com");
    await user.type(screen.getByLabelText("Password"), "StrongPass123!");
    await user.type(screen.getByLabelText("Confirm Password"), "StrongPass123!");
    await user.click(screen.getByRole("button", { name: "Create Account" }));

    expect(await screen.findByRole("heading", { name: /Verify your email/i })).toBeInTheDocument();
    expect(screen.getByText(/alex@example.com/i)).toBeInTheDocument();
    expect(tokenStorage.get()).toBeNull();

    await user.click(screen.getByRole("button", { name: /Resend Verification Email/i }));
    await waitFor(() => {
      expect(authApi.resendVerification).toHaveBeenCalledWith("alex@example.com");
    });
  });

  it("offers resend verification when login fails with 403 Email verification required", async () => {
    vi.mocked(authApi.login).mockRejectedValueOnce(
      new ApiError(403, "Email verification required.")
    );
    vi.mocked(authApi.resendVerification).mockResolvedValueOnce({
      message: "Verification email sent.",
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/login"]}>
        <App />
      </MemoryRouter>
    );

    await user.type(await screen.findByLabelText("Email"), "unverified@example.com");
    await user.type(screen.getByLabelText("Password"), "StrongPass123!");
    await user.click(screen.getByRole("button", { name: "Log In" }));

    expect(await screen.findByText(/Email verification required/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Resend Verification Email/i }));
    await waitFor(() => {
      expect(authApi.resendVerification).toHaveBeenCalledWith("unverified@example.com");
    });
    expect(await screen.findByText(/Verification email sent/i)).toBeInTheDocument();
  });

  it("verifies token on /verify-email and handles invalid links with resend form", async () => {
    vi.mocked(authApi.verifyEmail).mockResolvedValueOnce({
      message: "Email verified successfully. You can now log in.",
    });

    const { unmount } = render(
      <MemoryRouter initialEntries={["/verify-email?token=valid_tok_1234567890"]}>
        <App />
      </MemoryRouter>
    );

    expect(
      await screen.findByText(/Email verified successfully/i)
    ).toBeInTheDocument();
    expect(authApi.verifyEmail).toHaveBeenCalledWith("valid_tok_1234567890");
    unmount();

    vi.mocked(authApi.verifyEmail).mockRejectedValueOnce(
      new ApiError(400, "This verification link has expired.")
    );
    render(
      <MemoryRouter initialEntries={["/verify-email?token=expired_tok_123456789"]}>
        <App />
      </MemoryRouter>
    );

    expect(
      await screen.findByText(/This verification link has expired/i)
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Resend Verification Email/i })
    ).toBeInTheDocument();
  });

  it("supports forgot password and reset password routes", async () => {
    vi.mocked(authApi.forgotPassword).mockResolvedValueOnce({
      message: "If an active account matches this email, a password reset link has been sent.",
    });
    vi.mocked(authApi.resetPassword).mockResolvedValueOnce({
      message: "Your password has been reset. You can now log in with your new password.",
    });

    const user = userEvent.setup();
    const { unmount } = render(
      <MemoryRouter initialEntries={["/login"]}>
        <App />
      </MemoryRouter>
    );

    await user.click(await screen.findByRole("link", { name: /Forgot Password\?/i }));
    expect(
      await screen.findByRole("heading", { name: /Reset your password/i })
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText("Email"), "alex@example.com");
    await user.click(screen.getByRole("button", { name: /Send Reset Link/i }));
    await waitFor(() => {
      expect(authApi.forgotPassword).toHaveBeenCalledWith("alex@example.com");
    });
    expect(
      await screen.findByText(/a password reset link has been sent/i)
    ).toBeInTheDocument();
    unmount();

    render(
      <MemoryRouter initialEntries={["/reset-password?token=reset_tok_1234567890"]}>
        <App />
      </MemoryRouter>
    );

    await user.type(await screen.findByLabelText("New Password"), "NewStrongPass123!");
    await user.type(screen.getByLabelText("Confirm New Password"), "NewStrongPass123!");
    await user.click(screen.getByRole("button", { name: /Reset Password/i }));
    await waitFor(() => {
      expect(authApi.resetPassword).toHaveBeenCalledWith(
        "reset_tok_1234567890",
        "NewStrongPass123!"
      );
    });
    expect(
      await screen.findByText(/Your password has been reset/i)
    ).toBeInTheDocument();
  });
});
