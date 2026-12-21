import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../app/App";
import { THEME_STORAGE_KEY } from "../app/ThemeContext";
import { ApiError } from "../services/apiClient";
import { authApi } from "../services/authApi";
import { dashboardApi } from "../services/dashboardApi";
import { eventApi } from "../services/eventApi";
import { notificationApi } from "../services/notificationApi";
import { projectApi } from "../services/projectApi";
import { tokenStorage } from "../services/tokenStorage";
import { workspaceApi } from "../services/workspaceApi";
import type { AuthResponse, User, Workspace } from "../types/api";

const ALEX: User = {
  id: "user-1",
  full_name: "Alex Rivera",
  email: "alex@example.com",
  is_active: true,
  is_email_verified: true,
  created_at: "2026-12-04T00:00:00Z",
};

const ALEX_WORKSPACE: Workspace = {
  id: "ws-1",
  name: "Alex Desk",
  owner_id: "user-1",
  role: "owner",
  member_count: 1,
  created_at: "2026-12-04T00:00:00Z",
};

type GoogleCallback = (response: {
  credential?: string;
  select_by?: string;
}) => void;

function stubShellApis() {
  vi.spyOn(workspaceApi, "list").mockResolvedValue([ALEX_WORKSPACE]);
  vi.spyOn(projectApi, "list").mockResolvedValue({
    items: [],
    total: 0,
    page: 1,
    page_size: 100,
    total_pages: 1,
  });
  vi.spyOn(eventApi, "list").mockResolvedValue({
    items: [],
    total: 0,
    page: 1,
    page_size: 100,
    total_pages: 1,
  });
  vi.spyOn(dashboardApi, "getSummary").mockResolvedValue({
    workspace_id: "ws-1",
    counts: {
      total: 0,
      todo: 0,
      in_progress: 0,
      blocked: 0,
      completed: 0,
      overdue: 0,
    },
    upcoming_deadlines: [],
    active_projects: [],
    upcoming_events: [],
  });
  vi.spyOn(notificationApi, "list").mockResolvedValue({
    items: [],
    unread_count: 0,
    total: 0,
    page: 1,
    page_size: 5,
    total_pages: 1,
  });
}

function installMockGoogle() {
  let callback: GoogleCallback | null = null;
  const idApi = {
    initialize: vi.fn((config: { callback: GoogleCallback }) => {
      callback = config.callback;
    }),
    renderButton: vi.fn(
      (parent: HTMLElement, options?: { text?: string }) => {
        const label =
          options?.text === "signup_with"
            ? "Sign up with Google"
            : options?.text === "signin_with"
              ? "Sign in with Google"
              : "Continue with Google";
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        button.setAttribute("aria-label", label);
        button.addEventListener("click", () => {
          callback?.({ credential: "id-token-123", select_by: "user" });
        });
        parent.replaceChildren(button);
      }
    ),
  };

  Object.defineProperty(window, "google", {
    value: { accounts: { id: idApi } },
    configurable: true,
    writable: true,
  });

  return {
    idApi,
    getCallback: () => callback,
  };
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="route-probe">{location.pathname}</div>;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
      <LocationProbe />
    </MemoryRouter>
  );
}

function renderLogin() {
  return renderAt("/login");
}

describe("Google Sign-In", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "test-google-client-id");
    localStorage.clear();
    sessionStorage.clear();
    tokenStorage.clear();
    document.getElementById("google-identity-services")?.remove();
    delete window.google;
    vi.spyOn(authApi, "refresh").mockRejectedValue(
      new ApiError(401, "No active session.")
    );
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    delete window.google;
    document.getElementById("google-identity-services")?.remove();
  });

  it("shows the official Google button and redirects to the dashboard on success", async () => {
    const googleLoginSpy = vi
      .spyOn(authApi, "googleLogin")
      .mockResolvedValue({
        access_token: "google-access-token",
        token_type: "bearer",
        user: ALEX,
      });
    stubShellApis();
    const { getCallback, idApi } = installMockGoogle();

    renderLogin();

    const googleButton = await screen.findByRole("button", {
      name: /Sign in with Google/i,
    });
    expect(googleButton).toBeInTheDocument();
    expect(idApi.renderButton).toHaveBeenLastCalledWith(
      expect.any(HTMLElement),
      expect.objectContaining({ text: "signin_with" })
    );
    expect(
      screen.getByRole("button", { name: /Log In/i })
    ).toBeInTheDocument();

    await act(async () => {
      getCallback()?.({ credential: "id-token-123" });
    });

    await waitFor(() => {
      expect(googleLoginSpy).toHaveBeenCalledWith("id-token-123");
    });
    expect(await screen.findByText(/Welcome, Alex/i)).toBeInTheDocument();
    expect(screen.getByTestId("route-probe")).toHaveTextContent(
      "/app/dashboard"
    );
    expect(tokenStorage.get()).toBe("google-access-token");
  });

  it("shows a loading state and prevents duplicate Google submissions", async () => {
    let resolveLogin!: (value: AuthResponse) => void;
    const pendingLogin = new Promise<AuthResponse>((resolve) => {
      resolveLogin = resolve;
    });
    const googleLoginSpy = vi
      .spyOn(authApi, "googleLogin")
      .mockReturnValue(pendingLogin);
    stubShellApis();
    installMockGoogle();

    renderLogin();

    const googleButton = await screen.findByRole("button", {
      name: /Sign in with Google/i,
    });

    await act(async () => {
      fireEvent.click(googleButton);
      fireEvent.click(googleButton);
    });

    expect(googleLoginSpy).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByText(/Signing you in with Google/i)
    ).toBeInTheDocument();

    await act(async () => {
      resolveLogin({
        access_token: "google-access-token",
        token_type: "bearer",
        user: ALEX,
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("route-probe")).toHaveTextContent(
        "/app/dashboard"
      );
    });
  });

  it("shows a clear error and stays on login when the backend rejects Google", async () => {
    vi.spyOn(authApi, "googleLogin").mockRejectedValue(
      new ApiError(
        409,
        "An account with this email already exists. Sign in with your password, then link Google sign-in from your profile."
      )
    );
    installMockGoogle();

    renderLogin();

    const googleButton = await screen.findByRole("button", {
      name: /Sign in with Google/i,
    });
    await act(async () => {
      fireEvent.click(googleButton);
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /already exists/i
    );
    expect(screen.getByTestId("route-probe")).toHaveTextContent("/login");
    expect(
      screen.queryByText(/Signing you in with Google/i)
    ).not.toBeInTheDocument();
  });

  it("handles a cancelled Google account chooser without calling the backend", async () => {
    const googleLoginSpy = vi.spyOn(authApi, "googleLogin");
    const { getCallback } = installMockGoogle();

    renderLogin();
    await screen.findByRole("button", { name: /Sign in with Google/i });

    await act(async () => {
      getCallback()?.({});
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(/cancelled/i);
    expect(googleLoginSpy).not.toHaveBeenCalled();
  });

  it("offers Sign up with Google on the create account page", async () => {
    const googleLoginSpy = vi
      .spyOn(authApi, "googleLogin")
      .mockResolvedValue({
        access_token: "google-access-token",
        token_type: "bearer",
        user: ALEX,
      });
    stubShellApis();
    const { idApi } = installMockGoogle();

    renderAt("/register");

    expect(
      await screen.findByRole("heading", { name: /Create your account/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Create Account/i })
    ).toBeInTheDocument();
    const googleButton = await screen.findByRole("button", {
      name: /Sign up with Google/i,
    });
    expect(idApi.renderButton).toHaveBeenLastCalledWith(
      expect.any(HTMLElement),
      expect.objectContaining({ text: "signup_with" })
    );

    await act(async () => {
      fireEvent.click(googleButton);
    });

    await waitFor(() => {
      expect(googleLoginSpy).toHaveBeenCalledWith("id-token-123");
    });
    expect(await screen.findByText(/Welcome, Alex/i)).toBeInTheDocument();
    expect(screen.getByTestId("route-probe")).toHaveTextContent(
      "/app/dashboard"
    );
  });

  it("does not show a Google button on the landing page", async () => {
    installMockGoogle();

    renderAt("/");

    expect(
      await screen.findByText(/Organize tasks, projects, events, and notes/i)
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Google/i })
    ).not.toBeInTheDocument();
  });

  it("matches the Google button theme to dark and light modes", async () => {
    localStorage.setItem(THEME_STORAGE_KEY, "dark");
    const { idApi } = installMockGoogle();

    renderLogin();

    await screen.findByRole("button", { name: /Sign in with Google/i });
    expect(idApi.renderButton).toHaveBeenLastCalledWith(
      expect.any(HTMLElement),
      expect.objectContaining({ theme: "filled_black" })
    );

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: /Switch to light mode/i })
      );
    });

    await waitFor(() => {
      expect(idApi.renderButton).toHaveBeenLastCalledWith(
        expect.any(HTMLElement),
        expect.objectContaining({ theme: "outline" })
      );
    });
  });

  it("shows an error when Google Identity Services fails to load", async () => {
    renderLogin();
    await screen.findByRole("heading", { name: /Welcome back/i });

    const script = document.getElementById(
      "google-identity-services"
    ) as HTMLScriptElement | null;
    expect(script).not.toBeNull();
    await act(async () => {
      fireEvent.error(script as HTMLScriptElement);
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Google Sign-In is unavailable/i
    );
  });

  it("keeps email/password login available when no Google client ID is configured", async () => {
    vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "");

    renderLogin();

    expect(
      await screen.findByRole("heading", { name: /Welcome back/i })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Sign in with Google/i })
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Email/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Password/i)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Log In/i })
    ).toBeInTheDocument();
  });
});
