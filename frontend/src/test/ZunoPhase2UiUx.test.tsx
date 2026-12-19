import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../app/App";
import { authApi } from "../services/authApi";
import { dashboardApi } from "../services/dashboardApi";
import { notificationApi } from "../services/notificationApi";
import { searchApi } from "../services/searchApi";
import { taskApi } from "../services/taskApi";
import { tokenStorage } from "../services/tokenStorage";
import { workspaceApi } from "../services/workspaceApi";
import type { AppNotification, Workspace } from "../types/api";

vi.mock("../services/authApi", () => ({
  authApi: {
    getMe: vi.fn(),
    login: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
    refresh: vi.fn(),
    updateMe: vi.fn(),
    getEmailPreferences: vi.fn(),
    updateEmailPreferences: vi.fn(),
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

vi.mock("../services/notificationApi", () => ({
  notificationApi: {
    list: vi.fn(),
    markRead: vi.fn(),
    markAllRead: vi.fn(),
  },
}));

vi.mock("../services/searchApi", () => ({
  searchApi: {
    search: vi.fn(),
  },
}));

vi.mock("../services/taskApi", () => ({
  taskApi: {
    list: vi.fn(),
    get: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  },
}));

const ALEX = {
  id: "user-1",
  full_name: "Alex Rivera",
  email: "alex@example.com",
  is_active: true,
  is_email_verified: true,
  created_at: "2026-12-04T00:00:00Z",
};

const WORKSPACE: Workspace = {
  id: "ws-1",
  name: "Personal Desk",
  owner_id: "user-1",
  role: "owner",
  member_count: 2,
  created_at: "2026-12-04T00:00:00Z",
};

const NOTIFICATION: AppNotification = {
  id: "notif-1",
  user_id: "user-1",
  workspace_id: "ws-1",
  type: "task_assigned",
  title: "Task assigned: Review PR",
  message: "Sam Patel assigned you to Review PR.",
  related_entity_type: "task",
  related_entity_id: "task-9",
  is_read: false,
  created_at: "2026-12-12T09:00:00Z",
};

describe("Zuno Phase 2 UI/UX refinements", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    tokenStorage.clear();
    document.documentElement.removeAttribute("data-theme");
    vi.mocked(authApi.refresh).mockResolvedValue({
      access_token: "jwt-token",
      token_type: "bearer",
      user: ALEX,
    });
    vi.mocked(workspaceApi.list).mockResolvedValue([WORKSPACE]);
    vi.mocked(workspaceApi.listMembers).mockResolvedValue([
      {
        user_id: "user-1",
        full_name: "Alex Rivera",
        email: "alex@example.com",
        role: "owner",
        joined_at: "2026-12-04T00:00:00Z",
      },
    ]);
    vi.mocked(notificationApi.list).mockResolvedValue({
      items: [],
      unread_count: 0,
      total: 0,
      page: 1,
      page_size: 15,
      total_pages: 1,
    });
    vi.mocked(authApi.getEmailPreferences).mockResolvedValue({
      workspace_emails: true,
      task_emails: true,
      project_emails: true,
      calendar_emails: true,
    });
  });

  afterEach(() => {
    document.documentElement.removeAttribute("data-theme");
  });

  it("groups sidebar navigation, adds a skip link, and shows blocked summary", async () => {
    vi.mocked(dashboardApi.getSummary).mockResolvedValue({
      workspace_id: "ws-1",
      counts: {
        total: 7,
        todo: 2,
        in_progress: 1,
        blocked: 1,
        completed: 3,
        overdue: 1,
      },
      upcoming_deadlines: [],
      active_projects: [],
      upcoming_events: [],
    });

    render(
      <MemoryRouter initialEntries={["/app/dashboard"]}>
        <App />
      </MemoryRouter>
    );

    expect(await screen.findByText(/Welcome, Alex/i)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Skip to main content" })
    ).toHaveAttribute("href", "#main-content");

    const sidebarNav = screen.getByRole("navigation", {
      name: "Workspace navigation",
    });
    expect(within(sidebarNav).getByText("Overview")).toBeInTheDocument();
    expect(within(sidebarNav).getByText("Work")).toBeInTheDocument();
    expect(within(sidebarNav).getByText("Workspace")).toBeInTheDocument();
    expect(within(sidebarNav).getByText("Account")).toBeInTheDocument();

    const blockedCard = await screen.findByRole("link", {
      name: /Review blocked/i,
    });
    expect(blockedCard).toHaveAttribute("href", "/app/tasks?status=blocked");
  });

  it("opens the mobile search panel and navigates to a grouped result", async () => {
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
    vi.mocked(searchApi.search).mockResolvedValue({
      query: "release",
      results: [
        {
          entity_type: "task",
          id: "task-77",
          title: "Finalize release notes",
          subtitle: "Task · todo",
        },
      ],
    });
    vi.mocked(taskApi.get).mockResolvedValue({
      id: "task-77",
      workspace_id: "ws-1",
      title: "Finalize release notes",
      description: "Wrap up v1",
      status: "todo",
      priority: "medium",
      due_date: null,
      assignee: null,
      project: null,
      event: null,
      created_by: {
        user_id: "user-1",
        full_name: "Alex Rivera",
        email: "alex@example.com",
      },
      is_overdue: false,
      is_archived: false,
      archived_at: null,
      created_at: "2026-12-10T00:00:00Z",
      updated_at: "2026-12-10T00:00:00Z",
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/app/dashboard"]}>
        <App />
      </MemoryRouter>
    );

    await screen.findByText(/Welcome, Alex/i);
    await user.click(screen.getByRole("button", { name: "Open search" }));

    const panel = document.querySelector(".mobile-search-panel") as HTMLElement;
    expect(panel).toBeTruthy();
    const input = within(panel).getByLabelText("Global search");
    await user.type(input, "release{enter}");

    const option = await within(panel).findByRole("option", {
      name: /Finalize release notes/i,
    });
    expect(within(panel).getByText("Tasks")).toBeInTheDocument();
    await user.click(option);

    expect(
      await screen.findByRole("heading", { name: "Finalize release notes" })
    ).toBeInTheDocument();
  });

  it("organizes settings sections and exposes the appearance theme toggle", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/app/settings"]}>
        <App />
      </MemoryRouter>
    );

    expect(await screen.findByText("Danger Zone")).toBeInTheDocument();
    const appearance = document.querySelector(
      "#settings-appearance"
    ) as HTMLElement;
    expect(appearance).toBeTruthy();
    expect(within(appearance).getByText(/Currently using light mode/i)).toBeInTheDocument();

    await user.click(
      within(appearance).getByRole("button", { name: "Switch to dark mode" })
    );

    await waitFor(() => {
      expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    });
    expect(
      within(appearance).getByText(/Currently using dark mode/i)
    ).toBeInTheDocument();
  });

  it("presents notifications as cards and filters unread items", async () => {
    vi.mocked(notificationApi.list).mockResolvedValue({
      items: [NOTIFICATION],
      unread_count: 1,
      total: 1,
      page: 1,
      page_size: 15,
      total_pages: 1,
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/app/notifications"]}>
        <App />
      </MemoryRouter>
    );

    expect(
      await screen.findByText("Task assigned: Review PR")
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Mark as Read/i })
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Unread \(1\)/i }));
    await waitFor(() => {
      expect(notificationApi.list).toHaveBeenCalledWith(
        expect.objectContaining({ unread_only: true })
      );
    });
  });
});
