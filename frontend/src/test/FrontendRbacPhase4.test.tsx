import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../app/App";
import {
  ROLE_CAPABILITIES,
  canManageTargetRole,
  hasCapability,
  type Capability,
} from "../app/permissions";
import { ApiError } from "../services/apiClient";
import { authApi } from "../services/authApi";
import { eventApi } from "../services/eventApi";
import { noteApi } from "../services/noteApi";
import { notificationApi } from "../services/notificationApi";
import { projectApi } from "../services/projectApi";
import { taskApi } from "../services/taskApi";
import { tokenStorage } from "../services/tokenStorage";
import { workspaceApi } from "../services/workspaceApi";
import type {
  Note,
  Project,
  Task,
  User,
  Workspace,
  WorkspaceEvent,
  WorkspaceInvitation,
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

const USERS: Record<string, User> = {
  "user-1": {
    id: "user-1",
    full_name: "Owner One",
    email: "owner@example.com",
    is_active: true,
    is_email_verified: true,
    created_at: "2026-12-01T00:00:00Z",
  },
  "user-2": {
    id: "user-2",
    full_name: "Admin Two",
    email: "admin2@example.com",
    is_active: true,
    is_email_verified: true,
    created_at: "2026-12-01T00:00:00Z",
  },
  "user-3": {
    id: "user-3",
    full_name: "Admin Three",
    email: "admin3@example.com",
    is_active: true,
    is_email_verified: true,
    created_at: "2026-12-01T00:00:00Z",
  },
  "user-4": {
    id: "user-4",
    full_name: "Member User",
    email: "member@example.com",
    is_active: true,
    is_email_verified: true,
    created_at: "2026-12-01T00:00:00Z",
  },
  "user-5": {
    id: "user-5",
    full_name: "Viewer User",
    email: "viewer@example.com",
    is_active: true,
    is_email_verified: true,
    created_at: "2026-12-01T00:00:00Z",
  },
};

function makeWorkspace(
  role: WorkspaceRole,
  id = "ws-1",
  name = "Personal Desk",
  ownerId = "user-1"
): Workspace {
  return {
    id,
    name,
    owner_id: ownerId,
    role,
    member_count: 5,
    created_at: "2026-12-01T00:00:00Z",
  };
}

const ALL_MEMBERS: WorkspaceMember[] = [
  {
    user_id: "user-1",
    full_name: "Owner One",
    email: "owner@example.com",
    role: "owner",
    joined_at: "2026-12-01T00:00:00Z",
  },
  {
    user_id: "user-2",
    full_name: "Admin Two",
    email: "admin2@example.com",
    role: "admin",
    joined_at: "2026-12-02T00:00:00Z",
  },
  {
    user_id: "user-3",
    full_name: "Admin Three",
    email: "admin3@example.com",
    role: "admin",
    joined_at: "2026-12-03T00:00:00Z",
  },
  {
    user_id: "user-4",
    full_name: "Member User",
    email: "member@example.com",
    role: "member",
    joined_at: "2026-12-04T00:00:00Z",
  },
  {
    user_id: "user-5",
    full_name: "Viewer User",
    email: "viewer@example.com",
    role: "viewer",
    joined_at: "2026-12-05T00:00:00Z",
  },
];

const VIEWER_INVITE: WorkspaceInvitation = {
  id: "inv-viewer",
  workspace_id: "ws-1",
  email: "viewer-invite@example.com",
  role: "viewer",
  token: "viewer-token-123",
  status: "pending",
  invited_by_name: "Owner One",
  created_at: "2026-12-12T00:00:00Z",
  accepted_at: null,
};

const SAMPLE_TASK: Task = {
  id: "task-1",
  workspace_id: "ws-1",
  title: "Ship RBAC UI",
  description: "Apply role controls to shared resources",
  status: "todo",
  priority: "high",
  due_date: "2026-12-20T12:00:00Z",
  assignee: {
    user_id: "user-4",
    full_name: "Member User",
    email: "member@example.com",
  },
  project: null,
  event: null,
  created_by: {
    user_id: "user-1",
    full_name: "Owner One",
    email: "owner@example.com",
  },
  is_overdue: false,
  is_archived: false,
  archived_at: null,
  created_at: "2026-12-10T00:00:00Z",
  updated_at: "2026-12-10T00:00:00Z",
};

const SAMPLE_PROJECT: Project = {
  id: "proj-1",
  workspace_id: "ws-1",
  name: "Website Launch",
  description: "Ship public pages",
  status: "active",
  start_date: "2026-12-01",
  due_date: "2026-12-30",
  member_count: 1,
  members: [
    {
      user_id: "user-1",
      full_name: "Owner One",
      email: "owner@example.com",
    },
  ],
  total_tasks: 1,
  completed_tasks: 0,
  progress_percent: 0,
  created_by: {
    user_id: "user-1",
    full_name: "Owner One",
    email: "owner@example.com",
  },
  is_archived: false,
  archived_at: null,
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-05T00:00:00Z",
};

const SAMPLE_EVENT: WorkspaceEvent = {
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
  participants: [
    {
      user_id: "user-1",
      full_name: "Owner One",
      email: "owner@example.com",
    },
  ],
  total_tasks: 0,
  completed_tasks: 0,
  readiness_percent: 0,
  created_by: {
    user_id: "user-1",
    full_name: "Owner One",
    email: "owner@example.com",
  },
  is_archived: false,
  archived_at: null,
  created_at: "2026-12-02T00:00:00Z",
  updated_at: "2026-12-02T00:00:00Z",
};

const SAMPLE_NOTE: Note = {
  id: "note-1",
  workspace_id: "ws-1",
  title: "Sprint Notes",
  content: "RBAC rollout notes",
  project: null,
  event: null,
  created_by: {
    user_id: "user-1",
    full_name: "Owner One",
    email: "owner@example.com",
  },
  created_at: "2026-12-10T00:00:00Z",
  updated_at: "2026-12-10T00:00:00Z",
};

function renderPath(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>
  );
}

describe("Frontend RBAC Phase 4", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    tokenStorage.set("valid-jwt");

    vi.mocked(authApi.getMe).mockResolvedValue(USERS["user-1"]);
    vi.mocked(authApi.getEmailPreferences).mockResolvedValue({
      workspace_emails: true,
      task_emails: true,
      project_emails: true,
      calendar_emails: true,
    });
    vi.mocked(authApi.updateEmailPreferences).mockResolvedValue({
      workspace_emails: true,
      task_emails: true,
      project_emails: true,
      calendar_emails: true,
    });

    vi.mocked(workspaceApi.list).mockResolvedValue([makeWorkspace("owner")]);
    vi.mocked(workspaceApi.listMembers).mockResolvedValue(ALL_MEMBERS);
    vi.mocked(workspaceApi.listInvitations).mockResolvedValue([VIEWER_INVITE]);
    vi.mocked(workspaceApi.createInvitation).mockResolvedValue(VIEWER_INVITE);
    vi.mocked(workspaceApi.updateMemberRole).mockResolvedValue({
      ...ALL_MEMBERS[3],
      role: "viewer",
    });
    vi.mocked(workspaceApi.removeMember).mockResolvedValue(undefined);
    vi.mocked(workspaceApi.revokeInvitation).mockResolvedValue(undefined);
    vi.mocked(workspaceApi.transferOwnership).mockResolvedValue(
      makeWorkspace("admin")
    );

    vi.mocked(taskApi.list).mockResolvedValue({
      items: [SAMPLE_TASK],
      total: 1,
      page: 1,
      page_size: 10,
      total_pages: 1,
    });
    vi.mocked(taskApi.get).mockResolvedValue(SAMPLE_TASK);
    vi.mocked(taskApi.create).mockResolvedValue({
      ...SAMPLE_TASK,
      id: "task-created",
      title: "Member created task",
    });
    vi.mocked(taskApi.update).mockResolvedValue({
      ...SAMPLE_TASK,
      status: "completed",
    });
    vi.mocked(taskApi.remove).mockResolvedValue(undefined);

    vi.mocked(projectApi.list).mockResolvedValue({
      items: [SAMPLE_PROJECT],
      total: 1,
      page: 1,
      page_size: 9,
      total_pages: 1,
    });
    vi.mocked(projectApi.create).mockResolvedValue(SAMPLE_PROJECT);
    vi.mocked(projectApi.update).mockResolvedValue(SAMPLE_PROJECT);
    vi.mocked(projectApi.archive).mockResolvedValue({
      ...SAMPLE_PROJECT,
      is_archived: true,
      archived_at: "2026-12-12T00:00:00Z",
    });
    vi.mocked(projectApi.restore).mockResolvedValue(SAMPLE_PROJECT);

    vi.mocked(eventApi.list).mockResolvedValue({
      items: [SAMPLE_EVENT],
      total: 1,
      page: 1,
      page_size: 9,
      total_pages: 1,
    });
    vi.mocked(eventApi.create).mockResolvedValue(SAMPLE_EVENT);
    vi.mocked(eventApi.update).mockResolvedValue(SAMPLE_EVENT);
    vi.mocked(eventApi.archive).mockResolvedValue({
      ...SAMPLE_EVENT,
      is_archived: true,
      archived_at: "2026-12-12T00:00:00Z",
    });
    vi.mocked(eventApi.restore).mockResolvedValue(SAMPLE_EVENT);

    vi.mocked(noteApi.list).mockResolvedValue({
      items: [SAMPLE_NOTE],
      total: 1,
      page: 1,
      page_size: 9,
      total_pages: 1,
    });
    vi.mocked(noteApi.create).mockResolvedValue(SAMPLE_NOTE);
    vi.mocked(noteApi.update).mockResolvedValue(SAMPLE_NOTE);
    vi.mocked(noteApi.remove).mockResolvedValue(undefined);

    vi.mocked(notificationApi.list).mockResolvedValue({
      items: [],
      unread_count: 0,
      total: 0,
      page: 1,
      page_size: 5,
      total_pages: 1,
    });
    vi.mocked(notificationApi.markRead).mockResolvedValue({
      id: "notif-1",
      user_id: "user-1",
      workspace_id: "ws-1",
      type: "task_assigned",
      title: "Task assigned",
      message: "Assigned task",
      related_entity_type: "task",
      related_entity_id: "task-1",
      is_read: true,
      created_at: "2026-12-10T00:00:00Z",
    });
    vi.mocked(notificationApi.markAllRead).mockResolvedValue({
      marked_count: 0,
    });
  });

  it("mirrors the backend role capability matrix and target-role rules", () => {
    const cases: Array<[WorkspaceRole, Capability, boolean]> = [
      ["owner", "workspace.manage_settings", true],
      ["owner", "workspace.invite_members", true],
      ["owner", "workspace.manage_roles", true],
      ["owner", "workspace.manage_members", true],
      ["owner", "workspace.transfer_ownership", true],
      ["owner", "workspace.delete", true],
      ["owner", "task.create", true],
      ["owner", "task.edit_details", true],
      ["owner", "task.change_status", true],
      ["owner", "task.reassign", true],
      ["owner", "project.create", true],
      ["owner", "project.edit", true],
      ["owner", "project.manage_members", true],
      ["owner", "project.archive", true],
      ["owner", "event.create", true],
      ["owner", "event.edit", true],
      ["owner", "event.archive", true],
      ["owner", "note.view", true],
      ["owner", "note.create", true],
      ["owner", "audit.view", true],
      ["admin", "workspace.manage_settings", true],
      ["admin", "workspace.invite_members", true],
      ["admin", "workspace.manage_roles", true],
      ["admin", "workspace.manage_members", true],
      ["admin", "workspace.transfer_ownership", false],
      ["admin", "workspace.delete", false],
      ["admin", "task.create", true],
      ["admin", "task.edit_details", true],
      ["admin", "project.create", false],
      ["admin", "project.edit", false],
      ["admin", "project.manage_members", true],
      ["admin", "project.archive", false],
      ["admin", "event.create", false],
      ["admin", "event.edit", false],
      ["admin", "event.manage_participants", true],
      ["admin", "event.archive", false],
      ["admin", "note.view", true],
      ["admin", "audit.view", true],
      ["member", "workspace.view", true],
      ["member", "task.create", true],
      ["member", "task.edit_details", true],
      ["member", "task.change_status", true],
      ["member", "task.reassign", true],
      ["member", "project.create", false],
      ["member", "project.edit", false],
      ["member", "project.manage_members", false],
      ["member", "project.archive", false],
      ["member", "event.create", false],
      ["member", "event.edit", false],
      ["member", "event.manage_participants", false],
      ["member", "event.archive", false],
      ["member", "note.view", true],
      ["member", "note.create", true],
      ["member", "audit.view", true],
      ["member", "workspace.manage_settings", false],
      ["member", "workspace.invite_members", false],
      ["member", "workspace.manage_members", false],
      ["viewer", "workspace.view", true],
      ["viewer", "task.view", true],
      ["viewer", "project.view", true],
      ["viewer", "event.view", true],
      ["viewer", "audit.view", true],
      ["viewer", "task.create", false],
      ["viewer", "task.edit_details", false],
      ["viewer", "task.change_status", false],
      ["viewer", "task.reassign", false],
      ["viewer", "project.create", false],
      ["viewer", "project.edit", false],
      ["viewer", "event.create", false],
      ["viewer", "event.edit", false],
      ["viewer", "event.archive", false],
      ["viewer", "note.view", false],
      ["viewer", "note.create", false],
      ["viewer", "resource.create", false],
      ["viewer", "resource.edit", false],
      ["viewer", "resource.delete", false],
      ["viewer", "workspace.manage_settings", false],
    ];

    for (const [role, capability, expected] of cases) {
      expect(hasCapability(role, capability)).toBe(expected);
      expect(ROLE_CAPABILITIES[role].has(capability)).toBe(expected);
    }

    expect(canManageTargetRole("owner", "admin")).toBe(true);
    expect(canManageTargetRole("owner", "member")).toBe(true);
    expect(canManageTargetRole("owner", "viewer")).toBe(true);
    expect(canManageTargetRole("owner", "owner")).toBe(false);
    expect(canManageTargetRole("admin", "admin")).toBe(false);
    expect(canManageTargetRole("admin", "owner")).toBe(false);
    expect(canManageTargetRole("admin", "member")).toBe(true);
    expect(canManageTargetRole("admin", "viewer")).toBe(true);
    expect(canManageTargetRole("member", "viewer")).toBe(false);
    expect(canManageTargetRole("viewer", "member")).toBe(false);
  });

  it("Owner invites a Viewer and changes member roles including Viewer", async () => {
    vi.mocked(workspaceApi.createInvitation).mockResolvedValue({
      ...VIEWER_INVITE,
      id: "inv-viewer-2",
      email: "new-viewer@example.com",
      role: "viewer",
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);

    const user = userEvent.setup();
    renderPath("/app/team");

    expect(await screen.findByText("viewer-invite@example.com")).toBeInTheDocument();
    expect(screen.getAllByText("viewer").length).toBeGreaterThan(0);
    expect(
      screen.getByRole("button", { name: /Transfer Ownership/i })
    ).toBeInTheDocument();

    await user.click(
      screen.getAllByRole("button", { name: /Invite Member/i })[0]
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Invite Workspace Member",
    });
    await user.type(
      within(dialog).getByLabelText(/Email Address/i),
      "new-viewer@example.com"
    );
    await user.selectOptions(within(dialog).getByLabelText("Role"), "viewer");
    await user.click(
      within(dialog).getByRole("button", { name: /Send Invitation/i })
    );

    await waitFor(() => {
      expect(workspaceApi.createInvitation).toHaveBeenCalledWith(
        "ws-1",
        "new-viewer@example.com",
        "viewer"
      );
    });

    await user.selectOptions(
      screen.getByLabelText("Role for Member User"),
      "viewer"
    );
    await waitFor(() => {
      expect(workspaceApi.updateMemberRole).toHaveBeenCalledWith(
        "ws-1",
        "user-4",
        "viewer"
      );
    });
  });

  it("Owner transfers ownership, refreshes workspace role, and loses owner-only controls", async () => {
    let currentWorkspace = makeWorkspace("owner");
    vi.mocked(workspaceApi.list).mockImplementation(async () => [
      currentWorkspace,
    ]);
    vi.mocked(workspaceApi.transferOwnership).mockImplementation(async () => {
      currentWorkspace = makeWorkspace("admin");
      return currentWorkspace;
    });

    const user = userEvent.setup();
    renderPath("/app/team");

    expect(
      await screen.findByRole("button", { name: /Transfer Ownership/i })
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: /Transfer Ownership/i })
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Transfer Workspace Ownership",
    });
    expect(
      within(dialog).getByText(/will become an Admin/i)
    ).toBeInTheDocument();

    await user.selectOptions(
      within(dialog).getByLabelText("New Owner"),
      "user-2"
    );
    await user.type(
      within(dialog).getByLabelText(/Type Personal Desk to confirm/i),
      "Personal Desk"
    );
    await user.click(
      within(dialog).getByRole("button", { name: /Transfer Ownership/i })
    );

    await waitFor(() => {
      expect(workspaceApi.transferOwnership).toHaveBeenCalledWith(
        "ws-1",
        "user-2"
      );
    });
    expect(
      await screen.findByText(/Ownership transferred to Admin Two/i)
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: /Transfer Ownership/i })
      ).not.toBeInTheDocument();
    });
    expect(
      screen.getAllByRole("button", { name: /Invite Member/i }).length
    ).toBeGreaterThan(0);
  });

  it("Admin cannot manage Owner or another Admin, can manage lower roles, invite Viewer, and use shared resources", async () => {
    vi.mocked(authApi.getMe).mockResolvedValue(USERS["user-2"]);
    vi.mocked(workspaceApi.list).mockResolvedValue([
      makeWorkspace("admin", "ws-1", "Personal Desk", "user-1"),
    ]);

    const user = userEvent.setup();
    const teamView = renderPath("/app/team");

    expect(await screen.findByText("Owner One")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Transfer Ownership/i })
    ).not.toBeInTheDocument();

    expect(screen.queryByLabelText("Role for Owner One")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Role for Admin Two")).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("Role for Admin Three")
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Role for Member User")).toBeInTheDocument();
    expect(screen.queryByLabelText("Role for Viewer User")).toBeInTheDocument();

    expect(
      screen.queryByRole("button", { name: "Remove Owner One" })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Remove Admin Two" })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Remove Admin Three" })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Remove Member User" })
    ).toBeInTheDocument();

    await user.click(
      screen.getAllByRole("button", { name: /Invite Member/i })[0]
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Invite Workspace Member",
    });
    await user.type(
      within(dialog).getByLabelText(/Email Address/i),
      "viewer-invite@example.com"
    );
    await user.selectOptions(within(dialog).getByLabelText("Role"), "viewer");
    await user.click(
      within(dialog).getByRole("button", { name: /Send Invitation/i })
    );
    await waitFor(() => {
      expect(workspaceApi.createInvitation).toHaveBeenCalledWith(
        "ws-1",
        "viewer-invite@example.com",
        "viewer"
      );
    });

    teamView.unmount();

    renderPath("/app/tasks");
    expect(await screen.findByText("Ship RBAC UI")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /New Task/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Edit Ship RBAC UI/i })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Delete Ship RBAC UI/i })
    ).not.toBeInTheDocument();
  });

  it("Member can create tasks and notes but cannot manage workspace, projects, or events", async () => {
    vi.mocked(authApi.getMe).mockResolvedValue(USERS["user-4"]);
    vi.mocked(workspaceApi.list).mockResolvedValue([makeWorkspace("member")]);
    vi.mocked(taskApi.update).mockResolvedValue(SAMPLE_TASK);
    vi.spyOn(window, "confirm").mockReturnValue(true);

    const user = userEvent.setup();
    const teamView = renderPath("/app/team");
    expect(await screen.findByText("Member User")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Invite Member/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Transfer Ownership/i })
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Actions")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Role for Viewer User")).not.toBeInTheDocument();
    expect(
      screen.getByText(/Only owners and admins can invite or manage members/i)
    ).toBeInTheDocument();
    teamView.unmount();

    const tasksView = renderPath("/app/tasks");
    expect(await screen.findByText("Ship RBAC UI")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /New Task/i }));
    const createDialog = await screen.findByRole("dialog", {
      name: "Create Task",
    });
    await user.type(
      within(createDialog).getByLabelText(/Title/i),
      "Member created task"
    );
    await user.click(
      within(createDialog).getByRole("button", { name: /Save Task/i })
    );
    await waitFor(() => {
      expect(taskApi.create).toHaveBeenCalledWith(
        expect.objectContaining({
          workspace_id: "ws-1",
          title: "Member created task",
        })
      );
    });

    expect(
      screen.queryByRole("button", { name: /Edit Ship RBAC UI/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Delete Ship RBAC UI/i })
    ).not.toBeInTheDocument();
    tasksView.unmount();

    const projectsView = renderPath("/app/projects");
    expect(await screen.findByText("Website Launch")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /New Project/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Edit Website Launch/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Delete Website Launch/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Archive Website Launch/i })
    ).not.toBeInTheDocument();
    projectsView.unmount();

    const eventsView = renderPath("/app/events");
    expect(await screen.findByText("Launch Kickoff")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /New Event/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Edit Launch Kickoff/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Delete Launch Kickoff/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Archive Launch Kickoff/i })
    ).not.toBeInTheDocument();
    eventsView.unmount();

    renderPath("/app/notes");
    expect(await screen.findByText("Sprint Notes")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /New Note/i })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Edit Sprint Notes/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Delete Sprint Notes/i })
    ).not.toBeInTheDocument();
  });

  it("Viewer gets read-only resource screens and direct create URLs are blocked", async () => {
    vi.mocked(authApi.getMe).mockResolvedValue(USERS["user-5"]);
    vi.mocked(workspaceApi.list).mockResolvedValue([makeWorkspace("viewer")]);

    const tasksView = renderPath("/app/tasks?new=1");
    expect(await screen.findByText("Ship RBAC UI")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /New Task/i })
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Edit Ship RBAC UI/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Delete Ship RBAC UI/i })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("checkbox", {
        name: /Mark Ship RBAC UI as complete/i,
      })
    ).toBeDisabled();
    expect(screen.getByText(/You have view-only access/i)).toBeInTheDocument();
    tasksView.unmount();

    const taskDetailView = renderPath("/app/tasks/task-1");
    expect(
      await screen.findByRole("heading", { name: "Ship RBAC UI" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Mark Complete/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Edit Task/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Delete Task/i })
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText("Change Status")).toBeDisabled();
    expect(screen.getByLabelText("Assignee")).toBeDisabled();
    taskDetailView.unmount();

    const projectsView = renderPath("/app/projects");
    expect(await screen.findByText("Website Launch")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /New Project/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Edit Website Launch/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Delete Website Launch/i })
    ).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open" })).toBeInTheDocument();
    projectsView.unmount();

    const eventsView = renderPath("/app/events");
    expect(await screen.findByText("Launch Kickoff")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /New Event/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Edit Launch Kickoff/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Delete Launch Kickoff/i })
    ).not.toBeInTheDocument();
    eventsView.unmount();

    const notesView = renderPath("/app/notes");
    expect(
      await screen.findByText(/Notes are not available/i)
    ).toBeInTheDocument();
    expect(screen.queryByText("Sprint Notes")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /New Note/i })
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Notes", { selector: ".nav-item" })).not.toBeInTheDocument();
    notesView.unmount();
  });

  it("Viewer cannot access invitation, member management, or workspace settings controls", async () => {
    vi.mocked(authApi.getMe).mockResolvedValue(USERS["user-5"]);
    vi.mocked(workspaceApi.list).mockResolvedValue([makeWorkspace("viewer")]);

    const teamView = renderPath("/app/team");
    expect(await screen.findByText("Viewer User")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Invite Member/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Transfer Ownership/i })
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Actions")).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Pending Invitations/i)
    ).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("Role for Member User")
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Remove Member User" })
    ).not.toBeInTheDocument();
    teamView.unmount();

    renderPath("/app/settings");
    expect(
      await screen.findByRole("heading", { name: "Settings" })
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Workspace Name")).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: /Save Settings/i })
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Danger Zone")).not.toBeInTheDocument();
    expect(
      screen.getByText(/Only workspace owners or admins can edit workspace/i)
    ).toBeInTheDocument();
  });

  it("switches workspaces and recalculates permissions for the active workspace", async () => {
    localStorage.setItem("smartdesk_active_workspace_id", "ws-1");
    vi.mocked(workspaceApi.list).mockResolvedValue([
      makeWorkspace("owner", "ws-1", "Owner Desk"),
      makeWorkspace("viewer", "ws-2", "Viewer Board"),
    ]);

    const user = userEvent.setup();
    renderPath("/app/tasks");

    expect(await screen.findByText("Ship RBAC UI")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /New Task/i })
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Workspace selector" }));
    await user.click(
      await screen.findByRole("menuitem", { name: /Viewer Board/i })
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: /New Task/i })
      ).not.toBeInTheDocument();
    });
    expect(screen.getByText(/You have view-only access/i)).toBeInTheDocument();
  });

  it("refreshes stale permissions on window focus and after a 403 response", async () => {
    let currentWorkspace = makeWorkspace("owner");
    vi.mocked(workspaceApi.list).mockImplementation(async () => [
      currentWorkspace,
    ]);

    const user = userEvent.setup();
    const focusView = renderPath("/app/team");
    expect(
      await screen.findByRole("button", { name: /Transfer Ownership/i })
    ).toBeInTheDocument();

    currentWorkspace = makeWorkspace("admin");
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: /Transfer Ownership/i })
      ).not.toBeInTheDocument();
    });
    focusView.unmount();

    vi.mocked(authApi.getMe).mockResolvedValue(USERS["user-2"]);
    currentWorkspace = makeWorkspace("admin");
    vi.mocked(workspaceApi.updateMemberRole).mockImplementation(async () => {
      currentWorkspace = makeWorkspace("member");
      throw new ApiError(403, "You do not have permission to change roles.");
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);

    renderPath("/app/team");
    expect(
      await screen.findByRole("button", { name: /Invite Member/i })
    ).toBeInTheDocument();
    await user.selectOptions(
      screen.getByLabelText("Role for Member User"),
      "viewer"
    );

    expect(
      await screen.findByText("You do not have permission to change roles.")
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: /Invite Member/i })
      ).not.toBeInTheDocument();
    });
  });

  it("refreshes team data and shows the error when a member action returns 404", async () => {
    vi.mocked(workspaceApi.removeMember).mockRejectedValue(
      new ApiError(404, "Workspace member not found.")
    );
    vi.spyOn(window, "confirm").mockReturnValue(true);

    const user = userEvent.setup();
    renderPath("/app/team");
    expect(await screen.findByText("Member User")).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Remove Member User" })
    );

    expect(
      await screen.findByText("Workspace member not found.")
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(
        vi.mocked(workspaceApi.listMembers).mock.calls.length
      ).toBeGreaterThanOrEqual(2);
    });
  });
});
