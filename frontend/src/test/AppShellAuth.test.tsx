import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../app/App";
import { ApiError } from "../services/apiClient";
import { authApi } from "../services/authApi";
import { dashboardApi } from "../services/dashboardApi";
import { tokenStorage } from "../services/tokenStorage";
import { workspaceApi } from "../services/workspaceApi";

vi.mock("../services/authApi", () => ({
  authApi: {
    getMe: vi.fn(),
    login: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
    refresh: vi.fn(),
    updateMe: vi.fn(),
  },
}));

vi.mock("../services/dashboardApi", () => ({
  dashboardApi: {
    getSummary: vi.fn(),
  },
}));

vi.mock("../services/workspaceApi", () => ({
  workspaceApi: {
    list: vi.fn(),
    create: vi.fn(),
    get: vi.fn(),
    update: vi.fn(),
    listMembers: vi.fn(),
  },
}));

describe("SmartDesk Phase 1 Auth + Workspace + App Shell", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    tokenStorage.clear();
    vi.mocked(authApi.refresh).mockRejectedValue(
      new ApiError(401, "No active session.")
    );
    vi.mocked(dashboardApi.getSummary).mockResolvedValue({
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
  });

  it("renders the landing page for unauthenticated visitors without calling getMe", async () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>
    );

    expect(
      await screen.findByText(/Organize tasks, projects, events, and notes/i)
    ).toBeInTheDocument();
    expect(authApi.getMe).not.toHaveBeenCalled();
    expect(screen.getAllByRole("link", { name: /Get Started/i }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: /Log In/i }).length).toBeGreaterThan(0);
  });

  it("redirects unauthenticated users away from protected routes to login", async () => {
    render(
      <MemoryRouter initialEntries={["/app/dashboard"]}>
        <App />
      </MemoryRouter>
    );

    expect(await screen.findByText(/Welcome back/i)).toBeInTheDocument();
  });

  it("validates registration fields client-side before submitting", async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={["/register"]}>
        <App />
      </MemoryRouter>
    );

    await screen.findByText(/Create your account/i);
    await user.click(screen.getByRole("button", { name: /Create Account/i }));

    expect(await screen.findByText(/Full name is required/i)).toBeInTheDocument();
    expect(screen.getByText(/Enter a valid email address/i)).toBeInTheDocument();
    expect(authApi.register).not.toHaveBeenCalled();
  });

  it("stores Bearer token on login and renders the authenticated App Shell", async () => {
    vi.mocked(authApi.login).mockResolvedValueOnce({
      access_token: "jwt-token-123",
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
    vi.mocked(workspaceApi.list).mockResolvedValueOnce([
      {
        id: "ws-1",
        name: "Personal Desk",
        owner_id: "user-1",
        role: "owner",
        member_count: 1,
        created_at: "2026-12-04T00:00:00Z",
      },
      {
        id: "ws-2",
        name: "Team Ops",
        owner_id: "user-1",
        role: "admin",
        member_count: 3,
        created_at: "2026-12-04T00:00:00Z",
      },
    ]);

    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={["/login"]}>
        <App />
      </MemoryRouter>
    );

    await user.type(await screen.findByLabelText("Email"), "alex@example.com");
    await user.type(screen.getByLabelText("Password"), "StrongPass123!");
    await user.click(screen.getByRole("button", { name: "Log In" }));

    await waitFor(() => {
      expect(screen.getByText(/Welcome, Alex/i)).toBeInTheDocument();
    });
    expect(tokenStorage.get()).toBe("jwt-token-123");
    expect(sessionStorage.getItem("smartdesk_access_token")).toBeNull();

    const sidebarNav = screen.getByRole("navigation", {
      name: "Workspace navigation",
    });
    expect(within(sidebarNav).getByRole("link", { name: "My Tasks" })).toBeInTheDocument();
    expect(within(sidebarNav).getByRole("link", { name: "Projects" })).toBeInTheDocument();
    expect(within(sidebarNav).getByRole("link", { name: "Events" })).toBeInTheDocument();
    expect(within(sidebarNav).getByRole("link", { name: "Calendar" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Workspace selector/i }));
    await user.click(screen.getByRole("menuitem", { name: /Team Ops/i }));

    expect(localStorage.getItem("smartdesk_active_workspace_id")).toBe("ws-2");
  });

  it("keeps the sidebar collapse/expand toggle usable in both states", async () => {
    vi.mocked(authApi.login).mockResolvedValueOnce({
      access_token: "jwt-token-123",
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
    vi.mocked(workspaceApi.list).mockResolvedValueOnce([
      {
        id: "ws-1",
        name: "Personal Desk",
        owner_id: "user-1",
        role: "owner",
        member_count: 1,
        created_at: "2026-12-04T00:00:00Z",
      },
    ]);

    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={["/login"]}>
        <App />
      </MemoryRouter>
    );

    await user.type(await screen.findByLabelText("Email"), "alex@example.com");
    await user.type(screen.getByLabelText("Password"), "StrongPass123!");
    await user.click(screen.getByRole("button", { name: "Log In" }));

    await screen.findByText(/Welcome, Alex/i);

    const sidebar = screen.getByRole("complementary", {
      name: "Primary sidebar",
    });
    expect(sidebar).not.toHaveClass("collapsed");

    const collapseBtn = screen.getByRole("button", { name: "Collapse sidebar" });
    expect(collapseBtn).toHaveClass("sidebar-toggle");
    await user.click(collapseBtn);

    expect(sidebar).toHaveClass("collapsed");
    const expandBtn = screen.getByRole("button", { name: "Expand sidebar" });
    expect(expandBtn).toHaveClass("sidebar-toggle");
    await user.click(expandBtn);

    expect(sidebar).not.toHaveClass("collapsed");
    expect(
      screen.getByRole("button", { name: "Collapse sidebar" })
    ).toBeInTheDocument();
  });
});
