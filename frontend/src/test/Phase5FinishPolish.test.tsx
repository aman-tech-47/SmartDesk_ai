import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../app/App";
import { authApi } from "../services/authApi";
import { notificationApi } from "../services/notificationApi";
import { reportApi } from "../services/reportApi";
import { searchApi } from "../services/searchApi";
import { taskApi } from "../services/taskApi";
import { tokenStorage } from "../services/tokenStorage";
import { workspaceApi } from "../services/workspaceApi";
import type { Task, Workspace, WorkspaceMember } from "../types/api";

vi.mock("../services/authApi", () => ({
  authApi: {
    getMe: vi.fn(),
    login: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
    updateMe: vi.fn(),
    changePassword: vi.fn(),
    getEmailPreferences: vi.fn(),
    updateEmailPreferences: vi.fn(),
  },
}));

vi.mock("../services/workspaceApi", () => ({
  workspaceApi: {
    list: vi.fn(),
    create: vi.fn(),
    get: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    listMembers: vi.fn(),
  },
}));

vi.mock("../services/reportApi", () => ({
  reportApi: {
    getSummary: vi.fn(),
    exportCsv: vi.fn(),
  },
}));

vi.mock("../services/searchApi", () => ({
  searchApi: {
    search: vi.fn(),
  },
}));

vi.mock("../services/notificationApi", () => ({
  notificationApi: {
    list: vi.fn(),
    markRead: vi.fn(),
    markAllRead: vi.fn(),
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

const MOCK_USER = {
  id: "user-1",
  full_name: "Alex Rivera",
  email: "alex@example.com",
  is_active: true,
  is_email_verified: true,
  created_at: "2026-12-04T00:00:00Z",
};

const MOCK_WORKSPACE: Workspace = {
  id: "ws-1",
  name: "Personal Desk",
  owner_id: "user-1",
  role: "owner",
  member_count: 1,
  created_at: "2026-12-04T00:00:00Z",
};

const MOCK_MEMBERS: WorkspaceMember[] = [
  {
    user_id: "user-1",
    full_name: "Alex Rivera",
    email: "alex@example.com",
    role: "owner",
    joined_at: "2026-12-04T00:00:00Z",
  },
];

const SAMPLE_TASK: Task = {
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
};

describe("SmartDesk Phase 5 Reports, Search, Profile & Settings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    tokenStorage.set("valid-jwt");
    vi.mocked(authApi.getMe).mockResolvedValue(MOCK_USER);
    vi.mocked(authApi.getEmailPreferences).mockResolvedValue({
      workspace_emails: true,
      task_emails: true,
      project_emails: true,
      calendar_emails: true,
    });
    vi.mocked(authApi.updateEmailPreferences).mockResolvedValue({
      workspace_emails: true,
      task_emails: false,
      project_emails: true,
      calendar_emails: true,
    });
    vi.mocked(workspaceApi.list).mockResolvedValue([MOCK_WORKSPACE]);
    vi.mocked(workspaceApi.listMembers).mockResolvedValue(MOCK_MEMBERS);
    vi.mocked(notificationApi.list).mockResolvedValue({
      items: [],
      unread_count: 0,
      total: 0,
      page: 1,
      page_size: 5,
      total_pages: 1,
    });
  });

  it("renders Reports, exports CSV, and navigates via Global Search", async () => {
    vi.mocked(reportApi.getSummary).mockResolvedValue({
      workspace_id: "ws-1",
      task_summary: {
        total: 4,
        todo: 1,
        in_progress: 1,
        blocked: 0,
        completed: 2,
        overdue: 1,
        completion_rate: 50,
      },
      projects: [],
      upcoming_events: [],
    });
    vi.mocked(reportApi.exportCsv).mockResolvedValue("Title,Status\nDemo,completed");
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
    vi.mocked(taskApi.get).mockResolvedValue(SAMPLE_TASK);

    // Define URL blob helpers in jsdom for CSV download
    const origCreateObjectUrl = URL.createObjectURL;
    const origRevokeObjectUrl = URL.revokeObjectURL;
    Object.defineProperty(URL, "createObjectURL", {
      value: vi.fn(() => "blob:report-url"),
      configurable: true,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      value: vi.fn(),
      configurable: true,
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/app/reports"]}>
        <App />
      </MemoryRouter>
    );

    expect(
      await screen.findByText("Task Completion Summary")
    ).toBeInTheDocument();
    expect(screen.getByText("50%")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Export CSV/i }));
    await waitFor(() => {
      expect(reportApi.exportCsv).toHaveBeenCalledWith(
        expect.objectContaining({ workspace_id: "ws-1" })
      );
    });
    Object.defineProperty(URL, "createObjectURL", {
      value: origCreateObjectUrl,
      configurable: true,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      value: origRevokeObjectUrl,
      configurable: true,
    });

    // Global search -> submit -> click result -> Task Details
    const searchInput = screen.getByLabelText("Global search");
    await user.type(searchInput, "release{enter}");
    expect(await screen.findByText("Finalize release notes")).toBeInTheDocument();

    await user.click(
      screen.getByRole("option", { name: /Finalize release notes/i })
    );
    expect(
      await screen.findByRole("heading", { name: "Finalize release notes" })
    ).toBeInTheDocument();
  });

  it("validates and submits Change Password on Profile", async () => {
    vi.mocked(authApi.changePassword).mockResolvedValue(undefined);

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/app/profile"]}>
        <App />
      </MemoryRouter>
    );

    expect(
      await screen.findByRole("heading", { name: "Change Password" })
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText("Current Password"), "OldPass123!");
    await user.type(screen.getByLabelText("New Password"), "NewPass123!");
    await user.type(
      screen.getByLabelText("Confirm New Password"),
      "Mismatch123!"
    );
    await user.click(screen.getByRole("button", { name: /Change Password/i }));

    expect(
      await screen.findByText(/New passwords do not match/i)
    ).toBeInTheDocument();
    expect(authApi.changePassword).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText("Confirm New Password"));
    await user.type(screen.getByLabelText("Confirm New Password"), "NewPass123!");
    await user.click(screen.getByRole("button", { name: /Change Password/i }));

    await waitFor(() => {
      expect(authApi.changePassword).toHaveBeenCalledWith(
        "OldPass123!",
        "NewPass123!"
      );
    });
    expect(
      await screen.findByText(/Password updated successfully/i)
    ).toBeInTheDocument();
  });

  it("requires typed confirmation to delete workspace and closes modal on Escape", async () => {
    vi.mocked(workspaceApi.remove).mockResolvedValue(undefined);

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/app/settings"]}>
        <App />
      </MemoryRouter>
    );

    expect(await screen.findByText("Danger Zone")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Delete Workspace/i }));
    expect(
      await screen.findByRole("dialog", { name: "Delete Workspace" })
    ).toBeInTheDocument();

    // Escape closes modal
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Delete Workspace" })
      ).not.toBeInTheDocument();
    });

    // Re-open, confirm typed name, delete
    await user.click(screen.getByRole("button", { name: /Delete Workspace/i }));
    await user.type(
      screen.getByLabelText(/Type Personal Desk to confirm/i),
      "Personal Desk"
    );
    await user.click(
      screen.getByRole("button", { name: /Permanently Delete/i })
    );

    await waitFor(() => {
      expect(workspaceApi.remove).toHaveBeenCalledWith("ws-1");
    });
  });

  it("loads and saves user email notification preferences on Settings", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/app/settings"]}>
        <App />
      </MemoryRouter>
    );

    const taskCheckbox = await screen.findByLabelText(
      /Task assignments, reminders, overdue alerts, and completion/i
    );
    expect(taskCheckbox).toBeChecked();

    await user.click(taskCheckbox);
    expect(taskCheckbox).not.toBeChecked();

    await user.click(
      screen.getByRole("button", { name: /Save Email Preferences/i })
    );

    await waitFor(() => {
      expect(authApi.updateEmailPreferences).toHaveBeenCalledWith({
        workspace_emails: true,
        task_emails: false,
        project_emails: true,
        calendar_emails: true,
      });
    });
    expect(
      await screen.findByText(/Email notification preferences saved/i)
    ).toBeInTheDocument();
  });
});
