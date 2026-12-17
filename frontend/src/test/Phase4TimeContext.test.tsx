import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../app/App";
import { authApi } from "../services/authApi";
import { calendarApi } from "../services/calendarApi";
import { eventApi } from "../services/eventApi";
import { noteApi } from "../services/noteApi";
import { notificationApi } from "../services/notificationApi";
import { projectApi } from "../services/projectApi";
import { tokenStorage } from "../services/tokenStorage";
import { workspaceApi } from "../services/workspaceApi";
import type {
  AppNotification,
  Note,
  Workspace,
  WorkspaceInvitation,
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
    updateMemberRole: vi.fn(),
    removeMember: vi.fn(),
    listInvitations: vi.fn(),
    createInvitation: vi.fn(),
    revokeInvitation: vi.fn(),
    previewInvitation: vi.fn(),
    acceptInvitation: vi.fn(),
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

vi.mock("../services/calendarApi", () => ({
  calendarApi: {
    list: vi.fn(),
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

const SAMPLE_NOTE: Note = {
  id: "note-1",
  workspace_id: "ws-1",
  title: "Sprint Planning Notes",
  content: "Focus on calendar and notifications.",
  project: null,
  event: null,
  created_by: {
    user_id: "user-1",
    full_name: "Alex Rivera",
    email: "alex@example.com",
  },
  created_at: "2026-12-10T00:00:00Z",
  updated_at: "2026-12-10T00:00:00Z",
};

const SAMPLE_INVITE: WorkspaceInvitation = {
  id: "inv-1",
  workspace_id: "ws-1",
  email: "newbie@example.com",
  role: "member",
  token: "invite-token-123",
  status: "pending",
  invited_by_name: "Alex Rivera",
  created_at: "2026-12-12T00:00:00Z",
  accepted_at: null,
};

const SAMPLE_NOTIF: AppNotification = {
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

describe("SmartDesk Phase 4 Calendar, Notes, Team & Notifications", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    tokenStorage.set("valid-jwt");
    vi.mocked(authApi.getMe).mockResolvedValue(MOCK_USER);
    vi.mocked(workspaceApi.list).mockResolvedValue([MOCK_WORKSPACE]);
    vi.mocked(workspaceApi.listMembers).mockResolvedValue(MOCK_MEMBERS);
    vi.mocked(workspaceApi.listInvitations).mockResolvedValue([SAMPLE_INVITE]);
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
    vi.mocked(notificationApi.list).mockResolvedValue({
      items: [SAMPLE_NOTIF],
      unread_count: 1,
      total: 1,
      page: 1,
      page_size: 15,
      total_pages: 1,
    });
  });

  it("renders Calendar items and switches between Month, Week, and List views", async () => {
    const todayIso = new Date().toISOString();
    vi.mocked(calendarApi.list).mockResolvedValue({
      workspace_id: "ws-1",
      from_at: todayIso,
      to_at: todayIso,
      items: [
        {
          id: "task-1",
          item_type: "task",
          title: "Prepare demo",
          starts_at: todayIso,
          ends_at: null,
          timezone: "UTC",
          status: "todo",
          priority: "high",
          is_overdue: false,
          is_past: false,
          location_or_url: null,
          project_name: null,
          event_title: null,
        },
        {
          id: "ev-1",
          item_type: "event",
          title: "Team Sync",
          starts_at: todayIso,
          ends_at: todayIso,
          timezone: "UTC",
          status: null,
          priority: null,
          is_overdue: false,
          is_past: false,
          location_or_url: null,
          project_name: null,
          event_title: null,
        },
      ],
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/app/calendar"]}>
        <App />
      </MemoryRouter>
    );

    expect((await screen.findAllByText("Prepare demo")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Team Sync").length).toBeGreaterThan(0);

    await user.click(screen.getByRole("button", { name: "List" }));
    expect(await screen.findByText("Prepare demo")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Week" }));
    expect(calendarApi.list).toHaveBeenCalledTimes(3);
  });

  it("renders Notes and creates a new note via modal", async () => {
    vi.mocked(noteApi.list).mockResolvedValue({
      items: [SAMPLE_NOTE],
      total: 1,
      page: 1,
      page_size: 9,
      total_pages: 1,
    });
    vi.mocked(noteApi.create).mockResolvedValue({
      ...SAMPLE_NOTE,
      id: "note-2",
      title: "Release Checklist",
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/app/notes"]}>
        <App />
      </MemoryRouter>
    );

    expect(
      await screen.findByText("Sprint Planning Notes")
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /New Note/i }));
    await user.type(screen.getByLabelText(/Title/i), "Release Checklist");
    await user.type(screen.getByLabelText(/Content/i), "Run alembic upgrade head");
    await user.click(screen.getByRole("button", { name: /Save Note/i }));

    await waitFor(() => {
      expect(noteApi.create).toHaveBeenCalledWith(
        expect.objectContaining({
          workspace_id: "ws-1",
          title: "Release Checklist",
          content: "Run alembic upgrade head",
        })
      );
    });
  });

  it("manages Team invitations, role changes, and Notifications", async () => {
    vi.mocked(workspaceApi.createInvitation).mockResolvedValue(SAMPLE_INVITE);
    vi.mocked(workspaceApi.updateMemberRole).mockResolvedValue({
      ...MOCK_MEMBERS[1],
      role: "admin",
    });
    vi.mocked(notificationApi.markAllRead).mockResolvedValue({ marked_count: 1 });
    vi.spyOn(window, "confirm").mockReturnValue(true);

    const user = userEvent.setup();
    const { unmount } = render(
      <MemoryRouter initialEntries={["/app/team"]}>
        <App />
      </MemoryRouter>
    );

    expect(await screen.findByText("Sam Patel")).toBeInTheDocument();
    expect(screen.getByText("newbie@example.com")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Copy Invite Link/i })
    ).toBeInTheDocument();

    await user.selectOptions(
      screen.getByLabelText("Role for Sam Patel"),
      "admin"
    );
    await waitFor(() => {
      expect(workspaceApi.updateMemberRole).toHaveBeenCalledWith(
        "ws-1",
        "user-2",
        "admin"
      );
    });

    await user.click(screen.getAllByRole("button", { name: /Invite Member/i })[0]);
    await user.type(
      screen.getByLabelText(/Email Address/i),
      "teammate2@example.com"
    );
    await user.click(screen.getByRole("button", { name: /Send Invitation/i }));
    await waitFor(() => {
      expect(workspaceApi.createInvitation).toHaveBeenCalledWith(
        "ws-1",
        "teammate2@example.com",
        "member"
      );
    });

    unmount();

    render(
      <MemoryRouter initialEntries={["/app/notifications"]}>
        <App />
      </MemoryRouter>
    );

    expect(
      await screen.findByText("Task assigned: Review PR")
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Mark All as Read/i }));
    await waitFor(() => {
      expect(notificationApi.markAllRead).toHaveBeenCalled();
    });
  });

  it("keeps invitation email masked and uses generic sign-in instructions", async () => {
    tokenStorage.clear();
    vi.mocked(workspaceApi.previewInvitation).mockResolvedValue({
      workspace_id: "ws-1",
      workspace_name: "Personal Desk",
      email: "n***@example.com",
      role: "member",
      status: "pending",
      invited_by_name: "Alex Rivera",
    });

    render(
      <MemoryRouter initialEntries={["/invite/invite-token-123"]}>
        <App />
      </MemoryRouter>
    );

    expect(
      await screen.findByText(/email address that received this invitation/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/invited you to join/i)).toBeInTheDocument();
    expect(screen.queryByText("n***@example.com")).not.toBeInTheDocument();
    expect(screen.queryByText("newbie@example.com")).not.toBeInTheDocument();
  });
});
