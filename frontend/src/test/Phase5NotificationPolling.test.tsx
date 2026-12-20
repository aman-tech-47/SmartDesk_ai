import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../app/App";
import { authApi } from "../services/authApi";
import { dashboardApi } from "../services/dashboardApi";
import { notificationApi } from "../services/notificationApi";
import { tokenStorage } from "../services/tokenStorage";
import { workspaceApi } from "../services/workspaceApi";
import type {
  AppNotification,
  NotificationListResponse,
  User,
  Workspace,
} from "../types/api";

const mockAuth = vi.hoisted(() => ({
  current: {
    user: null as User | null,
    isLoading: false,
    login: async () => {
      throw new Error("not used");
    },
    register: async () => {
      throw new Error("not used");
    },
    logout: async () => {},
    updateProfile: async () => {
      throw new Error("not used");
    },
  },
}));

vi.mock("../app/AuthContext", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../app/AuthContext")>();
  return {
    ...actual,
    useAuth: () => mockAuth.current,
  };
});

vi.mock("../services/authApi", () => ({
  authApi: {
    getMe: vi.fn(),
    login: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
    refresh: vi.fn(),
    updateMe: vi.fn(),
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

vi.mock("../services/dashboardApi", () => ({
  dashboardApi: {
    getSummary: vi.fn(),
  },
}));

vi.mock("../services/notificationApi", () => ({
  notificationApi: {
    list: vi.fn(),
    markRead: vi.fn(),
    markAllRead: vi.fn(),
  },
}));

const USER_A: User = {
  id: "user-a",
  full_name: "Alice A",
  email: "alice@example.com",
  is_active: true,
  is_email_verified: true,
  created_at: "2026-12-01T00:00:00Z",
};

const USER_B: User = {
  id: "user-b",
  full_name: "Bob B",
  email: "bob@example.com",
  is_active: true,
  is_email_verified: true,
  created_at: "2026-12-01T00:00:00Z",
};

const WORKSPACE: Workspace = {
  id: "ws-1",
  name: "Polling Desk",
  owner_id: "user-a",
  role: "owner",
  member_count: 1,
  created_at: "2026-12-01T00:00:00Z",
};

function emptyNotifications(
  overrides: Partial<NotificationListResponse> = {}
): NotificationListResponse {
  return {
    items: [],
    unread_count: 0,
    total: 0,
    page: 1,
    page_size: 10,
    total_pages: 1,
    ...overrides,
  };
}

const NOTIFICATION_A: AppNotification = {
  id: "notif-a",
  user_id: "user-a",
  workspace_id: "ws-1",
  type: "task_assigned",
  title: "Stale Alice notification",
  message: "Belongs to Alice only.",
  related_entity_type: "task",
  related_entity_id: "task-1",
  is_read: false,
  created_at: "2026-12-15T10:00:00Z",
};

const NOTIFICATION_B: AppNotification = {
  ...NOTIFICATION_A,
  id: "notif-b",
  user_id: "user-b",
  title: "Fresh Bob notification",
  message: "Belongs to Bob only.",
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function renderApp(path = "/app/dashboard") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>
  );
}

let visibilityState: DocumentVisibilityState = "visible";
const originalVisibilityDescriptor = Object.getOwnPropertyDescriptor(
  document,
  "visibilityState"
);

function setVisibility(next: DocumentVisibilityState) {
  visibilityState = next;
  document.dispatchEvent(new Event("visibilitychange"));
}

describe("Phase 5 notification polling", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    tokenStorage.clear();
    mockAuth.current.user = USER_A;
    visibilityState = "visible";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visibilityState,
    });
    vi.mocked(authApi.refresh).mockRejectedValue(new Error("no session"));
    vi.mocked(workspaceApi.list).mockResolvedValue([WORKSPACE]);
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
    vi.mocked(notificationApi.list).mockResolvedValue(emptyNotifications());
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    if (originalVisibilityDescriptor) {
      Object.defineProperty(
        document,
        "visibilityState",
        originalVisibilityDescriptor
      );
    }
  });

  it("pauses polling while hidden, skips hidden focus, and resumes with refresh when visible", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const view = renderApp();
    await screen.findByText("Welcome, Alice");
    await waitFor(() => expect(notificationApi.list).toHaveBeenCalled());
    await act(async () => {
      await Promise.resolve();
    });
    vi.mocked(notificationApi.list).mockClear();

    act(() => {
      setVisibility("hidden");
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(notificationApi.list).not.toHaveBeenCalled();

    act(() => {
      fireEvent.focus(window);
    });
    expect(notificationApi.list).not.toHaveBeenCalled();

    act(() => {
      setVisibility("visible");
    });
    await waitFor(() => expect(notificationApi.list).toHaveBeenCalledTimes(1));

    vi.mocked(notificationApi.list).mockClear();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    await waitFor(() => expect(notificationApi.list).toHaveBeenCalledTimes(1));

    // Focus refresh still works while visible.
    vi.mocked(notificationApi.list).mockClear();
    act(() => {
      fireEvent.focus(window);
    });
    await waitFor(() => expect(notificationApi.list).toHaveBeenCalledTimes(1));
    view.unmount();
  });

  it("ignores previous-user responses and does not let an old request block the new user", async () => {
    const staleRequest = deferred<NotificationListResponse>();
    let call = 0;
    vi.mocked(notificationApi.list).mockImplementation(() => {
      call += 1;
      if (call === 1) return staleRequest.promise;
      return Promise.resolve(
        emptyNotifications({
          items: [NOTIFICATION_B],
          unread_count: 1,
          total: 1,
        })
      );
    });

    const view = renderApp();
    await waitFor(() => expect(notificationApi.list).toHaveBeenCalledTimes(1));

    // Switch accounts while Alice's notification request is still in flight.
    mockAuth.current.user = USER_B;
    view.rerender(
      <MemoryRouter initialEntries={["/app/dashboard"]}>
        <App />
      </MemoryRouter>
    );

    // Bob's first fetch must not be blocked by Alice's pending request.
    await waitFor(() => expect(notificationApi.list).toHaveBeenCalledTimes(2));
    const bell = await screen.findByRole("button", { name: "Notifications" });
    await waitFor(() => expect(within(bell).getByText("1")).toBeInTheDocument());

    const user = userEvent.setup();
    await user.click(bell);
    expect(await screen.findByText("Fresh Bob notification")).toBeInTheDocument();
    expect(screen.queryByText("Stale Alice notification")).not.toBeInTheDocument();

    // Late response for Alice must not overwrite Bob's state.
    await act(async () => {
      staleRequest.resolve(
        emptyNotifications({
          items: [NOTIFICATION_A],
          unread_count: 9,
          total: 1,
        })
      );
      await Promise.resolve();
    });
    expect(screen.queryByText("Stale Alice notification")).not.toBeInTheDocument();
    expect(within(bell).getByText("1")).toBeInTheDocument();
    expect(within(bell).queryByText("9+")).not.toBeInTheDocument();
    view.unmount();
  });

  it("handles logout without keeping polling or old notification state", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(notificationApi.list).mockResolvedValue(
      emptyNotifications({
        items: [NOTIFICATION_A],
        unread_count: 1,
        total: 1,
      })
    );
    mockAuth.current.logout = vi.fn(async () => {
      mockAuth.current.user = null;
    });
    renderApp();
    await waitFor(() => expect(notificationApi.list).toHaveBeenCalledTimes(1));
    const bell = await screen.findByRole("button", { name: "Notifications" });
    await waitFor(() => expect(within(bell).getByText("1")).toBeInTheDocument());

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "User menu" }));
    await user.click(screen.getByRole("menuitem", { name: /Sign Out/i }));
    expect(await screen.findByText(/Welcome back/i)).toBeInTheDocument();

    vi.mocked(notificationApi.list).mockClear();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(notificationApi.list).not.toHaveBeenCalled();
  });

  it("shows a lightweight error after repeated polling failures and clears it after retry", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const view = renderApp();
    await screen.findByText("Welcome, Alice");
    await waitFor(() => expect(notificationApi.list).toHaveBeenCalled());
    await act(async () => {
      await Promise.resolve();
    });
    vi.mocked(notificationApi.list).mockClear();

    let failRequests = true;
    vi.mocked(notificationApi.list).mockImplementation(async () => {
      if (failRequests) throw new Error("temporary outage");
      return emptyNotifications({
        items: [NOTIFICATION_B],
        unread_count: 1,
        total: 1,
      });
    });

    // A single transient failure does not show an error.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    await waitFor(() => expect(notificationApi.list).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    // Repeated failures surface a retry state in the dropdown.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    await waitFor(() => expect(notificationApi.list).toHaveBeenCalledTimes(2));

    const user = userEvent.setup();
    const bell = screen.getByRole("button", { name: "Notifications" });
    await user.click(bell);
    // Opening the bell triggers another failed fetch, keeping the retry state.
    await waitFor(() => expect(notificationApi.list).toHaveBeenCalledTimes(3));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Could not load notifications/i
    );

    failRequests = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(notificationApi.list).toHaveBeenCalledTimes(4));
    await waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
    expect(await screen.findByText("Fresh Bob notification")).toBeInTheDocument();
    expect(within(bell).getByText("1")).toBeInTheDocument();
    view.unmount();
  });
});
