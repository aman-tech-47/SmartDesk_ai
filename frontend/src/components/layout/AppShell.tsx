import {
  BarChart3,
  Bell,
  Calendar,
  Check,
  CheckSquare,
  ChevronDown,
  FileText,
  FolderKanban,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  Sparkles,
  User as UserIcon,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, NavLink, Outlet, useNavigate } from "react-router-dom";
import { useAuth } from "../../app/AuthContext";
import { useWorkspace } from "../../app/WorkspaceContext";
import { getNotificationRoute } from "../../features/notifications/NotificationsPage";
import { ZunoLogo } from "../branding/ZunoLogo";
import { ApiError } from "../../services/apiClient";
import { notificationApi } from "../../services/notificationApi";
import { searchApi } from "../../services/searchApi";
import type { AppNotification, SearchResultItem } from "../../types/api";
import { ErrorAlert } from "../ui/ErrorAlert";
import { LoadingState } from "../ui/LoadingState";
import { Modal } from "../ui/Modal";
import { ThemeToggle } from "../ui/ThemeToggle";

const NAV_ITEMS = [
  { to: "/app/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { to: "/app/tasks", label: "My Tasks", icon: CheckSquare },
  { to: "/app/projects", label: "Projects", icon: FolderKanban },
  { to: "/app/events", label: "Events", icon: Sparkles },
  { to: "/app/calendar", label: "Calendar", icon: Calendar },
  { to: "/app/notes", label: "Notes", icon: FileText },
  { to: "/app/team", label: "Team", icon: Users },
  { to: "/app/reports", label: "Reports", icon: BarChart3 },
  { to: "/app/settings", label: "Settings", icon: Settings },
];

export function AppShell() {
  const { user, logout } = useAuth();
  const {
    workspaces,
    activeWorkspace,
    isLoading: workspacesLoading,
    error: workspacesError,
    selectWorkspace,
    createWorkspace,
    reloadWorkspaces,
  } = useWorkspace();
  const navigate = useNavigate();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [wsMenuOpen, setWsMenuOpen] = useState(false);
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [newWsModalOpen, setNewWsModalOpen] = useState(false);
  const [newWsName, setNewWsName] = useState("");
  const [newWsError, setNewWsError] = useState<string | null>(null);
  const [creatingWs, setCreatingWs] = useState(false);

  const [recentNotifications, setRecentNotifications] = useState<
    AppNotification[]
  >([]);
  const [unreadCount, setUnreadCount] = useState(0);

  const topbarRef = useRef<HTMLElement>(null);
  const userId = user?.id ?? null;

  const loadNotifications = useCallback(async () => {
    if (!userId) return;
    try {
      const data = await notificationApi.list({ page_size: 5 });
      setRecentNotifications(data.items);
      setUnreadCount(data.unread_count);
    } catch {
      // Ignore transient notification fetch failures in shell.
    }
  }, [userId]);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications, activeWorkspace?.id]);

  useEffect(() => {
    const handleOutside = (event: MouseEvent) => {
      if (
        topbarRef.current &&
        !topbarRef.current.contains(event.target as Node)
      ) {
        setWsMenuOpen(false);
        setCreateMenuOpen(false);
        setNotifOpen(false);
        setProfileMenuOpen(false);
        setSearchOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setWsMenuOpen(false);
        setCreateMenuOpen(false);
        setNotifOpen(false);
        setProfileMenuOpen(false);
        setSearchOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  useEffect(() => {
    if (!workspacesLoading && !workspacesError && user && workspaces.length === 0) {
      navigate("/onboarding/workspace", { replace: true });
    }
  }, [workspacesLoading, workspacesError, user, workspaces.length, navigate]);

  const handleCreateWorkspace = async (e: FormEvent) => {
    e.preventDefault();
    setNewWsError(null);
    if (!newWsName.trim()) {
      setNewWsError("Workspace name is required.");
      return;
    }

    setCreatingWs(true);
    try {
      await createWorkspace(newWsName.trim());
      setNewWsName("");
      setNewWsModalOpen(false);
      navigate("/app/dashboard");
    } catch (err) {
      setNewWsError(
        err instanceof ApiError ? err.message : "Could not create workspace."
      );
    } finally {
      setCreatingWs(false);
    }
  };

  const runSearch = useCallback(
    async (rawQuery: string) => {
      const cleaned = rawQuery.trim();
      if (!cleaned || !activeWorkspace) {
        setSearchResults([]);
        setSearchOpen(false);
        setSearchError(null);
        return;
      }
      setSearching(true);
      setSearchError(null);
      setSearchOpen(true);
      try {
        const res = await searchApi.search(activeWorkspace.id, cleaned);
        setSearchResults(res.results);
      } catch (err) {
        setSearchError(
          err instanceof Error ? err.message : "Search failed."
        );
        setSearchResults([]);
      } finally {
        setSearching(false);
      }
    },
    [activeWorkspace]
  );

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runSearch(searchQuery);
  };

  const getSearchRoute = (item: SearchResultItem): string => {
    switch (item.entity_type) {
      case "task":
        return `/app/tasks/${item.id}`;
      case "project":
        return `/app/projects/${item.id}`;
      case "event":
        return `/app/events/${item.id}`;
      case "note":
        return `/app/notes/${item.id}`;
    }
  };

  const handleMarkAllNotificationsRead = async () => {
    try {
      await notificationApi.markAllRead();
      await loadNotifications();
    } catch {
      // Ignore transient failures.
    }
  };

  const handleOpenNotification = async (item: AppNotification) => {
    setNotifOpen(false);
    if (!item.is_read) {
      try {
        await notificationApi.markRead(item.id);
        await loadNotifications();
      } catch {
        // Ignore transient failures.
      }
    }
    const route = getNotificationRoute(item);
    navigate(route ?? "/app/notifications");
  };

  const handleSignOut = async () => {
    setProfileMenuOpen(false);
    await logout();
    navigate("/login", { replace: true });
  };

  const initials = (user?.full_name || "U")
    .split(" ")
    .map((part) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  const canManageWorkspace =
    activeWorkspace?.role === "owner" || activeWorkspace?.role === "admin";

  return (
    <div className="app-shell">
      <div
        className={`sidebar-backdrop ${mobileMenuOpen ? "visible" : ""}`}
        onClick={() => setMobileMenuOpen(false)}
      />

      <aside
        className={`sidebar ${sidebarCollapsed ? "collapsed" : ""} ${
          mobileMenuOpen ? "mobile-open" : ""
        }`}
        aria-label="Primary sidebar"
      >
        <div className="sidebar-header">
          <Link
            to="/app/dashboard"
            className="brand-mark"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Zuno dashboard"
          >
            {sidebarCollapsed ? (
              <ZunoLogo variant="mark" size={28} />
            ) : (
              <ZunoLogo size={26} />
            )}
          </Link>
          <button
            type="button"
            className="btn btn-ghost btn-sm sidebar-toggle"
            onClick={() => setSidebarCollapsed((prev) => !prev)}
            aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen size={17} />
            ) : (
              <PanelLeftClose size={17} />
            )}
          </button>
        </div>

        <nav className="sidebar-nav" aria-label="Workspace navigation">
          {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}
              onClick={() => setMobileMenuOpen(false)}
              title={sidebarCollapsed ? label : undefined}
            >
              <Icon size={18} />
              {!sidebarCollapsed && <span>{label}</span>}
            </NavLink>
          ))}
        </nav>
      </aside>

      <div className="app-main">
        <header className="topbar" ref={topbarRef}>
          <div className="topbar-left">
            <button
              type="button"
              className="btn btn-ghost btn-sm mobile-menu-btn"
              onClick={() => {
                setSidebarCollapsed(false);
                setMobileMenuOpen(true);
              }}
              aria-label="Open navigation menu"
            >
              <Menu size={20} />
            </button>

            <div className="dropdown-wrapper">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setWsMenuOpen((prev) => !prev);
                  setCreateMenuOpen(false);
                  setNotifOpen(false);
                  setProfileMenuOpen(false);
                }}
                aria-expanded={wsMenuOpen}
                aria-label="Workspace selector"
              >
                <span>{activeWorkspace?.name || "Select Workspace"}</span>
                <ChevronDown size={15} />
              </button>

              {wsMenuOpen && (
                <div className="dropdown-menu dropdown-menu-left" role="menu">
                  {workspaces.map((ws) => (
                    <button
                      key={ws.id}
                      type="button"
                      className="dropdown-item"
                      role="menuitem"
                      onClick={() => {
                        selectWorkspace(ws.id);
                        setWsMenuOpen(false);
                      }}
                    >
                      <span>{ws.name}</span>
                      {ws.id === activeWorkspace?.id && <Check size={15} />}
                    </button>
                  ))}
                  <div className="dropdown-divider" />
                  <button
                    type="button"
                    className="dropdown-item"
                    role="menuitem"
                    onClick={() => {
                      setWsMenuOpen(false);
                      setNewWsModalOpen(true);
                    }}
                  >
                    <span>+ Create Workspace</span>
                  </button>
                </div>
              )}
            </div>

            <div className="dropdown-wrapper">
              <form className="search-box" onSubmit={handleSearchSubmit}>
                <Search size={15} className="search-icon" />
                <input
                  type="search"
                  className="search-input"
                  placeholder="Search tasks, projects, events, notes..."
                  value={searchQuery}
                  onChange={(e) => {
                    const next = e.target.value;
                    setSearchQuery(next);
                    if (!next.trim()) {
                      setSearchOpen(false);
                      setSearchResults([]);
                    }
                  }}
                  aria-label="Global search"
                />
              </form>

              {searchOpen && (
                <div
                  className="dropdown-menu dropdown-menu-left search-results-menu"
                  role="listbox"
                  aria-label="Search results"
                >
                  {searching ? (
                    <div className="search-empty-msg">Searching...</div>
                  ) : searchError ? (
                    <div className="search-empty-msg text-danger">
                      {searchError}
                    </div>
                  ) : searchResults.length === 0 ? (
                    <div className="search-empty-msg">
                      No matching items found.
                    </div>
                  ) : (
                    searchResults.map((item) => (
                      <button
                        key={`${item.entity_type}-${item.id}`}
                        type="button"
                        className="dropdown-item"
                        role="option"
                        onClick={() => {
                          setSearchOpen(false);
                          navigate(getSearchRoute(item));
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 600 }}>{item.title}</div>
                          {item.subtitle && (
                            <div className="text-muted-sm" style={{ fontSize: "0.78rem" }}>
                              {item.subtitle}
                            </div>
                          )}
                        </div>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="topbar-right">
            <ThemeToggle />

            <div className="dropdown-wrapper">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  setCreateMenuOpen((prev) => !prev);
                  setWsMenuOpen(false);
                  setNotifOpen(false);
                  setProfileMenuOpen(false);
                }}
                aria-label="Create new item"
                aria-expanded={createMenuOpen}
              >
                <Plus size={16} />
                <span>Create</span>
              </button>

              {createMenuOpen && (
                <div className="dropdown-menu" role="menu">
                  <button
                    type="button"
                    className="dropdown-item"
                    role="menuitem"
                    onClick={() => {
                      setCreateMenuOpen(false);
                      navigate("/app/tasks?new=1");
                    }}
                  >
                    New Task
                  </button>
                  <button
                    type="button"
                    className="dropdown-item"
                    role="menuitem"
                    onClick={() => {
                      setCreateMenuOpen(false);
                      navigate("/app/projects?new=1");
                    }}
                  >
                    New Project
                  </button>
                  <button
                    type="button"
                    className="dropdown-item"
                    role="menuitem"
                    onClick={() => {
                      setCreateMenuOpen(false);
                      navigate("/app/events?new=1");
                    }}
                  >
                    New Event
                  </button>
                  <button
                    type="button"
                    className="dropdown-item"
                    role="menuitem"
                    onClick={() => {
                      setCreateMenuOpen(false);
                      navigate("/app/notes?new=1");
                    }}
                  >
                    New Note
                  </button>
                </div>
              )}
            </div>

            <div className="dropdown-wrapper">
              <button
                type="button"
                className="btn btn-ghost btn-sm notif-bell-btn"
                onClick={() => {
                  const next = !notifOpen;
                  setNotifOpen(next);
                  setWsMenuOpen(false);
                  setCreateMenuOpen(false);
                  setProfileMenuOpen(false);
                  if (next) void loadNotifications();
                }}
                aria-label="Notifications"
                aria-expanded={notifOpen}
              >
                <Bell size={18} />
                {unreadCount > 0 && (
                  <span className="notif-badge">
                    {unreadCount > 9 ? "9+" : unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="dropdown-menu" style={{ minWidth: 290 }}>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      padding: "6px 10px",
                      fontSize: "0.85rem",
                      fontWeight: 600,
                      gap: 8,
                    }}
                  >
                    <span>Notifications</span>
                    <div style={{ display: "flex", gap: 8 }}>
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ padding: "2px 6px", fontSize: "0.78rem" }}
                          onClick={() => void handleMarkAllNotificationsRead()}
                        >
                          Mark all read
                        </button>
                      )}
                      <Link
                        to="/app/notifications"
                        className="text-link"
                        style={{ fontSize: "0.8rem" }}
                        onClick={() => setNotifOpen(false)}
                      >
                        View all
                      </Link>
                    </div>
                  </div>
                  <div className="dropdown-divider" />
                  {recentNotifications.length === 0 ? (
                    <p
                      style={{
                        margin: 0,
                        padding: "12px 10px",
                        color: "var(--text-muted)",
                        fontSize: "0.86rem",
                      }}
                    >
                      No notifications yet. You&apos;re all caught up.
                    </p>
                  ) : (
                    <div className="notif-popover-list">
                      {recentNotifications.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          className={`dropdown-item notif-popover-item ${
                            !item.is_read ? "unread" : ""
                          }`}
                          onClick={() => void handleOpenNotification(item)}
                        >
                          <div>
                            <div style={{ fontWeight: item.is_read ? 500 : 700 }}>
                              {item.title}
                            </div>
                            <div className="text-muted-sm" style={{ fontSize: "0.78rem" }}>
                              {item.message}
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="dropdown-wrapper">
              <button
                type="button"
                className="avatar-btn"
                onClick={() => {
                  setProfileMenuOpen((prev) => !prev);
                  setWsMenuOpen(false);
                  setCreateMenuOpen(false);
                  setNotifOpen(false);
                }}
                aria-label="User menu"
                aria-expanded={profileMenuOpen}
              >
                <span className="avatar-circle">{initials}</span>
                <ChevronDown size={14} />
              </button>

              {profileMenuOpen && (
                <div className="dropdown-menu" role="menu">
                  <div style={{ padding: "8px 10px" }}>
                    <div style={{ fontWeight: 600, fontSize: "0.9rem" }}>
                      {user?.full_name}
                    </div>
                    <div style={{ color: "var(--text-subtle)", fontSize: "0.8rem" }}>
                      {user?.email}
                    </div>
                  </div>
                  <div className="dropdown-divider" />
                  <button
                    type="button"
                    className="dropdown-item"
                    role="menuitem"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      navigate("/app/profile");
                    }}
                  >
                    <span>My Profile</span>
                    <UserIcon size={15} />
                  </button>
                  {canManageWorkspace && (
                    <button
                      type="button"
                      className="dropdown-item"
                      role="menuitem"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        navigate("/app/settings");
                      }}
                    >
                      <span>Workspace Settings</span>
                      <Settings size={15} />
                    </button>
                  )}
                  <div className="dropdown-divider" />
                  <button
                    type="button"
                    className="dropdown-item"
                    role="menuitem"
                    onClick={() => void handleSignOut()}
                  >
                    <span>Sign Out</span>
                    <LogOut size={15} />
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="page-content">
          {workspacesLoading ? (
            <LoadingState label="Loading workspace..." />
          ) : workspacesError ? (
            <ErrorAlert message={workspacesError} onRetry={() => void reloadWorkspaces()} />
          ) : (
            <Outlet />
          )}
        </main>
      </div>

      <Modal
        title="Create New Workspace"
        isOpen={newWsModalOpen}
        isDirty={newWsName.trim().length > 0}
        onClose={() => {
          setNewWsName("");
          setNewWsError(null);
          setNewWsModalOpen(false);
        }}
      >
        {newWsError && <ErrorAlert message={newWsError} />}
        <form onSubmit={handleCreateWorkspace} noValidate>
          <div className="form-group">
            <label htmlFor="modal-workspace-name" className="form-label">
              Workspace Name
            </label>
            <input
              id="modal-workspace-name"
              type="text"
              className="form-input"
              value={newWsName}
              onChange={(e) => setNewWsName(e.target.value)}
              placeholder="e.g., Marketing Team"
              required
            />
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                if (
                  newWsName.trim().length > 0 &&
                  !window.confirm("Discard unsaved changes?")
                ) {
                  return;
                }
                setNewWsName("");
                setNewWsError(null);
                setNewWsModalOpen(false);
              }}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={creatingWs}>
              {creatingWs ? "Creating..." : "Create Workspace"}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
