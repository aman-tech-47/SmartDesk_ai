import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../app/App";
import {
  apiRequest,
  setRefreshHandler,
  setUnauthorizedListener,
} from "../services/apiClient";
import { authApi } from "../services/authApi";
import { dashboardApi } from "../services/dashboardApi";
import { notificationApi } from "../services/notificationApi";
import { tokenStorage } from "../services/tokenStorage";
import { workspaceApi } from "../services/workspaceApi";

function makeJwtWithExp(expUnixSeconds: number): string {
  const header = btoa(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = btoa(
    JSON.stringify({ sub: "user-1", exp: expUnixSeconds })
  );
  return `${header}.${payload}.signature`;
}

describe("SmartDesk Automatic JWT Token Refresh", () => {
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
  });

  it("restores session via refresh cookie on startup without using web storage", async () => {
    const token = makeJwtWithExp(Math.floor(Date.now() / 1000) + 300);
    const refreshSpy = vi.spyOn(authApi, "refresh").mockResolvedValueOnce({
      access_token: token,
      token_type: "bearer",
      user: {
        id: "user-1",
        full_name: "Alex Rivera",
        email: "alex@example.com",
        is_active: true,
        is_email_verified: true,
        created_at: "2026-12-04T00:00:00Z",
      },
    });
    vi.spyOn(workspaceApi, "list").mockResolvedValue([
      {
        id: "ws-1",
        name: "Personal Desk",
        owner_id: "user-1",
        role: "owner",
        member_count: 1,
        created_at: "2026-12-04T00:00:00Z",
      },
    ]);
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

    render(
      <MemoryRouter initialEntries={["/app/dashboard"]}>
        <App />
      </MemoryRouter>
    );

    expect(await screen.findByText(/Welcome, Alex/i)).toBeInTheDocument();
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(tokenStorage.get()).toBe(token);
    expect(sessionStorage.getItem("smartdesk_access_token")).toBeNull();
    expect(localStorage.getItem("smartdesk_access_token")).toBeNull();
  });

  it("proactively refreshes access token before 5-minute expiry and clears on logout", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-14T10:00:00Z"));

    const nowSec = Math.floor(Date.now() / 1000);
    const token1 = makeJwtWithExp(nowSec + 300);
    const token2 = makeJwtWithExp(nowSec + 600);

    const refreshSpy = vi
      .spyOn(authApi, "refresh")
      .mockResolvedValueOnce({
        access_token: token1,
        token_type: "bearer",
        user: {
          id: "user-1",
          full_name: "Alex Rivera",
          email: "alex@example.com",
          is_active: true,
          is_email_verified: true,
          created_at: "2026-12-04T00:00:00Z",
        },
      })
      .mockResolvedValueOnce({
        access_token: token2,
        token_type: "bearer",
        user: {
          id: "user-1",
          full_name: "Alex Rivera",
          email: "alex@example.com",
          is_active: true,
          is_email_verified: true,
          created_at: "2026-12-04T00:00:00Z",
        },
      });
    const logoutSpy = vi.spyOn(authApi, "logout").mockResolvedValue(undefined);
    vi.spyOn(workspaceApi, "list").mockResolvedValue([
      {
        id: "ws-1",
        name: "Personal Desk",
        owner_id: "user-1",
        role: "owner",
        member_count: 1,
        created_at: "2026-12-04T00:00:00Z",
      },
    ]);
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

    render(
      <MemoryRouter initialEntries={["/app/dashboard"]}>
        <App />
      </MemoryRouter>
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(tokenStorage.get()).toBe(token1);
    expect(refreshSpy).toHaveBeenCalledTimes(1);

    // Advance 4 minutes (60s before 5-min expiry) -> proactive refresh fires
    await act(async () => {
      await vi.advanceTimersByTimeAsync(240_000);
    });
    expect(refreshSpy).toHaveBeenCalledTimes(2);
    expect(tokenStorage.get()).toBe(token2);

    vi.useRealTimers();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /User menu/i }));
    await user.click(screen.getByRole("menuitem", { name: /Sign Out/i }));

    await waitFor(() => {
      expect(logoutSpy).toHaveBeenCalledTimes(1);
    });
    expect(tokenStorage.get()).toBeNull();
  });

  it("deduplicates concurrent 401 responses into a single refresh call and retries", async () => {
    tokenStorage.set("expired-token");

    let refreshCount = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/auth/refresh")) {
        refreshCount += 1;
        await new Promise((r) => setTimeout(r, 15));
        return new Response(
          JSON.stringify({
            access_token: "fresh-token-abc",
            token_type: "bearer",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      const authHeader = (init?.headers as Record<string, string> | undefined)?.[
        "Authorization"
      ];
      if (authHeader === "Bearer fresh-token-abc") {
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
      apiRequest<{ ok: string }>("/tasks?workspace_id=1"),
      apiRequest<{ ok: string }>("/workspaces"),
    ]);

    expect(refreshCount).toBe(1);
    expect(tokenStorage.get()).toBe("fresh-token-abc");
    expect(resA.ok).toContain("/tasks");
    expect(resB.ok).toContain("/workspaces");

    vi.unstubAllGlobals();
  });
});
