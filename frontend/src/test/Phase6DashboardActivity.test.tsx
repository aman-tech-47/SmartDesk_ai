import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../app/App";
import { auditApi } from "../services/auditApi";
import { authApi } from "../services/authApi";
import { dashboardApi } from "../services/dashboardApi";
import { eventApi } from "../services/eventApi";
import { noteApi } from "../services/noteApi";
import { notificationApi } from "../services/notificationApi";
import { projectApi } from "../services/projectApi";
import { taskApi } from "../services/taskApi";
import { tokenStorage } from "../services/tokenStorage";
import { workspaceApi } from "../services/workspaceApi";
import type {
  AuditLog,
  AuditLogListResponse,
  DashboardSummary,
  Project,
  Task,
  User,
  Workspace,
  WorkspaceEvent,
  WorkspaceMember,
  WorkspaceRole,
} from "../types/api";

vi.mock("../services/authApi", () => ({
  authApi: {
    getMe: vi.fn(),
    login: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
    refresh: vi.fn(),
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
    updateMemberRole: vi.fn(),
    removeMember: vi.fn(),
    listInvitations: vi.fn(),
    createInvitation: vi.fn(),
    revokeInvitation: vi.fn(),
    previewInvitation: vi.fn(),
    acceptInvitation: vi.fn(),
    transferOwnership: vi.fn(),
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
  dashboardApi: { getSummary: vi.fn() },
}));

vi.mock("../services/projectApi", () => ({
  projectApi: {
    list: vi.fn(),
    get: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    archive: vi.fn(),
    restore: vi.fn(),
  },
}));

vi.mock("../services/eventApi", () => ({
  eventApi: {
    list: vi.fn(),
    get: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    archive: vi.fn(),
    restore: vi.fn(),
  },
}));

vi.mock("../services/noteApi", () => ({
  noteApi: {
    list: vi.fn(),
    get: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  },
}));

vi.mock("../services/notificationApi", () => ({
  notificationApi: {
    list: vi.fn(),
    markRead: vi.fn(),
    markAllRead: vi.fn(),
  },
}));

vi.mock("../services/auditApi", () => ({
  auditApi: { list: vi.fn() },
}));

const OWNER: User = {
  id: "user-1",
  full_name: "Alex Rivera",
  email: "alex@example.com",
  is_active: true,
  is_email_verified: true,
  created_at: "2026-12-01T00:00:00Z",
};

const VIEWER: User = {
  id: "user-5",
  full_name: "Vera Viewer",
  email: "viewer@example.com",
  is_active: true,
  is_email_verified: true,
  created_at: "2026-12-01T00:00:00Z",
};

const MEMBERS: WorkspaceMember[] = [
  {
    user_id: "user-1",
    full_name: "Alex Rivera",
    email: "alex@example.com",
    role: "owner",
    joined_at: "2026-12-01T00:00:00Z",
  },
  {
    user_id: "user-2",
    full_name: "Sam Member",
    email: "sam@example.com",
    role: "member",
    joined_at: "2026-12-02T00:00:00Z",
  },
];

function makeWorkspace(
  id: string,
  name: string,
  role: WorkspaceRole = "owner"
): Workspace {
  return {
    id,
    name,
    owner_id: "user-1",
    role,
    member_count: 2,
    created_at: "2026-12-01T00:00:00Z",
  };
}

function makeTask(id: string, title: string, overrides: Partial<Task> = {}): Task {
  return {
    id,
    workspace_id: "ws-1",
    title,
    description: "Task detail",
    status: "todo",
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
    is_overdue: false,
    is_archived: false,
    archived_at: null,
    created_at: "2026-12-10T00:00:00Z",
    updated_at: "2026-12-10T00:00:00Z",
    ...overrides,
  };
}

function makeProject(
  id: string,
  name: string,
  overrides: Partial<Project> = {}
): Project {
  return {
    id,
    workspace_id: "ws-1",
    name,
    description: "Project description",
    status: "active",
    start_date: "2026-12-01",
    due_date: "2026-12-30",
    member_count: 2,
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
    ...overrides,
  };
}

function makeEvent(
  id: string,
  title: string,
  overrides: Partial<WorkspaceEvent> = {}
): WorkspaceEvent {
  return {
    id,
    workspace_id: "ws-1",
    title,
    description: "Event description",
    starts_at: "2026-12-22T10:00:00Z",
    ends_at: "2026-12-22T11:30:00Z",
    timezone: "UTC",
    location_or_url: "https://meet.example.com/launch",
    is_past: false,
    participant_count: 2,
    participants: [],
    total_tasks: 2,
    completed_tasks: 1,
    readiness_percent: 50,
    created_by: {
      user_id: "user-1",
      full_name: "Alex Rivera",
      email: "alex@example.com",
    },
    is_archived: false,
    archived_at: null,
    created_at: "2026-12-02T00:00:00Z",
    updated_at: "2026-12-02T00:00:00Z",
    ...overrides,
  };
}

function makeAudit(
  id: string,
  summary: string,
  overrides: Partial<AuditLog> = {}
): AuditLog {
  return {
    id,
    workspace_id: "ws-1",
    action: "task.created",
    entity_type: "task",
    entity_id: "task-1",
    summary,
    details: "Extra detail",
    actor: {
      user_id: "user-1",
      full_name: "Alex Rivera",
      email: "alex@example.com",
    },
    created_at: new Date().toISOString(),
    resource_available: true,
    ...overrides,
  };
}

function makeSummary(
  workspaceId: string,
  overrides: Partial<DashboardSummary> = {}
): DashboardSummary {
  return {
    workspace_id: workspaceId,
    counts: {
      total: 5,
      todo: 2,
      in_progress: 1,
      blocked: 1,
      completed: 1,
      overdue: 1,
    },
    overview: { members: 4, active_projects: 1, upcoming_events: 1 },
    my_work: {
      assigned: [],
      created: [],
      recently_completed: [],
      overdue: [],
      due_soon: [],
    },
    upcoming_deadlines: [],
    overdue_deadlines: [],
    active_projects: [],
    upcoming_events: [],
    recent_activity: [],
    ...overrides,
  };
}

function emptyAuditResponse(items: AuditLog[] = []): AuditLogListResponse {
  return {
    items,
    total: items.length,
    page: 1,
    page_size: 20,
    total_pages: 1,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function renderPath(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>
  );
}

function setRole(role: WorkspaceRole) {
  vi.mocked(authApi.getMe).mockResolvedValue(
    role === "viewer" ? VIEWER : OWNER
  );
  vi.mocked(workspaceApi.list).mockResolvedValue([
    makeWorkspace("ws-1", "Workspace A", role),
  ]);
}

async function switchWorkspace(user: ReturnType<typeof userEvent.setup>, name: string) {
  const selector = await screen.findByRole("button", {
    name: "Workspace selector",
  });
  await user.click(selector);
  await user.click(screen.getByRole("menuitem", { name: new RegExp(name) }));
}

describe("Phase 6 Dashboard and Activity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    tokenStorage.set("valid-jwt");
    vi.mocked(authApi.getMe).mockResolvedValue(OWNER);
    vi.mocked(authApi.getEmailPreferences).mockResolvedValue({
      workspace_emails: true,
      task_emails: true,
      project_emails: true,
      calendar_emails: true,
    });
    vi.mocked(workspaceApi.list).mockResolvedValue([
      makeWorkspace("ws-1", "Workspace A"),
    ]);
    vi.mocked(workspaceApi.listMembers).mockResolvedValue(MEMBERS);
    vi.mocked(notificationApi.list).mockResolvedValue({
      items: [],
      unread_count: 0,
      total: 0,
      page: 1,
      page_size: 10,
      total_pages: 1,
    });
    const emptyPage = {
      items: [],
      total: 0,
      page: 1,
      page_size: 10,
      total_pages: 1,
    };
    vi.mocked(taskApi.list).mockResolvedValue(emptyPage);
    vi.mocked(projectApi.list).mockResolvedValue(emptyPage);
    vi.mocked(eventApi.list).mockResolvedValue(emptyPage);
    vi.mocked(noteApi.list).mockResolvedValue(emptyPage);
    vi.mocked(dashboardApi.getSummary).mockResolvedValue(makeSummary("ws-1"));
    vi.mocked(auditApi.list).mockResolvedValue(emptyAuditResponse());
  });

  it("renders dashboard overview, My Work tabs, deadlines, projects, events, recent activity, and date range", async () => {
    const assigned = makeTask("task-assigned", "Assigned work task");
    const created = makeTask("task-created", "Created work task");
    const overdue = makeTask("task-overdue", "Overdue work task", {
      is_overdue: true,
    });
    const dueSoon = makeTask("task-due-soon", "Due soon work task");
    const completed = makeTask("task-completed", "Completed work task", {
      status: "completed",
    });
    const deadlineTask = makeTask("task-deadline", "Upcoming deadline task");
    const overdueDeadline = makeTask("task-deadline-overdue", "Overdue deadline task", {
      is_overdue: true,
    });
    const project = makeProject("proj-1", "Atlas Project");
    const event = makeEvent("ev-1", "Atlas Event");
    const activity = makeAudit("audit-1", 'Completed task "Assigned work task"', {
      action: "task.completed",
    });
    vi.mocked(dashboardApi.getSummary).mockResolvedValue(
      makeSummary("ws-1", {
        my_work: {
          assigned: [assigned],
          created: [created],
          recently_completed: [completed],
          overdue: [overdue],
          due_soon: [dueSoon],
        },
        upcoming_deadlines: [deadlineTask],
        overdue_deadlines: [overdueDeadline],
        active_projects: [project],
        upcoming_events: [event],
        recent_activity: [activity],
      })
    );

    const user = userEvent.setup();
    renderPath("/app/dashboard");

    expect(await screen.findByText("Welcome, Alex")).toBeInTheDocument();
    expect(
      await screen.findByRole("heading", { name: "My Work" })
    ).toBeInTheDocument();
    const statLabel = (label: string) =>
      screen.getByText(label, { selector: ".stat-label" });
    expect(statLabel("To Do")).toBeInTheDocument();
    expect(statLabel("In Progress")).toBeInTheDocument();
    expect(statLabel("Completed")).toBeInTheDocument();
    expect(statLabel("Blocked")).toBeInTheDocument();
    expect(statLabel("Overdue")).toBeInTheDocument();
    expect(statLabel("Workspace Members")).toBeInTheDocument();
    expect(statLabel("Active Projects")).toBeInTheDocument();
    expect(statLabel("Upcoming Events")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Active Projects" })).toBeInTheDocument();
    expect(screen.getAllByText("4").length).toBeGreaterThan(0);

    // My Work defaults to Assigned to me and switches tabs without refetching.
    const myWork = screen.getByRole("tablist", { name: "My Work groups" });
    expect(within(myWork).getByRole("tab", { name: /Assigned to me/ })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    expect(screen.getByText("Assigned work task")).toBeInTheDocument();
    const summaryCallCount = vi.mocked(dashboardApi.getSummary).mock.calls.length;

    await user.click(within(myWork).getByRole("tab", { name: /Created by me/ }));
    expect(screen.getByText("Created work task")).toBeInTheDocument();
    expect(screen.queryByText("Assigned work task")).not.toBeInTheDocument();
    await user.click(within(myWork).getByRole("tab", { name: /^Overdue/ }));
    expect(screen.getByText("Overdue work task")).toBeInTheDocument();
    await user.click(within(myWork).getByRole("tab", { name: /Due soon/ }));
    expect(screen.getByText("Due soon work task")).toBeInTheDocument();
    await user.click(within(myWork).getByRole("tab", { name: /Recently completed/ }));
    expect(screen.getByText("Completed work task")).toBeInTheDocument();
    expect(vi.mocked(dashboardApi.getSummary)).toHaveBeenCalledTimes(
      summaryCallCount
    );

    // Deadlines clearly separate overdue and upcoming tasks and link to task detail.
    expect(screen.getByText("Upcoming deadline task")).toBeInTheDocument();
    expect(screen.getByText("Overdue deadline task")).toBeInTheDocument();
    const overdueLink = screen.getByRole("link", { name: "Overdue deadline task" });
    expect(overdueLink).toHaveAttribute("href", "/app/tasks/task-deadline-overdue");
    expect(screen.getByRole("link", { name: /Atlas Project/ })).toHaveAttribute(
      "href",
      "/app/projects/proj-1"
    );
    expect(screen.getByText("1/2 active tasks")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Atlas Event/ })).toHaveAttribute(
      "href",
      "/app/events/ev-1"
    );
    expect(screen.getByText("1/2 prep tasks")).toBeInTheDocument();
    expect(screen.getByText("50% ready")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: 'Completed task "Assigned work task"' })).toHaveAttribute(
      "href",
      "/app/tasks/task-1"
    );

    // Date range changes request the backend filter.
    await user.selectOptions(screen.getByLabelText("Dashboard date range"), "week");
    await waitFor(() => {
      expect(dashboardApi.getSummary).toHaveBeenLastCalledWith("ws-1", "week");
    });
  });

  it("renders empty dashboard states, dashboard errors with retry, and viewer read-only UI", async () => {
    const emptySummary = makeSummary("ws-1", {
      counts: {
        total: 0,
        todo: 0,
        in_progress: 0,
        blocked: 0,
        completed: 0,
        overdue: 0,
      },
      overview: { members: 2, active_projects: 0, upcoming_events: 0 },
    });
    vi.mocked(dashboardApi.getSummary).mockResolvedValue(emptySummary);
    const view = renderPath("/app/dashboard");

    expect(await screen.findByText("No assigned tasks")).toBeInTheDocument();
    expect(screen.getByText("No upcoming deadlines")).toBeInTheDocument();
    expect(screen.getByText("No upcoming events")).toBeInTheDocument();
    expect(screen.getByText("No active projects")).toBeInTheDocument();
    expect(screen.getByText("No recent activity")).toBeInTheDocument();
    view.unmount();

    vi.mocked(dashboardApi.getSummary).mockReset();
    vi.mocked(dashboardApi.getSummary).mockRejectedValueOnce(
      new Error("Dashboard is unavailable")
    );
    const errorView = renderPath("/app/dashboard");
    expect(await screen.findByText("Dashboard is unavailable")).toBeInTheDocument();

    vi.mocked(dashboardApi.getSummary).mockResolvedValueOnce(
      makeSummary("ws-1", {
        my_work: {
          assigned: [makeTask("task-viewer", "Viewer visible task")],
          created: [],
          recently_completed: [],
          overdue: [],
          due_soon: [],
        },
      })
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Retry/i }));
    expect(await screen.findByText("Viewer visible task")).toBeInTheDocument();
    errorView.unmount();

    setRole("viewer");
    vi.mocked(dashboardApi.getSummary).mockResolvedValue(
      makeSummary("ws-1", {
        my_work: {
          assigned: [makeTask("task-viewer", "Viewer visible task")],
          created: [],
          recently_completed: [],
          overdue: [],
          due_soon: [],
        },
      })
    );
    renderPath("/app/dashboard");
    expect(await screen.findByText("Viewer visible task")).toBeInTheDocument();
    expect(screen.getByText(/You have view-only access/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Viewer visible task" })).toHaveAttribute(
      "href",
      "/app/tasks/task-viewer"
    );
    expect(screen.queryByRole("button", { name: /Create Task/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Create Project/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Create Event/i })).not.toBeInTheDocument();
  });

  it("prevents stale dashboard responses from overwriting the new workspace", async () => {
    vi.mocked(workspaceApi.list).mockResolvedValue([
      makeWorkspace("ws-1", "Workspace A"),
      makeWorkspace("ws-2", "Workspace B"),
    ]);
    const first = deferred<DashboardSummary>();
    const second = deferred<DashboardSummary>();
    vi.mocked(dashboardApi.getSummary).mockImplementation((workspaceId) =>
      workspaceId === "ws-1" ? first.promise : second.promise
    );

    const user = userEvent.setup();
    renderPath("/app/dashboard");
    await waitFor(() => {
      expect(dashboardApi.getSummary).toHaveBeenCalledWith("ws-1", "all");
    });
    expect(await screen.findByText("Loading dashboard...")).toBeInTheDocument();

    await switchWorkspace(user, "Workspace B");
    await waitFor(() => {
      expect(dashboardApi.getSummary).toHaveBeenCalledWith("ws-2", "all");
    });
    expect(screen.getByText("Loading dashboard...")).toBeInTheDocument();

    second.resolve(
      makeSummary("ws-2", {
        my_work: {
          assigned: [makeTask("task-b", "Workspace B task")],
          created: [],
          recently_completed: [],
          overdue: [],
          due_soon: [],
        },
      })
    );
    expect(await screen.findByText("Workspace B task")).toBeInTheDocument();

    // The old workspace response arrives late and must be ignored.
    first.resolve(
      makeSummary("ws-1", {
        my_work: {
          assigned: [makeTask("task-a", "Workspace A stale task")],
          created: [],
          recently_completed: [],
          overdue: [],
          due_soon: [],
        },
      })
    );
    await waitFor(() => {
      expect(screen.getByText("Workspace B task")).toBeInTheDocument();
    });
    expect(screen.queryByText("Workspace A stale task")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Workspace selector" })).toHaveTextContent(
      "Workspace B"
    );
  });

  it("renders Activity timeline groups, filters, resets filters, and keeps filters during pagination", async () => {
    const today = new Date();
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    yesterday.setHours(12, 0, 0, 0);
    const earlier = new Date();
    earlier.setDate(earlier.getDate() - 4);

    const todayAudit = makeAudit("audit-today", "Today Task activity", {
      action: "task.created",
      entity_type: "task",
      entity_id: "task-1",
      created_at: today.toISOString(),
    });
    const yesterdayAudit = makeAudit("audit-yesterday", "Yesterday Project activity", {
      action: "project.updated",
      entity_type: "project",
      entity_id: "proj-1",
      created_at: yesterday.toISOString(),
    });
    const earlierAudit = makeAudit("audit-earlier", "Earlier Event activity", {
      action: "event.created",
      entity_type: "event",
      entity_id: "ev-1",
      created_at: earlier.toISOString(),
    });
    vi.mocked(auditApi.list).mockImplementation(async (params) => {
      const taskItems = [todayAudit, todayAudit];
      return {
        items:
          params.category === "task"
            ? taskItems
            : [todayAudit, todayAudit, yesterdayAudit, earlierAudit],
        total: 5,
        page: params.page ?? 1,
        page_size: 20,
        total_pages: 2,
      };
    });

    const user = userEvent.setup();
    renderPath("/app/audit");

    expect(await screen.findByRole("heading", { name: "Activity" })).toBeInTheDocument();
    expect(await screen.findByText("Today Task activity")).toBeInTheDocument();
    expect(screen.getAllByText("Today Task activity")).toHaveLength(1);
    expect(screen.getByText("Today")).toBeInTheDocument();
    expect(screen.getByText("Yesterday")).toBeInTheDocument();
    expect(screen.getByText("Earlier")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Yesterday Project activity" })).toHaveAttribute(
      "href",
      "/app/projects/proj-1"
    );
    expect(screen.getByRole("link", { name: "Earlier Event activity" })).toHaveAttribute(
      "href",
      "/app/events/ev-1"
    );
    expect(screen.getByText("Showing page 1 of 2")).toBeInTheDocument();

    await user.selectOptions(
      screen.getByLabelText("Filter activity by type"),
      "task"
    );
    await waitFor(() => {
      expect(auditApi.list).toHaveBeenLastCalledWith(
        expect.objectContaining({
          workspace_id: "ws-1",
          page: 1,
          category: "task",
        })
      );
    });

    await user.selectOptions(
      screen.getByLabelText("Filter activity by user"),
      "user-2"
    );
    await waitFor(() => {
      expect(auditApi.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ category: "task", actor_id: "user-2", page: 1 })
      );
    });

    fireEvent.change(screen.getByLabelText("Activity from date"), {
      target: { value: "2026-12-01" },
    });
    await waitFor(() => {
      expect(auditApi.list).toHaveBeenLastCalledWith(
        expect.objectContaining({
          from_date: "2026-12-01",
          category: "task",
          actor_id: "user-2",
        })
      );
    });
    fireEvent.change(screen.getByLabelText("Activity to date"), {
      target: { value: "2026-12-02" },
    });
    await waitFor(() => {
      expect(auditApi.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ to_date: "2026-12-02" })
      );
    });
    expect(await screen.findByText("Reset Filters")).toBeInTheDocument();

    // Pagination keeps active filters.
    await user.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => {
      expect(auditApi.list).toHaveBeenLastCalledWith(
        expect.objectContaining({
          page: 2,
          category: "task",
          actor_id: "user-2",
          from_date: "2026-12-01",
          to_date: "2026-12-02",
        })
      );
    });

    // Reset Filters clears all filters and returns to page 1.
    await user.click(screen.getByRole("button", { name: "Reset Filters" }));
    await waitFor(() => {
      const calls = vi.mocked(auditApi.list).mock.calls;
      const lastCall = calls[calls.length - 1]?.[0];
      expect(lastCall).toEqual(
        expect.objectContaining({ workspace_id: "ws-1", page: 1 })
      );
      expect(lastCall?.category).toBeUndefined();
      expect(lastCall?.actor_id).toBeUndefined();
      expect(lastCall?.from_date).toBeUndefined();
      expect(lastCall?.to_date).toBeUndefined();
    });
    expect(screen.getByLabelText("Filter activity by type")).toHaveValue("");
    expect(screen.getByLabelText("Filter activity by user")).toHaveValue("");
  });

  it("keeps viewer Activity read-only and only links to authorized resources", async () => {
    setRole("viewer");
    vi.mocked(auditApi.list).mockResolvedValue(
      emptyAuditResponse([
        makeAudit("audit-task", "Viewer task activity", {
          entity_type: "task",
          entity_id: "task-1",
          resource_available: true,
        }),
        makeAudit("audit-project-active", "Active project activity", {
          action: "project.updated",
          entity_type: "project",
          entity_id: "proj-2",
          resource_available: true,
        }),
        makeAudit("audit-project-archived", "Archived project activity", {
          action: "project.archived",
          entity_type: "project",
          entity_id: "proj-9",
          resource_available: true,
        }),
        makeAudit("audit-note", "Restricted note activity", {
          action: "note.created",
          entity_type: "note",
          entity_id: "note-1",
          resource_available: true,
        }),
        makeAudit("audit-missing", "Unavailable task activity", {
          action: "task.updated",
          entity_type: "task",
          entity_id: "task-404",
          resource_available: false,
        }),
      ])
    );

    renderPath("/app/audit");
    expect(await screen.findByText("Viewer task activity")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Viewer task activity" })).toHaveAttribute(
      "href",
      "/app/tasks/task-1"
    );
    expect(screen.getByRole("link", { name: "Active project activity" })).toHaveAttribute(
      "href",
      "/app/projects/proj-2"
    );
    expect(screen.getByText("Archived project activity")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Archived project activity" })).not.toBeInTheDocument();
    expect(screen.getByText("Restricted note activity")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Restricted note activity" })).not.toBeInTheDocument();
    expect(screen.getByText("Unavailable task activity")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Unavailable task activity" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Create Task/i })).not.toBeInTheDocument();
  });

  it("resets Activity filters and prevents stale responses after workspace switching", async () => {
    vi.mocked(workspaceApi.list).mockResolvedValue([
      makeWorkspace("ws-1", "Workspace A"),
      makeWorkspace("ws-2", "Workspace B"),
    ]);
    const first = deferred<AuditLogListResponse>();
    const second = deferred<AuditLogListResponse>();
    vi.mocked(auditApi.list).mockImplementation((params) =>
      params.workspace_id === "ws-1" ? first.promise : second.promise
    );

    const user = userEvent.setup();
    renderPath("/app/audit");
    await waitFor(() => {
      expect(auditApi.list).toHaveBeenCalledWith(
        expect.objectContaining({ workspace_id: "ws-1", page: 1 })
      );
    });
    await screen.findByText("Loading activity history...");

    await user.selectOptions(
      screen.getByLabelText("Filter activity by type"),
      "task"
    );
    await waitFor(() => {
      expect(auditApi.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ workspace_id: "ws-1", category: "task" })
      );
    });

    await switchWorkspace(user, "Workspace B");
    await waitFor(() => {
      expect(auditApi.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ workspace_id: "ws-2", page: 1 })
      );
    });
    expect(screen.getByLabelText("Filter activity by type")).toHaveValue("");

    second.resolve(
      emptyAuditResponse([
        makeAudit("audit-b", "Workspace B activity", {
          workspace_id: "ws-2",
          entity_id: "task-b",
        }),
      ])
    );
    expect(await screen.findByText("Workspace B activity")).toBeInTheDocument();

    first.resolve(
      emptyAuditResponse([
        makeAudit("audit-a", "Workspace A stale activity", {
          workspace_id: "ws-1",
        }),
      ])
    );
    await waitFor(() => {
      expect(screen.getByText("Workspace B activity")).toBeInTheDocument();
    });
    expect(screen.queryByText("Workspace A stale activity")).not.toBeInTheDocument();
  });
});
