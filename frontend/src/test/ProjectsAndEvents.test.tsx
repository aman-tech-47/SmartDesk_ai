import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../app/App";
import { authApi } from "../services/authApi";
import { dashboardApi } from "../services/dashboardApi";
import { eventApi } from "../services/eventApi";
import { projectApi } from "../services/projectApi";
import { taskApi } from "../services/taskApi";
import { tokenStorage } from "../services/tokenStorage";
import { workspaceApi } from "../services/workspaceApi";
import type {
  Project,
  ProjectDetail,
  Task,
  Workspace,
  WorkspaceEvent,
  WorkspaceEventDetail,
  WorkspaceMember,
} from "../types/api";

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

vi.mock("../services/dashboardApi", () => ({
  dashboardApi: {
    getSummary: vi.fn(),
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

const SAMPLE_PROJECT: Project = {
  id: "proj-1",
  workspace_id: "ws-1",
  name: "Website Launch",
  description: "Ship public marketing pages",
  status: "active",
  start_date: "2026-12-01",
  due_date: "2026-12-30",
  member_count: 1,
  members: [
    {
      user_id: "user-1",
      full_name: "Alex Rivera",
      email: "alex@example.com",
    },
  ],
  total_tasks: 2,
  completed_tasks: 1,
  progress_percent: 50,
  created_by: {
    user_id: "user-1",
    full_name: "Alex Rivera",
    email: "alex@example.com",
  },
  is_archived: false,
  archived_at: null,
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-05T00:00:00Z",
};

const SAMPLE_TASK: Task = {
  id: "task-1",
  workspace_id: "ws-1",
  title: "Finalize hero copy",
  description: null,
  status: "todo",
  priority: "medium",
  due_date: "2026-12-20T12:00:00Z",
  assignee: {
    user_id: "user-1",
    full_name: "Alex Rivera",
    email: "alex@example.com",
  },
  project: { id: "proj-1", name: "Website Launch" },
  event: null,
  created_by: {
    user_id: "user-1",
    full_name: "Alex Rivera",
    email: "alex@example.com",
  },
  is_overdue: false,
  is_archived: false,
  archived_at: null,
  created_at: "2026-12-02T00:00:00Z",
  updated_at: "2026-12-02T00:00:00Z",
};

const SAMPLE_EVENT: WorkspaceEvent = {
  id: "ev-1",
  workspace_id: "ws-1",
  title: "Launch Kickoff",
  description: "Team kickoff meeting",
  starts_at: "2026-12-22T10:00:00Z",
  ends_at: "2026-12-22T11:30:00Z",
  timezone: "UTC",
  location_or_url: "https://meet.example.com/launch",
  is_past: false,
  participant_count: 1,
  participants: [
    {
      user_id: "user-1",
      full_name: "Alex Rivera",
      email: "alex@example.com",
    },
  ],
  total_tasks: 1,
  completed_tasks: 0,
  readiness_percent: 0,
  created_by: {
    user_id: "user-1",
    full_name: "Alex Rivera",
    email: "alex@example.com",
  },
  is_archived: false,
  archived_at: null,
  created_at: "2026-12-02T00:00:00Z",
  updated_at: "2026-12-02T00:00:00Z",
};

describe("SmartDesk Phase 3 Projects + Events", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    tokenStorage.set("valid-jwt");
    vi.mocked(authApi.getMe).mockResolvedValue(MOCK_USER);
    vi.mocked(workspaceApi.list).mockResolvedValue([MOCK_WORKSPACE]);
    vi.mocked(workspaceApi.listMembers).mockResolvedValue(MOCK_MEMBERS);
    vi.mocked(projectApi.list).mockResolvedValue({
      items: [SAMPLE_PROJECT],
      total: 1,
      page: 1,
      page_size: 9,
      total_pages: 1,
    });
    vi.mocked(eventApi.list).mockResolvedValue({
      items: [SAMPLE_EVENT],
      total: 1,
      page: 1,
      page_size: 9,
      total_pages: 1,
    });
  });

  it("renders Projects, validates dates, and creates a project", async () => {
    vi.mocked(projectApi.create).mockResolvedValue({
      ...SAMPLE_PROJECT,
      id: "proj-2",
      name: "Mobile App",
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/app/projects"]}>
        <App />
      </MemoryRouter>
    );

    expect(await screen.findByText("Website Launch")).toBeInTheDocument();
    expect(screen.getByText("50%")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /New Project/i }));
    await user.type(screen.getByLabelText(/Project Name/i), "Mobile App");
    await user.type(screen.getByLabelText(/Start Date/i), "2026-12-20");
    await user.type(screen.getByLabelText(/Due Date/i), "2026-12-10");
    await user.click(screen.getByRole("button", { name: /Save Project/i }));

    expect(
      await screen.findByText(/Due date cannot be before start date/i)
    ).toBeInTheDocument();
    expect(projectApi.create).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText(/Due Date/i));
    await user.type(screen.getByLabelText(/Due Date/i), "2026-12-28");
    await user.click(screen.getByRole("button", { name: /Save Project/i }));

    await waitFor(() => {
      expect(projectApi.create).toHaveBeenCalledWith(
        expect.objectContaining({
          workspace_id: "ws-1",
          name: "Mobile App",
          start_date: "2026-12-20",
          due_date: "2026-12-28",
        })
      );
    });
  });

  it("renders Project Details and adds a task preselected to the project", async () => {
    const detail: ProjectDetail = {
      ...SAMPLE_PROJECT,
      tasks: [SAMPLE_TASK],
    };
    vi.mocked(projectApi.get).mockResolvedValue(detail);
    vi.mocked(taskApi.create).mockResolvedValue({
      ...SAMPLE_TASK,
      id: "task-2",
      title: "QA checklist",
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/app/projects/proj-1"]}>
        <App />
      </MemoryRouter>
    );

    expect(
      await screen.findByRole("heading", { name: "Website Launch" })
    ).toBeInTheDocument();
    expect(screen.getByText("Finalize hero copy")).toBeInTheDocument();

    await user.click(screen.getAllByRole("button", { name: /Add Task/i })[0]);
    await user.type(screen.getByLabelText(/Title/i), "QA checklist");
    await user.click(screen.getByRole("button", { name: /Save Task/i }));

    await waitFor(() => {
      expect(taskApi.create).toHaveBeenCalledWith(
        expect.objectContaining({
          workspace_id: "ws-1",
          title: "QA checklist",
          project_id: "proj-1",
        })
      );
    });
  });

  it("renders Events, Event Details, toggles prep task, and renders Dashboard cards", async () => {
    const prepTask: Task = {
      ...SAMPLE_TASK,
      id: "prep-1",
      title: "Book conference room",
      status: "in_progress",
      project: null,
      event: { id: "ev-1", title: "Launch Kickoff" },
    };
    const eventDetail: WorkspaceEventDetail = {
      ...SAMPLE_EVENT,
      tasks: [prepTask],
    };
    vi.mocked(eventApi.get).mockResolvedValue(eventDetail);
    vi.mocked(taskApi.update).mockResolvedValue({
      ...prepTask,
      status: "completed",
    });
    vi.mocked(dashboardApi.getSummary).mockResolvedValue({
      workspace_id: "ws-1",
      counts: {
        total: 2,
        todo: 1,
        in_progress: 0,
        blocked: 0,
        completed: 1,
        overdue: 0,
      },
      upcoming_deadlines: [],
      active_projects: [SAMPLE_PROJECT],
      upcoming_events: [SAMPLE_EVENT],
    });

    const user = userEvent.setup();
    const { unmount } = render(
      <MemoryRouter initialEntries={["/app/events/ev-1"]}>
        <App />
      </MemoryRouter>
    );

    expect(
      await screen.findByRole("heading", { name: "Launch Kickoff" })
    ).toBeInTheDocument();
    expect(screen.getByText("Book conference room")).toBeInTheDocument();

    await user.click(
      screen.getByRole("checkbox", {
        name: /Mark Book conference room as complete/i,
      })
    );
    await waitFor(() => {
      expect(taskApi.update).toHaveBeenCalledWith("prep-1", {
        status: "completed",
      });
    });

    unmount();

    render(
      <MemoryRouter initialEntries={["/app/dashboard"]}>
        <App />
      </MemoryRouter>
    );
    expect(
      await screen.findByRole("heading", { name: "Active Projects" })
    ).toBeInTheDocument();
    expect(screen.getByText("Website Launch")).toBeInTheDocument();
    expect(screen.getByText("Launch Kickoff")).toBeInTheDocument();
  });
});
