import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../app/App";
import { ZunoLogo } from "../components/branding/ZunoLogo";
import { THEME_STORAGE_KEY } from "../app/ThemeContext";
import { ApiError } from "../services/apiClient";
import { authApi } from "../services/authApi";
import { dashboardApi } from "../services/dashboardApi";
import { notificationApi } from "../services/notificationApi";
import { tokenStorage } from "../services/tokenStorage";
import { workspaceApi } from "../services/workspaceApi";
import indexHtml from "../../index.html?raw";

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

vi.mock("../services/dashboardApi", () => ({
  dashboardApi: {
    getSummary: vi.fn(),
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

vi.mock("../services/notificationApi", () => ({
  notificationApi: {
    list: vi.fn(),
    markRead: vi.fn(),
    markAllRead: vi.fn(),
  },
}));

const ALEX = {
  id: "user-1",
  full_name: "Alex Rivera",
  email: "alex@example.com",
  is_active: true,
  is_email_verified: true,
  created_at: "2026-12-04T00:00:00Z",
};

describe("Zuno brand identity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    tokenStorage.clear();
    document.documentElement.removeAttribute("data-theme");
    vi.mocked(authApi.refresh).mockRejectedValue(
      new ApiError(401, "No active session.")
    );
  });

  afterEach(() => {
    document.documentElement.removeAttribute("data-theme");
  });

  it("uses the official logo assets for the full logo and the Z mark", () => {
    const { rerender } = render(<ZunoLogo />);
    const full = screen.getByRole("img", { name: "Zuno" });
    expect(full).toHaveAttribute("src", "/branding/zuno-logo.webp");

    rerender(<ZunoLogo variant="mark" size={32} />);
    expect(screen.getByRole("img", { name: "Zuno" })).toHaveAttribute(
      "src",
      "/branding/zuno-mark.webp"
    );
  });

  it("shows the Zuno logo and product copy on login instead of SmartDesk", async () => {
    render(
      <MemoryRouter initialEntries={["/login"]}>
        <App />
      </MemoryRouter>
    );

    expect(await screen.findByText(/Welcome back/i)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Zuno" })).toHaveAttribute(
      "src",
      "/branding/zuno-logo.webp"
    );
    expect(screen.getByText(/Sign in to open your Zuno workspace/i)).toBeInTheDocument();
    expect(screen.getByText(/New to Zuno/i)).toBeInTheDocument();
    expect(screen.queryByText(/SmartDesk/i)).not.toBeInTheDocument();
  });

  it("keeps the logo visible in expanded and collapsed sidebar states", async () => {
    vi.mocked(authApi.refresh).mockResolvedValue({
      access_token: "jwt-token",
      token_type: "bearer",
      user: ALEX,
    });
    vi.mocked(workspaceApi.list).mockResolvedValue([
      {
        id: "ws-1",
        name: "Personal Desk",
        owner_id: "user-1",
        role: "owner",
        member_count: 1,
        created_at: "2026-12-04T00:00:00Z",
      },
    ]);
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
    vi.mocked(notificationApi.list).mockResolvedValue({
      items: [],
      unread_count: 0,
      total: 0,
      page: 1,
      page_size: 5,
      total_pages: 1,
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/app/dashboard"]}>
        <App />
      </MemoryRouter>
    );

    expect(await screen.findByText(/Welcome, Alex/i)).toBeInTheDocument();
    const sidebar = screen.getByRole("complementary", {
      name: "Primary sidebar",
    });
    const sidebarHeader = sidebar.querySelector(".sidebar-header") as HTMLElement;
    const brandLink = screen.getByRole("link", { name: "Zuno dashboard" });
    const toggle = screen.getByRole("button", { name: "Collapse sidebar" });
    expect(sidebarHeader).toContainElement(brandLink);
    expect(sidebarHeader).toContainElement(toggle);
    expect(screen.getByRole("img", { name: "Zuno" })).toHaveAttribute(
      "src",
      "/branding/zuno-logo.webp"
    );

    await user.click(toggle);

    expect(sidebar).toHaveClass("collapsed");
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Zuno" })).toHaveAttribute(
      "src",
      "/branding/zuno-mark.webp"
    );
  });

  it("switches between light and dark themes and persists the choice", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/login"]}>
        <App />
      </MemoryRouter>
    );

    await screen.findByText(/Welcome back/i);
    const toggle = screen.getByRole("button", { name: "Switch to dark mode" });
    await user.click(toggle);

    await waitFor(() => {
      expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    });
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(
      screen.getByRole("button", { name: "Switch to light mode" })
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Switch to light mode" }));
    await waitFor(() => {
      expect(document.documentElement).toHaveAttribute("data-theme", "light");
    });
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
  });

  it("configures Zuno browser metadata, favicon, manifest, and brand tokens", () => {
    expect(indexHtml).toContain(
      "<title>Zuno — Workspace for Tasks, Projects & Events</title>"
    );
    expect(indexHtml).toContain('href="/favicon.svg?v=3"');
    expect(indexHtml).toContain('href="/favicon-32x32.png?v=3"');
    expect(indexHtml).toContain('href="/apple-touch-icon.png?v=3"');
    expect(indexHtml).toContain('rel="manifest" href="/site.webmanifest"');
    expect(indexHtml).not.toMatch(/smartdesk/i);

    expect(indexHtml).toContain('content="#1D65B4"');
    expect(indexHtml).toContain('content="#0B1220"');
  });
});
