// @ts-expect-error Node built-in types are not part of the frontend bundle.
import { readFileSync } from "node:fs";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../app/App";
import { auditApi } from "../services/auditApi";
import { authApi } from "../services/authApi";
import { eventApi } from "../services/eventApi";
import { projectApi } from "../services/projectApi";
import { taskApi } from "../services/taskApi";
import { tokenStorage } from "../services/tokenStorage";
import { workspaceApi } from "../services/workspaceApi";

declare const process: { cwd(): string };

const globalCss = readFileSync(
  `${process.cwd()}/src/styles/global.css`,
  "utf8"
);
import type {
  AuditLog,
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
    expect(screen.queryByLabelText("Filter by label")).not.toBeInTheDocument();
    expect(screen.queryByText("Labels")).not.toBeInTheDocument();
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

  it("renders checklist, dependencies, comments, history, and edits them", async () => {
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
        expect(screen.queryByRole("button", { name: /Add Dependency/i })).not.toBeInTheDocument();
    expect(screen.queryByText("Labels")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Edit comment/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Delete comment/i })).not.toBeInTheDocument();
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

  it("adds comments immediately, prevents duplicate submits, clears input, and recovers from errors", async () => {
    vi.mocked(taskApi.get).mockResolvedValue(BASE_TASK);
    vi.mocked(auditApi.list).mockResolvedValue({
      items: [HISTORY_ENTRY],
      total: 1,
      page: 1,
      page_size: 10,
      total_pages: 1,
    });
    let serverComments: TaskComment[] = [SAMPLE_COMMENT];
    vi.mocked(taskApi.listComments).mockImplementation(async () => ({
      items: [...serverComments],
      total: serverComments.length,
      page: 1,
      page_size: 20,
      total_pages: 1,
    }));
    let resolveAdd!: (comment: TaskComment) => void;
    vi.mocked(taskApi.addComment).mockImplementationOnce(
      () =>
        new Promise<TaskComment>((resolve) => {
          resolveAdd = resolve;
        })
    );

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/app/tasks/task-1"]}>
        <App />
      </MemoryRouter>
    );

    expect(await screen.findByText("Looks good to me")).toBeInTheDocument();
    await user.type(screen.getByLabelText("New comment"), "New immediate comment");
    await user.click(screen.getByRole("button", { name: "Add Comment" }));

    // Optimistic comment appears before the API resolves and the input clears.
    expect(screen.getByText("New immediate comment")).toBeInTheDocument();
    expect(screen.getByLabelText("New comment")).toHaveValue("");
    expect(
      screen.getByRole("button", { name: "Posting..." })
    ).toBeDisabled();

    // A second submit attempt while pending must not create a duplicate call.
    fireEvent.submit(screen.getByLabelText("New comment").closest("form")!);
    expect(taskApi.addComment).toHaveBeenCalledTimes(1);

    const savedComment: TaskComment = {
      ...SAMPLE_COMMENT,
      id: "comment-2",
      body: "New immediate comment",
      author: {
        user_id: "user-1",
        full_name: "Alex Rivera",
        email: "alex@example.com",
      },
    };
    serverComments = [SAMPLE_COMMENT, savedComment];
    resolveAdd(savedComment);
    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: "Posting..." })
      ).not.toBeInTheDocument();
    });
    expect(screen.getByText("New immediate comment")).toBeInTheDocument();

    // Failed submission removes the optimistic item and restores the text.
    vi.mocked(taskApi.addComment).mockRejectedValueOnce(
      new Error("Server unavailable")
    );
    await user.type(screen.getByLabelText("New comment"), "Will fail");
    await user.click(screen.getByRole("button", { name: "Add Comment" }));
    expect(screen.getByText("Will fail")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText("Server unavailable")).toBeInTheDocument();
    });
    expect(
      document.querySelector(".comment-list")?.textContent ?? ""
    ).not.toContain("Will fail");
    expect(screen.getByLabelText("New comment")).toHaveValue("Will fail");
  });

  it("updates edited comments and removes deleted comments immediately", async () => {
    vi.mocked(taskApi.get).mockResolvedValue(BASE_TASK);
    vi.mocked(auditApi.list).mockResolvedValue({
      items: [HISTORY_ENTRY],
      total: 1,
      page: 1,
      page_size: 10,
      total_pages: 1,
    });
    const ownComment: TaskComment = {
      ...SAMPLE_COMMENT,
      id: "comment-own",
      body: "Original own",
      author: {
        user_id: "user-1",
        full_name: "Alex Rivera",
        email: "alex@example.com",
      },
    };
    let serverComments: TaskComment[] = [ownComment];
    vi.mocked(taskApi.listComments).mockImplementation(async () => ({
      items: [...serverComments],
      total: serverComments.length,
      page: 1,
      page_size: 20,
      total_pages: 1,
    }));
    let resolveEdit!: (comment: TaskComment) => void;
    vi.mocked(taskApi.updateComment).mockImplementationOnce(
      () =>
        new Promise<TaskComment>((resolve) => {
          resolveEdit = resolve;
        })
    );

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/app/tasks/task-1"]}>
        <App />
      </MemoryRouter>
    );

    expect(await screen.findByText("Original own")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Edit comment" }));
    const editBox = screen.getByLabelText("Edit comment");
    await user.clear(editBox);
    await user.type(editBox, "Edited own");
    await user.click(screen.getByRole("button", { name: "Save" }));

    // Edit appears immediately, before the API resolves.
    expect(screen.getByText("Edited own")).toBeInTheDocument();
    expect(taskApi.updateComment).toHaveBeenCalledWith(
      "task-1",
      "comment-own",
      "Edited own"
    );

    const editedComment: TaskComment = {
      ...ownComment,
      body: "Edited own",
      edited_at: "2026-12-12T10:00:00Z",
      updated_at: "2026-12-12T10:00:00Z",
    };
    serverComments = [editedComment];
    resolveEdit(editedComment);
    await waitFor(() => {
      expect(screen.getByText(/\(edited\)/)).toBeInTheDocument();
    });

    let resolveDelete!: () => void;
    vi.mocked(taskApi.deleteComment).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveDelete = () => {
            serverComments = [];
            resolve();
          };
        })
    );
    await user.click(screen.getByRole("button", { name: "Delete comment" }));

    // Delete removes the comment immediately, before the API resolves.
    expect(screen.queryByText("Edited own")).not.toBeInTheDocument();
    expect(taskApi.deleteComment).toHaveBeenCalledWith(
      "task-1",
      "comment-own"
    );
    resolveDelete();
    await waitFor(() => {
      expect(screen.getByText("No comments yet.")).toBeInTheDocument();
    });
  });

  it("uses the two-column Task Details layout with responsive stacking rules", async () => {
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

    render(
      <MemoryRouter initialEntries={["/app/tasks/task-1"]}>
        <App />
      </MemoryRouter>
    );

    expect(
      await screen.findByRole("heading", { name: "Ship Phase 7" })
    ).toBeInTheDocument();
    const layout = document.querySelector(".task-detail-layout");
    expect(layout).not.toBeNull();
    const left = layout!.querySelector(".task-detail-column-left");
    const right = layout!.querySelector(".task-detail-column-right");
    expect(left).not.toBeNull();
    expect(right).not.toBeNull();

    expect(
      Array.from(left!.querySelectorAll("h2")).map((el) => el.textContent?.trim())
    ).toEqual(["Description", "Checklist", "Comments"]);
    expect(
      Array.from(right!.querySelectorAll("h2")).map((el) => el.textContent?.trim())
    ).toEqual(["Task Details", "Dependencies", "Task History"]);
    expect(
      within(left as HTMLElement).getByRole("heading", { name: "Description" })
    ).toBeInTheDocument();
    expect(
      within(left as HTMLElement).getByRole("heading", { name: "Checklist" })
    ).toBeInTheDocument();
    expect(
      within(left as HTMLElement).getByRole("heading", { name: "Comments" })
    ).toBeInTheDocument();
    expect(
      within(right as HTMLElement).getByRole("heading", { name: "Task Details" })
    ).toBeInTheDocument();
    expect(
      within(right as HTMLElement).getByRole("heading", { name: "Dependencies" })
    ).toBeInTheDocument();
    expect(
      within(right as HTMLElement).getByRole("heading", { name: "Task History" })
    ).toBeInTheDocument();
    expect(screen.queryByText("Labels")).not.toBeInTheDocument();

    expect(globalCss).toContain(".task-detail-layout");
    expect(globalCss).toContain(
      "grid-template-columns: minmax(0, 1.1fr) minmax(0, 0.9fr)"
    );
    expect(globalCss).toContain("@media (max-width: 960px)");
    expect(globalCss).toMatch(/\.task-detail-column\s*\{\s*display:\s*contents;/);
    expect(globalCss).toMatch(/\.task-card-details\s*\{\s*order:\s*2;/);
    expect(globalCss).not.toContain(".label-chip");
    expect(globalCss).not.toContain(".label-manager");
    expect(globalCss).not.toContain(".label-checkbox-grid");
  });

  it("removes Labels from task creation and editing forms", async () => {
    vi.mocked(taskApi.list).mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      page_size: 10,
      total_pages: 1,
    });
    const user = userEvent.setup();
    const first = render(
      <MemoryRouter initialEntries={["/app/tasks"]}>
        <App />
      </MemoryRouter>
    );
    expect(await screen.findByText("No tasks yet")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /New Task/i }));
    expect(
      await screen.findByRole("button", { name: "Save Task" })
    ).toBeInTheDocument();
    expect(screen.queryByText("Labels")).not.toBeInTheDocument();
    expect(screen.queryByText("No workspace labels yet.")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    first.unmount();

    vi.mocked(taskApi.get).mockResolvedValue(BASE_TASK);
    vi.mocked(taskApi.list).mockResolvedValue({
      items: [BASE_TASK],
      total: 1,
      page: 1,
      page_size: 100,
      total_pages: 1,
    });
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
    render(
      <MemoryRouter initialEntries={["/app/tasks/task-1"]}>
        <App />
      </MemoryRouter>
    );
    expect(
      await screen.findByRole("heading", { name: "Ship Phase 7" })
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Edit Task/i }));
    expect(
      await screen.findByRole("button", { name: "Update Task" })
    ).toBeInTheDocument();
    expect(screen.queryByText("Labels")).not.toBeInTheDocument();
    expect(screen.queryByText("No workspace labels yet.")).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: /Backend/i })).not.toBeInTheDocument();
  });
});
