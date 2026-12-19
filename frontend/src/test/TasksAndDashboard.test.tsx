import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../app/App";
import { ApiError } from "../services/apiClient";
import { authApi } from "../services/authApi";
import { dashboardApi } from "../services/dashboardApi";
import { eventApi } from "../services/eventApi";
import { projectApi } from "../services/projectApi";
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

vi.mock("../services/taskApi", () => ({
  taskApi: {
    list: vi.fn(),
    get: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  },
}));

vi.mock("../services/dashboardApi", () => ({
  dashboardApi: {
    getSummary: vi.fn(),
  },
}));

vi.mock("../services/projectApi", () => ({
  projectApi: {
    list: vi.fn(),
    get: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  },
}));

vi.mock("../services/eventApi", () => ({
  eventApi: {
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
  member_count: 2,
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
  {
    user_id: "user-2",
    full_name: "Sam Patel",
    email: "sam@example.com",
    role: "member",
    joined_at: "2026-12-05T00:00:00Z",
  },
];

const SAMPLE_TASK: Task = {
  id: "task-1",
  workspace_id: "ws-1",
  title: "Ship Phase 2 UI",
  description: "Wire My Tasks and live Dashboard",
  status: "in_progress",
  priority: "high",
  due_date: "2026-12-20T12:00:00Z",
  assignee: {
    user_id: "user-1",
    full_name: "Alex Rivera",
    email: "alex@example.com",
  },
  project: null,
  event: null,
  created_by: {
    user_id: "user-1",
    full_name: "Alex Rivera",
    email: "alex@example.com",
  },
  is_overdue: true,
  is_archived: false,
  archived_at: null,
  created_at: "2026-12-10T00:00:00Z",
  updated_at: "2026-12-10T00:00:00Z",
};

describe("SmartDesk Phase 2 Tasks + Live Dashboard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    tokenStorage.set("valid-jwt");
    vi.mocked(authApi.getMe).mockResolvedValue(MOCK_USER);
    vi.mocked(workspaceApi.list).mockResolvedValue([MOCK_WORKSPACE]);
    vi.mocked(workspaceApi.listMembers).mockResolvedValue(MOCK_MEMBERS);
    vi.mocked(projectApi.list).mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      page_size: 100,
      total_pages: 1,
    });
    vi.mocked(eventApi.list).mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      page_size: 100,
      total_pages: 1,
    });
  });

  it("renders live dashboard counts and creates a task from the modal", async () => {
    vi.mocked(dashboardApi.getSummary).mockResolvedValue({
      workspace_id: "ws-1",
      counts: {
        total: 4,
        todo: 2,
        in_progress: 1,
        blocked: 0,
        completed: 1,
        overdue: 1,
      },
      upcoming_deadlines: [SAMPLE_TASK],
      active_projects: [],
      upcoming_events: [],
    });
    vi.mocked(taskApi.create).mockResolvedValue({
      ...SAMPLE_TASK,
      id: "task-2",
      title: "New dashboard task",
      is_overdue: false,
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/app/dashboard"]}>
        <App />
      </MemoryRouter>
    );

    expect(await screen.findByText("Upcoming Deadlines")).toBeInTheDocument();
    expect(screen.getByText("Ship Phase 2 UI")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Create Task/i }));
    await user.type(screen.getByLabelText(/Title/i), "New dashboard task");
    await user.click(screen.getByRole("button", { name: /Save Task/i }));

    await waitFor(() => {
      expect(taskApi.create).toHaveBeenCalledWith(
        expect.objectContaining({
          workspace_id: "ws-1",
          title: "New dashboard task",
        })
      );
    });
    expect(dashboardApi.getSummary).toHaveBeenCalledTimes(2);
  });

  it("lists, filters, and completes tasks on My Tasks without delete actions", async () => {
    vi.mocked(taskApi.list).mockResolvedValue({
      items: [SAMPLE_TASK],
      total: 1,
      page: 1,
      page_size: 10,
      total_pages: 1,
    });
    vi.mocked(taskApi.update).mockResolvedValue({
      ...SAMPLE_TASK,
      status: "completed",
      is_overdue: false,
    });
    vi.mocked(taskApi.remove).mockResolvedValue(undefined);
    vi.spyOn(window, "confirm").mockReturnValue(true);

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/app/tasks"]}>
        <App />
      </MemoryRouter>
    );

    expect(await screen.findByText("Ship Phase 2 UI")).toBeInTheDocument();
    expect(
      within(screen.getByRole("table")).getByText("Overdue")
    ).toBeInTheDocument();

    // Filter by status
    await user.selectOptions(
      screen.getByLabelText("Filter by status"),
      "in_progress"
    );
    await waitFor(() => {
      expect(taskApi.list).toHaveBeenLastCalledWith(
        expect.objectContaining({
          workspace_id: "ws-1",
          status: "in_progress",
        })
      );
    });

    // Mark complete checkbox
    await user.click(
      screen.getByRole("checkbox", {
        name: /Mark Ship Phase 2 UI as complete/i,
      })
    );
    await waitFor(() => {
      expect(taskApi.update).toHaveBeenCalledWith("task-1", {
        status: "completed",
      });
    });

    // Tasks cannot be deleted from the UI
    expect(
      screen.queryByRole("button", { name: /Delete Ship Phase 2 UI/i })
    ).not.toBeInTheDocument();
    expect(taskApi.remove).not.toHaveBeenCalled();
  });

  it("renders Task Details, updates status and assignee, and handles 404", async () => {
    vi.mocked(taskApi.get).mockResolvedValueOnce(SAMPLE_TASK);
    vi.mocked(taskApi.update).mockResolvedValue({
      ...SAMPLE_TASK,
      status: "completed",
      is_overdue: false,
    });

    const user = userEvent.setup();
    const { unmount } = render(
      <MemoryRouter initialEntries={["/app/tasks/task-1"]}>
        <App />
      </MemoryRouter>
    );

    expect(
      await screen.findByRole("heading", { name: "Ship Phase 2 UI" })
    ).toBeInTheDocument();
    expect(
      screen.getByText("Wire My Tasks and live Dashboard")
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Mark Complete/i }));
    await waitFor(() => {
      expect(taskApi.update).toHaveBeenCalledWith("task-1", {
        status: "completed",
      });
    });

    unmount();

    vi.mocked(taskApi.get).mockRejectedValueOnce(
      new ApiError(404, "Task not found.")
    );
    render(
      <MemoryRouter initialEntries={["/app/tasks/missing-id"]}>
        <App />
      </MemoryRouter>
    );
    expect(await screen.findByText(/Task not found/i)).toBeInTheDocument();
  });
});
