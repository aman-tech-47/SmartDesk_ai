import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../app/App";
import { AuthProvider, useAuth } from "../app/AuthContext";
import {
  ApiError,
  apiRequest,
  runSingleFlightRefresh,
  setRefreshHandler,
  setUnauthorizedListener,
} from "../services/apiClient";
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
  const payload = btoa(
    JSON.stringify({ sub: "user-1", exp: expUnixSeconds })
  );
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

const ALEX_WORKSPACE: Workspace = {
  id: "ws-1",
  name: "Alex Desk",
  owner_id: "user-1",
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

function AuthProbe() {
  const { user, isLoading, isReconnecting } = useAuth();
  return (
    <div>
      <div data-testid="auth-email">{user?.email ?? "none"}</div>
      <div data-testid="auth-loading">{String(isLoading)}</div>
      <div data-testid="auth-reconnecting">{String(isReconnecting)}</div>
    </div>
  );
}

function renderProvider() {
  return render(
    <AuthProvider>
      <AuthProbe />
    </AuthProvider>
  );
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="route-probe">{location.pathname}</div>;
}

function renderApp(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
      <LocationProbe />
    </MemoryRouter>
  );
}

async function settle() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

let visibilityState: DocumentVisibilityState = "visible";
const originalVisibilityDescriptor = Object.getOwnPropertyDescriptor(
  document,
  "visibilityState"
);

function setVisibility(next: DocumentVisibilityState) {
  visibilityState = next;
  document.dispatchEvent(new Event("visibilitychange"));
}

describe("Auth refresh network failure resilience", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    tokenStorage.clear();
    setUnauthorizedListener(null);
    setRefreshHandler(null);
    visibilityState = "visible";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visibilityState,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    if (originalVisibilityDescriptor) {
      Object.defineProperty(
        document,
        "visibilityState",
        originalVisibilityDescriptor
      );
    }
  });

  it("handles a DNS failure during startup without redirecting to login", async () => {
    const fetchMock = vi.fn().mockRejectedValue(
      new TypeError("Failed to fetch: net::ERR_NAME_NOT_RESOLVED")
    );
    vi.stubGlobal("fetch", fetchMock);

    renderApp("/app/dashboard");

    expect(
      await screen.findByText(/Connection problem\. Reconnecting/i)
    ).toBeInTheDocument();
    expect(screen.queryByText(/Welcome back/i)).not.toBeInTheDocument();
    expect(screen.getByTestId("route-probe")).toHaveTextContent(
      "/app/dashboard"
    );
    expect(tokenStorage.get()).toBeNull();
  });

  it("keeps a stored token and shows a recoverable state when startup restoration is offline", async () => {
    tokenStorage.set("stored-token");
    const getMeSpy = vi
      .spyOn(authApi, "getMe")
      .mockRejectedValue(new TypeError("Failed to fetch"));
    const refreshSpy = vi
      .spyOn(authApi, "refresh")
      .mockResolvedValue(authResponse(ALEX, "fresh-token"));

    stubShellApis();
    renderApp("/app/dashboard");

    expect(
      await screen.findByText(/Connection problem\. Reconnecting/i)
    ).toBeInTheDocument();
    expect(screen.queryByText(/Welcome back/i)).not.toBeInTheDocument();
    expect(screen.getByTestId("route-probe")).toHaveTextContent(
      "/app/dashboard"
    );
    expect(tokenStorage.get()).toBe("stored-token");
    expect(getMeSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });

    expect(await screen.findByText(/Welcome, Alex/i)).toBeInTheDocument();
    expect(screen.getByTestId("route-probe")).toHaveTextContent(
      "/app/dashboard"
    );
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(tokenStorage.get()).toBe("fresh-token");
  });

  it("resumes refresh on the online event after a startup failure", async () => {
    vi.useFakeTimers();
    tokenStorage.set("stored-token");
    vi.spyOn(authApi, "getMe").mockRejectedValueOnce(
      new TypeError("Failed to fetch")
    );
    const refreshSpy = vi
      .spyOn(authApi, "refresh")
      .mockResolvedValueOnce(authResponse(ALEX, "fresh-token"));

    renderProvider();
    await settle();

    expect(screen.getByTestId("auth-email")).toHaveTextContent("none");
    expect(screen.getByTestId("auth-reconnecting")).toHaveTextContent("true");
    expect(tokenStorage.get()).toBe("stored-token");

    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await settle();

    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("auth-email")).toHaveTextContent(
      "alex@example.com"
    );
    expect(screen.getByTestId("auth-reconnecting")).toHaveTextContent("false");
    expect(tokenStorage.get()).toBe("fresh-token");
  });

  it("keeps the user and token when the network disconnects during proactive refresh", async () => {
    vi.useFakeTimers();
    const nowSec = Math.floor(Date.now() / 1000);
    const token1 = makeJwtWithExp(nowSec + 300);
    const token2 = makeJwtWithExp(nowSec + 900);

    const refreshSpy = vi
      .spyOn(authApi, "refresh")
      .mockResolvedValueOnce(authResponse(ALEX, token1))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(authResponse(ALEX, token2));

    renderProvider();
    await settle();
    expect(screen.getByTestId("auth-email")).toHaveTextContent(
      "alex@example.com"
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(240_000);
    });
    await settle();

    expect(refreshSpy).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("auth-email")).toHaveTextContent(
      "alex@example.com"
    );
    expect(screen.getByTestId("auth-reconnecting")).toHaveTextContent("true");
    expect(tokenStorage.get()).toBe(token1);

    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await settle();

    expect(refreshSpy).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId("auth-email")).toHaveTextContent(
      "alex@example.com"
    );
    expect(screen.getByTestId("auth-reconnecting")).toHaveTextContent("false");
    expect(tokenStorage.get()).toBe(token2);
  });

  it("keeps the current route and unsaved form data across a temporary failure and successful retry", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const nowSec = Math.floor(Date.now() / 1000);
    const token1 = makeJwtWithExp(nowSec + 300);
    const token2 = makeJwtWithExp(nowSec + 600);

    const refreshSpy = vi
      .spyOn(authApi, "refresh")
      .mockResolvedValueOnce(authResponse(ALEX, token1))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(authResponse(ALEX, token2));
    stubShellApis();

    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderApp("/app/dashboard");

    expect(await screen.findByText(/Welcome, Alex/i)).toBeInTheDocument();
    const createTaskButtons = await screen.findAllByRole("button", {
      name: /Create Task/i,
    });
    const createTaskButton = createTaskButtons[0];
    if (!createTaskButton) throw new Error("Create Task button not found");
    await user.click(createTaskButton);
    await user.type(await screen.findByLabelText(/Title/i), "Offline draft task");
    await user.type(
      screen.getByLabelText(/Description/i),
      "Keep this draft"
    );

    const workspaceListSpy = vi.mocked(workspaceApi.list);
    const workspaceCallsBefore = workspaceListSpy.mock.calls.length;

    await act(async () => {
      await vi.advanceTimersByTimeAsync(240_000);
    });

    expect(refreshSpy).toHaveBeenCalledTimes(2);
    expect(tokenStorage.get()).toBe(token1);
    expect(screen.getByTestId("route-probe")).toHaveTextContent(
      "/app/dashboard"
    );
    expect(
      screen.getByRole("dialog", { name: "Create Task" })
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Title/i)).toHaveValue("Offline draft task");
    expect(screen.getByLabelText(/Description/i)).toHaveValue(
      "Keep this draft"
    );

    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => {
      expect(tokenStorage.get()).toBe(token2);
    });

    expect(refreshSpy).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId("route-probe")).toHaveTextContent(
      "/app/dashboard"
    );
    expect(
      screen.getByRole("dialog", { name: "Create Task" })
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Title/i)).toHaveValue("Offline draft task");
    expect(screen.getByLabelText(/Description/i)).toHaveValue(
      "Keep this draft"
    );
    expect(screen.queryByText(/Loading workspace/i)).not.toBeInTheDocument();
    expect(workspaceListSpy.mock.calls.length).toBe(workspaceCallsBefore);
  });

  it("keeps the session when the network disconnects during a reactive 401 refresh", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const token1 = makeJwtWithExp(nowSec + 300);

    const refreshSpy = vi
      .spyOn(authApi, "refresh")
      .mockResolvedValueOnce(authResponse(ALEX, token1))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ detail: "Expired" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    renderProvider();
    await waitFor(() => {
      expect(screen.getByTestId("auth-email")).toHaveTextContent(
        "alex@example.com"
      );
    });

    await act(async () => {
      await expect(apiRequest("/tasks?workspace_id=ws-1")).rejects.toThrow(
        /Connection problem/i
      );
    });

    expect(refreshSpy).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("auth-email")).toHaveTextContent(
      "alex@example.com"
    );
    expect(screen.getByTestId("auth-reconnecting")).toHaveTextContent("true");
    expect(tokenStorage.get()).toBe(token1);
  });

  it.each([502, 503])(
    "treats HTTP %i from the refresh endpoint as a temporary failure",
    async (status) => {
      tokenStorage.set("stored-token");
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ detail: "Unavailable" }), {
          status,
          headers: { "Content-Type": "application/json" },
        })
      );
      vi.stubGlobal("fetch", fetchMock);

      const result = await runSingleFlightRefresh();

      expect(result).toEqual({ status: "TEMPORARY_FAILURE" });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(tokenStorage.get()).toBe("stored-token");
    }
  );

  it.each([401, 403])(
    "treats HTTP %i from the refresh endpoint as an invalid session",
    async (status) => {
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ detail: "Rejected" }), {
          status,
          headers: { "Content-Type": "application/json" },
        })
      );
      vi.stubGlobal("fetch", fetchMock);

      const result = await runSingleFlightRefresh();

      expect(result).toEqual({ status: "INVALID_SESSION" });
    }
  );

  it("logs out when the refresh token is expired on startup", async () => {
    vi.spyOn(authApi, "refresh").mockRejectedValue(
      new ApiError(401, "Refresh token expired.")
    );

    renderApp("/app/dashboard");

    expect(await screen.findByText(/Welcome back/i)).toBeInTheDocument();
    expect(screen.getByTestId("route-probe")).toHaveTextContent("/login");
    expect(tokenStorage.get()).toBeNull();
  });

  it("logs out when the refresh token is revoked during proactive refresh", async () => {
    vi.useFakeTimers();
    const nowSec = Math.floor(Date.now() / 1000);
    const token1 = makeJwtWithExp(nowSec + 300);

    const refreshSpy = vi
      .spyOn(authApi, "refresh")
      .mockResolvedValueOnce(authResponse(ALEX, token1))
      .mockRejectedValue(new ApiError(401, "Session revoked."));

    renderProvider();
    await settle();
    expect(screen.getByTestId("auth-email")).toHaveTextContent(
      "alex@example.com"
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(240_000);
    });
    await settle();

    expect(refreshSpy).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("auth-email")).toHaveTextContent("none");
    expect(screen.getByTestId("auth-reconnecting")).toHaveTextContent("false");
    expect(tokenStorage.get()).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    await settle();
    expect(refreshSpy).toHaveBeenCalledTimes(2);
  });

  it("shares one refresh between startup, online, and simultaneous refresh calls", async () => {
    const token = makeJwtWithExp(Math.floor(Date.now() / 1000) + 300);
    let resolveRefresh!: (value: AuthResponse) => void;
    const refreshPromise = new Promise<AuthResponse>((resolve) => {
      resolveRefresh = resolve;
    });
    const refreshSpy = vi
      .spyOn(authApi, "refresh")
      .mockReturnValue(refreshPromise);

    renderProvider();
    await waitFor(() => {
      expect(refreshSpy).toHaveBeenCalledTimes(1);
    });

    let results: Awaited<ReturnType<typeof runSingleFlightRefresh>>[] = [];
    const all = Promise.all([
      runSingleFlightRefresh(),
      runSingleFlightRefresh(),
      runSingleFlightRefresh(),
    ]);

    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await Promise.resolve();
    });
    expect(refreshSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveRefresh(authResponse(ALEX, token));
      results = await all;
    });

    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(results).toHaveLength(3);
    expect(results.every((result) => result.status === "SUCCESS")).toBe(true);
    expect(tokenStorage.get()).toBe(token);
    expect(screen.getByTestId("auth-email")).toHaveTextContent(
      "alex@example.com"
    );
  });

  it("rechecks refresh when a background tab becomes visible after connectivity returns", async () => {
    vi.useFakeTimers();
    const nowSec = Math.floor(Date.now() / 1000);
    const token1 = makeJwtWithExp(nowSec + 300);
    const token2 = makeJwtWithExp(nowSec + 900);

    const refreshSpy = vi
      .spyOn(authApi, "refresh")
      .mockResolvedValueOnce(authResponse(ALEX, token1))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(authResponse(ALEX, token2));

    renderProvider();
    await settle();
    expect(screen.getByTestId("auth-email")).toHaveTextContent(
      "alex@example.com"
    );

    setVisibility("hidden");
    // Simulate a background tab whose proactive timer was throttled.
    vi.setSystemTime(new Date(Date.now() + 250_000));

    await act(async () => {
      setVisibility("visible");
    });
    await settle();

    expect(refreshSpy).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("auth-email")).toHaveTextContent(
      "alex@example.com"
    );
    expect(screen.getByTestId("auth-reconnecting")).toHaveTextContent("true");
    expect(tokenStorage.get()).toBe(token1);

    await act(async () => {
      setVisibility("hidden");
      setVisibility("visible");
    });
    await settle();

    expect(refreshSpy).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId("auth-email")).toHaveTextContent(
      "alex@example.com"
    );
    expect(screen.getByTestId("auth-reconnecting")).toHaveTextContent("false");
    expect(tokenStorage.get()).toBe(token2);
  });

  it("uses exponential backoff for temporary refresh failures", async () => {
    vi.useFakeTimers();
    const nowSec = Math.floor(Date.now() / 1000);
    // A 65-second token has an exact 5-second proactive refresh delay.
    const token1 = makeJwtWithExp(nowSec + 65);

    const refreshSpy = vi
      .spyOn(authApi, "refresh")
      .mockResolvedValueOnce(authResponse(ALEX, token1))
      .mockRejectedValue(new TypeError("Failed to fetch"));

    renderProvider();
    await settle();
    expect(screen.getByTestId("auth-email")).toHaveTextContent(
      "alex@example.com"
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    await settle();
    expect(refreshSpy).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(999);
    });
    await settle();
    expect(refreshSpy).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    await settle();
    expect(refreshSpy).toHaveBeenCalledTimes(3);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1999);
    });
    await settle();
    expect(refreshSpy).toHaveBeenCalledTimes(3);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    await settle();
    expect(refreshSpy).toHaveBeenCalledTimes(4);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3999);
    });
    await settle();
    expect(refreshSpy).toHaveBeenCalledTimes(4);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    await settle();
    expect(refreshSpy).toHaveBeenCalledTimes(5);

    expect(screen.getByTestId("auth-email")).toHaveTextContent(
      "alex@example.com"
    );
    expect(screen.getByTestId("auth-reconnecting")).toHaveTextContent("true");
    expect(tokenStorage.get()).toBe(token1);
  });
});
