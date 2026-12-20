import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../app/App";
import { AuthProvider, useAuth } from "../app/AuthContext";
import { WorkspaceProvider, useWorkspace } from "../app/WorkspaceContext";
import { ApiError, apiRequest, runSingleFlightRefresh, setRefreshHandler, setUnauthorizedListener } from "../services/apiClient";
import { authApi } from "../services/authApi";
import { dashboardApi } from "../services/dashboardApi";
import { eventApi } from "../services/eventApi";
import { notificationApi } from "../services/notificationApi";
import { projectApi } from "../services/projectApi";
import { tokenStorage } from "../services/tokenStorage";
import { workspaceApi } from "../services/workspaceApi";
import type { AuthResponse, User, Workspace } from "../types/api";

function makeJwtWithExp(expUnixSeconds: number): string {
  const header = btoa(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = btoa(JSON.stringify({ sub: "user-1", exp: expUnixSeconds }));
  return `${header}.${payload}.signature`;
}

const ALEX: User = {
  id: "user-1",
  full_name: "Alex Rivera",
  email: "alex@example.com",
  is_active: true,
  is_email_verified: true,
  created_at: "2026-12-04T00:00:00Z",
};

const BLAKE: User = {
  id: "user-2",
  full_name: "Blake Chen",
  email: "blake@example.com",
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

const BLAKE_WORKSPACE: Workspace = {
  id: "ws-2",
  name: "Blake Desk",
  owner_id: "user-2",
  role: "owner",
  member_count: 1,
  created_at: "2026-12-04T00:00:00Z",
};

function authResponse(user: User, token: string): AuthResponse {
  return { access_token: token, token_type: "bearer", user };
}

function stubShellApis() {
  vi.spyOn(workspaceApi, "list").mockResolvedValue([ALEX_WORKSPACE]);
  vi.spyOn(workspaceApi, "listMembers").mockResolvedValue([]);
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

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="route-probe">{location.pathname}</div>;
}

describe("Silent automatic JWT refresh", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    tokenStorage.clear();
    setUnauthorizedListener(null);
    setRefreshHandler(null);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("keeps an open Create Task form, its data, and the current route across a routine token refresh", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const nowSec = Math.floor(Date.now() / 1000);
    const token1 = makeJwtWithExp(nowSec + 300);
    const token2 = makeJwtWithExp(nowSec + 600);

    const refreshSpy = vi
      .spyOn(authApi, "refresh")
      .mockResolvedValueOnce(authResponse(ALEX, token1))
      .mockResolvedValueOnce(authResponse({ ...ALEX }, token2));
    stubShellApis();

    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

    render(
      <MemoryRouter initialEntries={["/app/dashboard"]}>
        <App />
        <LocationProbe />
      </MemoryRouter>
    );

    expect(await screen.findByText(/Welcome, Alex/i)).toBeInTheDocument();
    expect(refreshSpy).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: /Create Task/i }));
    const titleInput = await screen.findByLabelText(/Title/i);
    const descriptionInput = screen.getByLabelText(/Description/i);
    const dueInput = screen.getByLabelText(/Due Date/i);

    await user.type(titleInput, "Prepare release notes");
    await user.type(descriptionInput, "Draft the 1.0 announcement");
    fireEvent.change(dueInput, { target: { value: "2026-12-20T09:00" } });

    const workspaceListSpy = vi.mocked(workspaceApi.list);
    const notificationListSpy = vi.mocked(notificationApi.list);
    const workspaceCallsBefore = workspaceListSpy.mock.calls.length;
    const notificationCallsBefore = notificationListSpy.mock.calls.length;

    // 4 minutes pass -> proactive refresh fires.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(240_000);
    });

    expect(refreshSpy).toHaveBeenCalledTimes(2);
    expect(tokenStorage.get()).toBe(token2);

    // No full-screen loading state replaced the page.
    expect(screen.queryByText(/Loading workspace/i)).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Create Task" })).toBeInTheDocument();

    // Form values are intact.
    expect(screen.getByLabelText(/Title/i)).toHaveValue("Prepare release notes");
    expect(screen.getByLabelText(/Description/i)).toHaveValue(
      "Draft the 1.0 announcement"
    );
    expect(screen.getByLabelText(/Due Date/i)).toHaveValue("2026-12-20T09:00");

    // Route did not change.
    expect(screen.getByTestId("route-probe")).toHaveTextContent("/app/dashboard");

    // No extra workspace fetches from the refresh. Notification polling runs
    // independently every 20 seconds, so it adds polls over the 4 minutes.
    expect(workspaceListSpy.mock.calls.length).toBe(workspaceCallsBefore);
    expect(notificationListSpy.mock.calls.length).toBeGreaterThan(
      notificationCallsBefore
    );
  });

  it("keeps the user reference stable and does not refetch workspaces on routine refresh", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const token1 = makeJwtWithExp(nowSec + 300);
    const token2 = makeJwtWithExp(nowSec + 600);

    const refreshSpy = vi
      .spyOn(authApi, "refresh")
      .mockResolvedValueOnce(authResponse(ALEX, token1))
      .mockResolvedValueOnce(authResponse({ ...ALEX }, token2));
    const workspaceListSpy = vi.spyOn(workspaceApi, "list").mockResolvedValue([ALEX_WORKSPACE]);

    const userRefs: Array<User | null> = [];
    const workspaceLoadingStates: boolean[] = [];

    function Probe() {
      const { user } = useAuth();
      const { workspaces, isLoading } = useWorkspace();
      userRefs.push(user);
      workspaceLoadingStates.push(isLoading);
      return (
        <div>
          <div data-testid="probe-email">{user?.email ?? "none"}</div>
          <div data-testid="probe-workspaces">
            {workspaces.map((ws) => ws.name).join(",")}
          </div>
        </div>
      );
    }

    render(
      <AuthProvider>
        <WorkspaceProvider>
          <Probe />
        </WorkspaceProvider>
      </AuthProvider>
    );

    expect(await screen.findByText("alex@example.com")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId("probe-workspaces")).toHaveTextContent("Alex Desk");
    });
    expect(workspaceListSpy).toHaveBeenCalledTimes(1);
    const refBeforeRefresh = userRefs[userRefs.length - 1];
    const loadingSnapshotsBeforeRefresh = workspaceLoadingStates.length;

    await act(async () => {
      await runSingleFlightRefresh();
    });

    expect(refreshSpy).toHaveBeenCalledTimes(2);
    expect(tokenStorage.get()).toBe(token2);
    expect(workspaceListSpy).toHaveBeenCalledTimes(1);
    expect(userRefs[userRefs.length - 1]).toBe(refBeforeRefresh);
    expect(
      workspaceLoadingStates.slice(loadingSnapshotsBeforeRefresh).includes(true)
    ).toBe(false);
  });

  it("clears auth state on logout and loads the new user's workspaces after an account switch", async () => {
    vi.spyOn(authApi, "refresh").mockRejectedValue(
      new ApiError(401, "No active session.")
    );
    vi.spyOn(authApi, "logout").mockResolvedValue(undefined);
    const loginSpy = vi
      .spyOn(authApi, "login")
      .mockResolvedValueOnce(authResponse(ALEX, "token-alex"))
      .mockResolvedValueOnce(authResponse(BLAKE, "token-blake"));
    const workspaceListSpy = vi
      .spyOn(workspaceApi, "list")
      .mockResolvedValueOnce([ALEX_WORKSPACE])
      .mockResolvedValueOnce([BLAKE_WORKSPACE]);

    function Harness() {
      const { user, login, logout, isLoading } = useAuth();
      const { workspaces, isLoading: wsLoading } = useWorkspace();
      if (isLoading) return <div>auth-loading</div>;
      return (
        <div>
          <div data-testid="email">{user?.email ?? "none"}</div>
          <div data-testid="workspaces">
            {workspaces.map((ws) => ws.name).join(",")}
          </div>
          <div data-testid="ws-loading">{String(wsLoading)}</div>
          <button
            type="button"
            onClick={() =>
              void login({ email: "alex@example.com", password: "Secret123!" })
            }
          >
            login-alex
          </button>
          <button
            type="button"
            onClick={() =>
              void login({ email: "blake@example.com", password: "Secret123!" })
            }
          >
            login-blake
          </button>
          <button type="button" onClick={() => void logout()}>
            logout
          </button>
        </div>
      );
    }

    const user = userEvent.setup();

    render(
      <AuthProvider>
        <WorkspaceProvider>
          <Harness />
        </WorkspaceProvider>
      </AuthProvider>
    );

    expect(await screen.findByTestId("email")).toHaveTextContent("none");

    await user.click(screen.getByRole("button", { name: "login-alex" }));
    await waitFor(() => {
      expect(screen.getByTestId("email")).toHaveTextContent("alex@example.com");
      expect(screen.getByTestId("workspaces")).toHaveTextContent("Alex Desk");
    });
    expect(tokenStorage.get()).toBe("token-alex");
    expect(workspaceListSpy).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "logout" }));
    await waitFor(() => {
      expect(screen.getByTestId("email")).toHaveTextContent("none");
      expect(screen.getByTestId("workspaces")).toHaveTextContent("");
    });
    expect(tokenStorage.get()).toBeNull();

    await user.click(screen.getByRole("button", { name: "login-blake" }));
    await waitFor(() => {
      expect(screen.getByTestId("email")).toHaveTextContent("blake@example.com");
      expect(screen.getByTestId("workspaces")).toHaveTextContent("Blake Desk");
    });
    expect(loginSpy).toHaveBeenCalledTimes(2);
    expect(workspaceListSpy).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("ws-loading")).toHaveTextContent("false");
  });

  it("follows the existing session-expiration behaviour when refresh fails", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const nowSec = Math.floor(Date.now() / 1000);
    const token1 = makeJwtWithExp(nowSec + 300);

    const refreshSpy = vi
      .spyOn(authApi, "refresh")
      .mockResolvedValueOnce(authResponse(ALEX, token1))
      .mockRejectedValueOnce(new ApiError(401, "Refresh token expired."));
    stubShellApis();

    render(
      <MemoryRouter initialEntries={["/app/dashboard"]}>
        <App />
        <LocationProbe />
      </MemoryRouter>
    );

    expect(await screen.findByText(/Welcome, Alex/i)).toBeInTheDocument();
    expect(refreshSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(240_000);
    });

    expect(refreshSpy).toHaveBeenCalledTimes(2);
    expect(tokenStorage.get()).toBeNull();
    expect(await screen.findByText(/Welcome back/i)).toBeInTheDocument();
    expect(screen.getByTestId("route-probe")).toHaveTextContent("/login");
  });

  it("shares one in-flight refresh across concurrent API requests", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const token1 = makeJwtWithExp(nowSec + 300);
    const token2 = makeJwtWithExp(nowSec + 600);

    const refreshSpy = vi
      .spyOn(authApi, "refresh")
      .mockResolvedValueOnce(authResponse(ALEX, token1));
    vi.spyOn(workspaceApi, "list").mockResolvedValue([ALEX_WORKSPACE]);

    function Probe() {
      const { user } = useAuth();
      return <div>{user?.email ?? "none"}</div>;
    }

    render(
      <AuthProvider>
        <WorkspaceProvider>
          <Probe />
        </WorkspaceProvider>
      </AuthProvider>
    );

    expect(await screen.findByText("alex@example.com")).toBeInTheDocument();

    refreshSpy.mockImplementationOnce(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      return authResponse({ ...ALEX }, token2);
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const authHeader = (init?.headers as Record<string, string> | undefined)?.[
        "Authorization"
      ];
      if (authHeader === `Bearer ${token2}`) {
        return new Response(JSON.stringify({ ok: url }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ detail: "Expired" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const [resA, resB] = await Promise.all([
      apiRequest<{ ok: string }>("/tasks?workspace_id=ws-1"),
      apiRequest<{ ok: string }>("/workspaces"),
    ]);

    expect(refreshSpy).toHaveBeenCalledTimes(2);
    expect(tokenStorage.get()).toBe(token2);
    expect(resA.ok).toContain("/tasks");
    expect(resB.ok).toContain("/workspaces");
  });
});
