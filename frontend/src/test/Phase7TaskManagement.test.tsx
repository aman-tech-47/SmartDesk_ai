import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../app/App";
import { auditApi } from "../services/auditApi";
import { authApi } from "../services/authApi";
import { eventApi } from "../services/eventApi";
import { labelApi } from "../services/labelApi";
import { projectApi } from "../services/projectApi";
import { taskApi } from "../services/taskApi";
import { tokenStorage } from "../services/tokenStorage";
import { workspaceApi } from "../services/workspaceApi";
import type {
  AuditLog,
  Label,
  Task,
  TaskComment,
  Workspace,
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
    removeMember: vi.fn(),
    updateMemberRole: vi.fn(),
    inviteMember: vi.fn(),
    listInvitations: vi.fn(),
  },
}));

vi.mock("../services/taskApi", () => ({
  taskApi: {
    list: vi.fn(),
    get: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    listChecklist: vi.fn(),
    addChecklistItem: vi.fn(),
    updateChecklistItem: vi.fn(),
    deleteChecklistItem: vi.fn(),
    getDependencies: vi.fn(),
    addDependency: vi.fn(),
    removeDependency: vi.fn(),
    listComments: vi.fn(),
    addComment: vi.fn(),
    updateComment: vi.fn(),
    deleteComment: vi.fn(),
  },
}));

vi.mock("../services/labelApi", () => ({
  labelApi: {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  },
}));

vi.mock("../services/auditApi", () => ({
  auditApi: {
    list: vi.fn(),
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
  name: "First Desk",
  owner_id: "user-1",
  role: "owner",
  member_count: 2,
  created_at: "2026-12-04T00:00:00Z",
};

const SECOND_WORKSPACE: Workspace = {
  id: "ws-2",
  name: "Second Desk",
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
  {
    user_id: "user-2",
    full_name: "Sam Patel",
    email: "sam@example.com",
    role: "member",
    joined_at: "2026-12-05T00:00:00Z",
  },
];

const MOCK_LABELS: Label[] = [
  {
    id: "label-1",
    workspace_id: "ws-1",
    name: "Backend",
    color: "#2563eb",
    created_at: "2026-12-04T00:00:00Z",
    updated_at: "2026-12-04T00:00:00Z",
  },
];

const BASE_TASK: Task = {
  id: "task-1",
  workspace_id: "ws-1",
  title: "Ship Phase 7",
  description: "Advanced task features",
  status: "in_progress",
  priority: "critical",
  due_date: "2026-12-25T12:00:00Z",
  assignee: {
    user_id: "user-2",
    full_name: "Sam Patel",
    email: "sam@example.com",
  },
  assignee_is_workspace_member: true,
  project: null,
  event: null,
  created_by: {
    user_id: "user-1",
    full_name: "Alex Rivera",
    email: "alex@example.com",
  },
  labels: [{ id: "label-1", name: "Backend", color: "#2563eb" }],
  checklist_items: [
    {
      id: "item-1",
      task_id: "task-1",
      title: "Prepare content",
      is_done: true,
      position: 1,
      created_by_id: "user-1",
      created_at: "2026-12-10T00:00:00Z",
      updated_at: "2026-12-10T00:00:00Z",
    },
    {
      id: "item-2",
      task_id: "task-1",
      title: "Design homepage",
      is_done: false,
      position: 2,
      created_by_id: "user-1",
      created_at: "2026-12-10T00:00:00Z",
      updated_at: "2026-12-10T00:00:00Z",
    },
  ],
  checklist_total: 2,
  checklist_done: 1,
  blocked_by: [
    {
      id: "task-0",
      workspace_id: "ws-1",
      title: "Blocker task",
      status: "todo",
      is_archived: false,
    },
  ],
  blocks: [],
  comment_count: 1,
  is_overdue: false,
  is_archived: false,
  archived_at: null,
  created_at: "2026-12-10T00:00:00Z",
  updated_at: "2026-12-10T00:00:00Z",
};

const OTHER_TASK: Task = {
  ...BASE_TASK,
  id: "task-2",
  title: "Other workspace task",
  labels: [],
  checklist_items: [],
  checklist_total: 0,
  checklist_done: 0,
  blocked_by: [],
  blocks: [],
  comment_count: 0,
  priority: "low",
  status: "todo",
};

const SAMPLE_COMMENT: TaskComment = {
  id: "comment-1",
  workspace_id: "ws-1",
  task_id: "task-1",
  body: "Looks good to me",
  author: {
    user_id: "user-2",
    full_name: "Sam Patel",
    email: "sam@example.com",
  },
  created_at: "2026-12-11T00:00:00Z",
  updated_at: "2026-12-11T00:00:00Z",
  edited_at: null,
};

const HISTORY_ENTRY: AuditLog = {
  id: "audit-1",
  workspace_id: "ws-1",
  action: "task.created",
  entity_type: "task",
  entity_id: "task-1",
  summary: 'Created task "Ship Phase 7"',
  details: null,
  actor: {
    user_id: "user-1",
    full_name: "Alex Rivera",
    email: "alex@example.com",
  },
  created_at: "2026-12-10T00:00:00Z",
  resource_available: true,
};

function mockCommonLists() {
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
  vi.mocked(labelApi.list).mockResolvedValue({ items: MOCK_LABELS, total: 1 });
}

describe("Phase 7 Advanced Task Management UI", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    tokenStorage.set("valid-jwt");
    vi.mocked(authApi.getMe).mockResolvedValue(MOCK_USER);
    vi.mocked(workspaceApi.list).mockResolvedValue([MOCK_WORKSPACE]);
    mockCommonLists();
  });

  it("shows critical priority and sends filters, sorting, and debounced search", async () => {
    vi.mocked(taskApi.list).mockResolvedValue({
      items: [BASE_TASK],
      total: 1,
      page: 1,
      page_size: 10,
      total_pages: 1,
    });
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/app/tasks"]}>
        <App />
      </MemoryRouter>
    );

    expect(await screen.findByText("Ship Phase 7")).toBeInTheDocument();
    expect(
      within(screen.getByRole("table")).getByText("Critical")
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole("table")).getByText("Backend")
    ).toBeInTheDocument();
    expect(screen.getByText("Checklist 1/2")).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: "Critical" })
    ).toBeInTheDocument();

    await user.selectOptions(
      screen.getByLabelText("Filter by priority"),
      "critical"
    );
    await waitFor(() => {
      expect(taskApi.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ priority: "critical" })
      );
    });

    await user.selectOptions(
      screen.getByLabelText("Filter by assignee"),
      "unassigned"
    );
    await waitFor(() => {
      expect(taskApi.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ unassigned: true })
      );
    });

    await user.selectOptions(
      screen.getByLabelText("Filter by creator"),
      "me"
    );
    await waitFor(() => {
      expect(taskApi.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ created_by_me: true })
      );
    });

    await user.selectOptions(
      screen.getByLabelText("Filter by label"),
      "label-1"
    );
    await waitFor(() => {
      expect(taskApi.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ label_id: "label-1" })
      );
    });

    await user.selectOptions(
      screen.getByLabelText("Sort tasks by"),
      "priority"
    );
    await user.selectOptions(screen.getByLabelText("Sort direction"), "desc");
    await waitFor(() => {
      expect(taskApi.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ sort: "priority", order: "desc" })
      );
    });

    vi.mocked(taskApi.list).mockClear();
    const searchInput = screen.getByLabelText("Search tasks");
    await user.type(searchInput, "phase");
    expect(taskApi.list).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(taskApi.list).toHaveBeenCalledWith(
        expect.objectContaining({ search: "phase" })
      );
    });
  });

  it("renders labels, checklist, dependencies, comments, history, and edits them", async () => {
    vi.mocked(taskApi.list).mockResolvedValue({
      items: [BASE_TASK, OTHER_TASK],
      total: 2,
      page: 1,
      page_size: 100,
      total_pages: 1,
    });
    vi.mocked(taskApi.get).mockResolvedValue(BASE_TASK);
    vi.mocked(taskApi.update).mockResolvedValue(BASE_TASK);
    vi.mocked(taskApi.listComments).mockResolvedValue({
      items: [SAMPLE_COMMENT],
      total: 1,
      page: 1,
      page_size: 20,
      total_pages: 1,
    });
    vi.mocked(taskApi.addComment).mockResolvedValue({
      ...SAMPLE_COMMENT,
      id: "comment-2",
      body: "New comment",
    });
    vi.mocked(taskApi.updateChecklistItem).mockResolvedValue({
      ...BASE_TASK.checklist_items![0],
      is_done: false,
    });
    vi.mocked(taskApi.addChecklistItem).mockResolvedValue({
      ...BASE_TASK.checklist_items![0],
      id: "item-3",
      title: "Publish website",
      is_done: false,
    });
    vi.mocked(taskApi.addDependency).mockResolvedValue({
      blocked_by: BASE_TASK.blocked_by ?? [],
      blocks: [],
    });
    vi.mocked(auditApi.list).mockResolvedValue({
      items: [HISTORY_ENTRY],
      total: 1,
      page: 1,
      page_size: 10,
      total_pages: 1,
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/app/tasks/task-1"]}>
        <App />
      </MemoryRouter>
    );

    expect(
      await screen.findByRole("heading", { name: "Ship Phase 7" })
    ).toBeInTheDocument();
    expect(await screen.findByText("Looks good to me")).toBeInTheDocument();
    expect(await screen.findByText(/Created task "Ship Phase 7"/)).toBeInTheDocument();
    expect(screen.getByText("1/2 complete")).toBeInTheDocument();
    expect(screen.getByText("Blocker task")).toBeInTheDocument();
    expect(screen.getAllByText("Alex Rivera").length).toBeGreaterThan(0);

    await user.click(
      screen.getByRole("checkbox", { name: /Mark Prepare content/i })
    );
    await waitFor(() => {
      expect(taskApi.updateChecklistItem).toHaveBeenCalledWith(
        "task-1",
        "item-1",
        { is_done: false }
      );
    });

    await user.type(
      screen.getByLabelText("New checklist item"),
      "Publish website"
    );
    await user.click(
      within(screen.getByLabelText("New checklist item").closest("form")!).getByRole(
        "button",
        { name: /Add/i }
      )
    );
    await waitFor(() => {
      expect(taskApi.addChecklistItem).toHaveBeenCalledWith(
        "task-1",
        "Publish website"
      );
    });

    await user.selectOptions(
      screen.getByLabelText("Add blocking task"),
      "task-2"
    );
    await user.click(
      screen.getByRole("button", { name: /Add Dependency/i })
    );
    await waitFor(() => {
      expect(taskApi.addDependency).toHaveBeenCalledWith("task-1", "task-2");
    });

    await user.type(screen.getByLabelText("New comment"), "New comment");
    await user.click(screen.getByRole("button", { name: /Add Comment/i }));
    await waitFor(() => {
      expect(taskApi.addComment).toHaveBeenCalledWith("task-1", "New comment");
    });

    await user.selectOptions(
      screen.getByLabelText("Priority"),
      "high"
    );
    await waitFor(() => {
      expect(taskApi.update).toHaveBeenCalledWith("task-1", {
        priority: "high",
      });
    });
  });

  it("keeps Viewer controls read-only and keeps task data scoped on workspace switch", async () => {
    vi.mocked(workspaceApi.list).mockResolvedValue([
      { ...MOCK_WORKSPACE, role: "viewer" },
    ]);
    vi.mocked(taskApi.get).mockResolvedValue(BASE_TASK);
    vi.mocked(taskApi.listComments).mockResolvedValue({
      items: [SAMPLE_COMMENT],
      total: 1,
      page: 1,
      page_size: 20,
      total_pages: 1,
    });
    vi.mocked(auditApi.list).mockResolvedValue({
      items: [HISTORY_ENTRY],
      total: 1,
      page: 1,
      page_size: 10,
      total_pages: 1,
    });

    const { unmount } = render(
      <MemoryRouter initialEntries={["/app/tasks/task-1"]}>
        <App />
      </MemoryRouter>
    );

    expect(
      await screen.findByRole("heading", { name: "Ship Phase 7" })
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("New comment")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Priority")).toBeDisabled();
    expect(
      screen.getByRole("checkbox", { name: /Mark Prepare content/i })
    ).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: /Add Dependency/i })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("checkbox", { name: /Backend/i })
    ).toBeDisabled();
    unmount();

    vi.mocked(workspaceApi.list).mockResolvedValue([
      MOCK_WORKSPACE,
      SECOND_WORKSPACE,
    ]);
    vi.mocked(taskApi.list).mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      page_size: 10,
      total_pages: 1,
    });
    render(
      <MemoryRouter initialEntries={["/app/tasks"]}>
        <App />
      </MemoryRouter>
    );
    await waitFor(() => {
      expect(taskApi.list).toHaveBeenCalledWith(
        expect.objectContaining({ workspace_id: "ws-1" })
      );
    });
    const user = userEvent.setup();
    await user.click(screen.getByLabelText("Workspace selector"));
    await user.click(await screen.findByText("Second Desk"));
    await waitFor(() => {
      expect(taskApi.list).toHaveBeenCalledWith(
        expect.objectContaining({ workspace_id: "ws-2" })
      );
    });
  });
});
