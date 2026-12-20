import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../app/App";
import { auditApi } from "../services/auditApi";
import { authApi } from "../services/authApi";
import { eventApi } from "../services/eventApi";
import { noteApi } from "../services/noteApi";
import { notificationApi } from "../services/notificationApi";
import { projectApi } from "../services/projectApi";
import { taskApi } from "../services/taskApi";
import { tokenStorage } from "../services/tokenStorage";
import { workspaceApi } from "../services/workspaceApi";
import type {
  AppNotification,
  AuditLogListResponse,
  Note,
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

vi.mock("../services/projectApi", () => ({
  projectApi: {
    list: vi.fn(),
    get: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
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

const USERS: Record<string, User> = {
  owner: {
    id: "user-1",
    full_name: "Owner One",
    email: "owner@example.com",
    is_active: true,
    is_email_verified: true,
    created_at: "2026-12-01T00:00:00Z",
  },
  admin: {
    id: "user-2",
    full_name: "Admin Two",
    email: "admin@example.com",
    is_active: true,
    is_email_verified: true,
    created_at: "2026-12-01T00:00:00Z",
  },
  member: {
    id: "user-4",
    full_name: "Member User",
    email: "member@example.com",
    is_active: true,
    is_email_verified: true,
    created_at: "2026-12-01T00:00:00Z",
  },
  viewer: {
    id: "user-5",
    full_name: "Viewer User",
    email: "viewer@example.com",
    is_active: true,
    is_email_verified: true,
    created_at: "2026-12-01T00:00:00Z",
  },
};

const ROLE_USER: Record<WorkspaceRole, User> = {
  owner: USERS.owner,
  admin: USERS.admin,
  member: USERS.member,
  viewer: USERS.viewer,
};

const MEMBERS: WorkspaceMember[] = [
  { user_id: "user-1", full_name: "Owner One", email: "owner@example.com", role: "owner", joined_at: "2026-12-01T00:00:00Z" },
  { user_id: "user-2", full_name: "Admin Two", email: "admin@example.com", role: "admin", joined_at: "2026-12-02T00:00:00Z" },
  { user_id: "user-4", full_name: "Member User", email: "member@example.com", role: "member", joined_at: "2026-12-03T00:00:00Z" },
  { user_id: "user-5", full_name: "Viewer User", email: "viewer@example.com", role: "viewer", joined_at: "2026-12-04T00:00:00Z" },
];

function workspace(role: WorkspaceRole): Workspace {
  return {
    id: "ws-1",
    name: "Phase 45 Desk",
    owner_id: role === "owner" ? "user-1" : "user-1",
    role,
    member_count: MEMBERS.length,
    created_at: "2026-12-01T00:00:00Z",
  };
}

const BASE_TASK: Task = {
  id: "task-1",
  workspace_id: "ws-1",
  title: "Ship RBAC UI",
  description: "Apply role controls",
  status: "todo",
  priority: "high",
  due_date: "2026-12-20T12:00:00Z",
  assignee: { user_id: "user-4", full_name: "Member User", email: "member@example.com" },
  project: null,
  event: null,
  created_by: { user_id: "user-1", full_name: "Owner One", email: "owner@example.com" },
  is_overdue: false,
  is_archived: false,
  archived_at: null,
  created_at: "2026-12-10T00:00:00Z",
  updated_at: "2026-12-10T00:00:00Z",
};

const BASE_PROJECT: Project = {
  id: "proj-1",
  workspace_id: "ws-1",
  name: "Website Launch",
  description: "Ship public pages",
  status: "active",
  start_date: "2026-12-01",
  due_date: "2026-12-30",
  member_count: 1,
  members: [{ user_id: "user-1", full_name: "Owner One", email: "owner@example.com" }],
  total_tasks: 1,
  completed_tasks: 0,
  progress_percent: 0,
  created_by: { user_id: "user-1", full_name: "Owner One", email: "owner@example.com" },
  is_archived: false,
  archived_at: null,
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-05T00:00:00Z",
};

const BASE_EVENT: WorkspaceEvent = {
  id: "ev-1",
  workspace_id: "ws-1",
  title: "Launch Kickoff",
  description: "Team kickoff",
  starts_at: "2026-12-22T10:00:00Z",
  ends_at: "2026-12-22T11:30:00Z",
  timezone: "UTC",
  location_or_url: null,
  is_past: false,
  participant_count: 1,
  participants: [{ user_id: "user-1", full_name: "Owner One", email: "owner@example.com" }],
  total_tasks: 0,
  completed_tasks: 0,
  readiness_percent: 0,
  created_by: { user_id: "user-1", full_name: "Owner One", email: "owner@example.com" },
  is_archived: false,
  archived_at: null,
  created_at: "2026-12-02T00:00:00Z",
  updated_at: "2026-12-02T00:00:00Z",
};

const BASE_NOTE: Note = {
  id: "note-1",
  workspace_id: "ws-1",
  title: "Owner Note",
  content: "Owner content",
  project: null,
  event: null,
  created_by: { user_id: "user-1", full_name: "Owner One", email: "owner@example.com" },
  created_at: "2026-12-10T00:00:00Z",
  updated_at: "2026-12-10T00:00:00Z",
};

const MEMBER_NOTE: Note = {
  ...BASE_NOTE,
  id: "note-2",
  title: "Member Note",
  created_by: { user_id: "user-4", full_name: "Member User", email: "member@example.com" },
};

const NOTIFICATION_A: AppNotification = {
  id: "notif-a",
  user_id: "user-1",
  workspace_id: "ws-1",
  type: "task_assigned",
  title: "Poll toast title",
  message: "A new task was assigned.",
  related_entity_type: "task",
  related_entity_id: "task-1",
  is_read: false,
  created_at: "2026-12-15T10:00:00Z",
};

const NOTIFICATION_B: AppNotification = {
  ...NOTIFICATION_A,
  id: "notif-b",
  title: "Focus refresh title",
  message: "Refreshed on focus.",
};

const AUDIT_RESPONSE: AuditLogListResponse = {
  items: [
    {
      id: "audit-1",
      workspace_id: "ws-1",
      action: "task.created",
      entity_type: "task",
      entity_id: "task-1",
      summary: 'Created task "Ship RBAC UI"',
      details: null,
      actor: { user_id: "user-1", full_name: "Owner One", email: "owner@example.com" },
      created_at: "2026-12-10T00:00:00Z",
    },
  ],
  total: 1,
  page: 1,
  page_size: 20,
  total_pages: 1,
};

function renderPath(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>
  );
}

function setRole(role: WorkspaceRole) {
  vi.mocked(authApi.getMe).mockResolvedValue(ROLE_USER[role]);
  vi.mocked(workspaceApi.list).mockResolvedValue([workspace(role)]);
}

function mockEmptyLists() {
  vi.mocked(taskApi.list).mockResolvedValue({
    items: [BASE_TASK],
    total: 1,
    page: 1,
    page_size: 10,
    total_pages: 1,
  });
  vi.mocked(projectApi.list).mockResolvedValue({
    items: [BASE_PROJECT],
    total: 1,
    page: 1,
    page_size: 9,
    total_pages: 1,
  });
  vi.mocked(eventApi.list).mockResolvedValue({
    items: [BASE_EVENT],
    total: 1,
    page: 1,
    page_size: 9,
    total_pages: 1,
  });
  vi.mocked(noteApi.list).mockResolvedValue({
    items: [BASE_NOTE],
    total: 1,
    page: 1,
    page_size: 9,
    total_pages: 1,
  });
}

describe("Phase 4.5 RBAC lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    tokenStorage.set("valid-jwt");
    vi.mocked(workspaceApi.listMembers).mockResolvedValue(MEMBERS);
    vi.mocked(authApi.getEmailPreferences).mockResolvedValue({
      workspace_emails: true,
      task_emails: true,
      project_emails: true,
      calendar_emails: true,
    });
    vi.mocked(notificationApi.list).mockResolvedValue({
      items: [],
      unread_count: 0,
      total: 0,
      page: 1,
      page_size: 10,
      total_pages: 1,
    });
    vi.mocked(auditApi.list).mockResolvedValue(AUDIT_RESPONSE);
    mockEmptyLists();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("shows the assignee filter and hides own name and viewers from individual options", async () => {
    setRole("member");
    renderPath("/app/tasks");
    expect(await screen.findByText("Ship RBAC UI")).toBeInTheDocument();

    const assigneeFilter = screen.getByLabelText("Filter by assignee");
    expect(
      within(assigneeFilter).getByRole("option", { name: "Assigned to me" })
    ).toBeInTheDocument();
    expect(
      within(assigneeFilter).getByRole("option", { name: "Admin Two" })
    ).toBeInTheDocument();
    expect(
      within(assigneeFilter).queryByRole("option", { name: "Member User" })
    ).not.toBeInTheDocument();
    expect(
      within(assigneeFilter).queryByRole("option", { name: "Viewer User" })
    ).not.toBeInTheDocument();
  });

  it("hides the assigned-to-me filter for viewers", async () => {
    setRole("viewer");
    renderPath("/app/tasks");
    expect(await screen.findByText("Ship RBAC UI")).toBeInTheDocument();
    const assigneeFilter = screen.getByLabelText("Filter by assignee");
    expect(
      within(assigneeFilter).queryByRole("option", { name: "Assigned to me" })
    ).not.toBeInTheDocument();
    expect(screen.getByText(/You have view-only access/i)).toBeInTheDocument();
  });

  it("lets Owner archive, filter archived, and restore projects", async () => {
    setRole("owner");
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const archivedProject: Project = {
      ...BASE_PROJECT,
      status: "active",
      is_archived: true,
      archived_at: "2026-12-12T00:00:00Z",
    };
    vi.mocked(projectApi.list).mockImplementation(async (params) => ({
      items: [params.status === "archived" ? archivedProject : BASE_PROJECT],
      total: 1,
      page: 1,
      page_size: 9,
      total_pages: 1,
    }));
    vi.mocked(projectApi.archive).mockResolvedValue(archivedProject);
    vi.mocked(projectApi.restore).mockResolvedValue(BASE_PROJECT);

    const user = userEvent.setup();
    renderPath("/app/projects");
    expect(await screen.findByText("Website Launch")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Archive Website Launch" }));
    await waitFor(() => {
      expect(projectApi.archive).toHaveBeenCalledWith("proj-1");
    });

    await user.selectOptions(
      screen.getByLabelText("Filter projects by status"),
      "archived"
    );
    await waitFor(() => {
      expect(projectApi.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: "archived" })
      );
    });
    const restoreButton = await screen.findByRole("button", {
      name: "Restore Website Launch",
    });
    await user.click(restoreButton);
    await waitFor(() => {
      expect(projectApi.restore).toHaveBeenCalledWith("proj-1");
    });
  });

  it("lets Owner archive and view archived events, while Admin only manages participants", async () => {
    setRole("owner");
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.mocked(eventApi.archive).mockResolvedValue({
      ...BASE_EVENT,
      is_archived: true,
      archived_at: "2026-12-12T00:00:00Z",
    });
    const owner = userEvent.setup();
    const ownerView = renderPath("/app/events");
    expect(await screen.findByText("Launch Kickoff")).toBeInTheDocument();
    await owner.click(screen.getByRole("button", { name: "Archive Launch Kickoff" }));
    await waitFor(() => {
      expect(eventApi.archive).toHaveBeenCalledWith("ev-1");
    });
    const showArchived = screen.getByLabelText("Show archived");
    await owner.click(showArchived);
    await waitFor(() => {
      expect(eventApi.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ archived: true })
      );
    });
    ownerView.unmount();

    setRole("admin");
    renderPath("/app/events");
    expect(await screen.findByText("Launch Kickoff")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Manage participants for Launch Kickoff" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /New Event/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Archive Launch Kickoff" })
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Show archived")).not.toBeInTheDocument();
  });

  it("shows project manage controls to Admin but not Owner-only project creation or editing", async () => {
    setRole("admin");
    renderPath("/app/projects");
    expect(await screen.findByText("Website Launch")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Manage members for Website Launch" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /New Project/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Edit Website Launch" })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Archive Website Launch" })
    ).not.toBeInTheDocument();
  });

  it("restricts note editing and deletion to the note creator", async () => {
    setRole("member");
    vi.mocked(noteApi.list).mockResolvedValue({
      items: [BASE_NOTE, MEMBER_NOTE],
      total: 2,
      page: 1,
      page_size: 9,
      total_pages: 1,
    });
    const listView = renderPath("/app/notes");
    expect(await screen.findByText("Owner Note")).toBeInTheDocument();
    expect(screen.getByText("Member Note")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Edit Owner Note" })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Delete Owner Note" })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Edit Member Note" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Delete Member Note" })
    ).toBeInTheDocument();
    listView.unmount();

    vi.mocked(noteApi.get).mockResolvedValue(BASE_NOTE);
    renderPath("/app/notes/note-1");
    expect(await screen.findByRole("heading", { name: "Owner Note" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Edit Note/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Delete/i })
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/Only the note creator can edit or delete this note/i)
    ).toBeInTheDocument();
  });

  it("blocks viewers from notes and hides the Notes navigation item", async () => {
    setRole("viewer");
    const notesView = renderPath("/app/notes/note-1");
    expect(
      await screen.findByText(/Notes are not available/i)
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Notes", { selector: ".nav-item" })
    ).not.toBeInTheDocument();
    notesView.unmount();

    renderPath("/app/audit");
    expect(
      await screen.findByRole("heading", { name: "Activity" })
    ).toBeInTheDocument();
    expect(await screen.findByText('Created task "Ship RBAC UI"')).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Activity/i })
    ).toBeInTheDocument();
  });

  it("polls notifications, updates the unread badge, shows one toast per new item, and refreshes on focus", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    setRole("owner");
    let currentItems: AppNotification[] = [];
    vi.mocked(notificationApi.list).mockImplementation(async () => ({
      items: currentItems,
      unread_count: currentItems.length,
      total: currentItems.length,
      page: 1,
      page_size: 10,
      total_pages: 1,
    }));
    renderPath("/app/tasks");
    expect(await screen.findByText("Ship RBAC UI")).toBeInTheDocument();
    await waitFor(() => expect(notificationApi.list).toHaveBeenCalled());
    expect(
      screen.queryByText("Poll toast title")
    ).not.toBeInTheDocument();

    currentItems = [NOTIFICATION_A];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    await waitFor(() => {
      expect(screen.getByText("Poll toast title")).toBeInTheDocument();
    });
    const bell = screen.getByRole("button", { name: "Notifications" });
    expect(within(bell).getByText("1")).toBeInTheDocument();

    // Toast expires after 6s. The same notification is not toasted again on the next poll.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    await waitFor(() => {
      expect(screen.queryByText("Poll toast title")).not.toBeInTheDocument();
    });
    expect(within(bell).getByText("1")).toBeInTheDocument();

    // Focus refresh picks up a new notification and updates the badge.
    currentItems = [NOTIFICATION_B, NOTIFICATION_A];
    await act(async () => {
      fireEvent.focus(window);
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(screen.getByText("Focus refresh title")).toBeInTheDocument();
    });
    expect(within(bell).getByText("2")).toBeInTheDocument();
  });
});
