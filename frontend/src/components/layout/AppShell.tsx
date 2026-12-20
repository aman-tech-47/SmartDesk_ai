import {
  BarChart3,
  Bell,
  Calendar,
  Check,
  CheckSquare,
  ChevronDown,
  FileText,
  FolderKanban,
  History,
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
  X,
  type LucideIcon,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { Link, NavLink, Outlet, useNavigate } from "react-router-dom";
import { useAuth } from "../../app/AuthContext";
import { useWorkspace } from "../../app/WorkspaceContext";
import { usePermissions } from "../../app/permissions";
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

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  requires?: "notes" | "audit";
}

const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: "Overview",
    items: [
      { to: "/app/dashboard", label: "Dashboard", icon: LayoutDashboard },
    ],
  },
  {
    label: "Work",
    items: [
      { to: "/app/tasks", label: "My Tasks", icon: CheckSquare },
      { to: "/app/projects", label: "Projects", icon: FolderKanban },
      { to: "/app/events", label: "Events", icon: Sparkles },
      { to: "/app/calendar", label: "Calendar", icon: Calendar },
    ],
  },
  {
    label: "Workspace",
    items: [
      {
        to: "/app/notes",
        label: "Notes",
        icon: FileText,
        requires: "notes",
      },
      { to: "/app/team", label: "Team", icon: Users },
      { to: "/app/reports", label: "Reports", icon: BarChart3 },
      {
        to: "/app/audit",
        label: "Activity",
        icon: History,
        requires: "audit",
      },
    ],
  },
  {
    label: "Account",
    items: [
      { to: "/app/settings", label: "Settings", icon: Settings },
    ],
  },
];

const SEARCH_GROUP_LABELS: Record<SearchResultItem["entity_type"], string> = {
  task: "Tasks",
  project: "Projects",
  event: "Events",
  note: "Notes",
};

const SEARCH_GROUP_ORDER: SearchResultItem["entity_type"][] = [
  "task",
  "project",
  "event",
  "note",
];

function SearchResultIcon({
  type,
}: {
  type: SearchResultItem["entity_type"];
}) {
  switch (type) {
    case "task":
      return <CheckSquare size={15} aria-hidden="true" />;
    case "project":
      return <FolderKanban size={15} aria-hidden="true" />;
    case "event":
      return <Sparkles size={15} aria-hidden="true" />;
    case "note":
      return <FileText size={15} aria-hidden="true" />;
  }
}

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
  const {
    canCreateTasks,
    canCreateProjects,
    canCreateEvents,
    canCreateNotes,
    canViewNotes,
    canViewAudit,
  } = usePermissions();
  const canCreateResources =
    canCreateTasks || canCreateProjects || canCreateEvents || canCreateNotes;
  const navigate = useNavigate();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);

  const [wsMenuOpen, setWsMenuOpen] = useState(false);
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchActiveIndex, setSearchActiveIndex] = useState(-1);
  const mobileSearchInputRef = useRef<HTMLInputElement>(null);
  const mobileSearchOpenRef = useRef(false);

  const [newWsModalOpen, setNewWsModalOpen] = useState(false);
  const [newWsName, setNewWsName] = useState("");
  const [newWsError, setNewWsError] = useState<string | null>(null);
  const [creatingWs, setCreatingWs] = useState(false);

  const [recentNotifications, setRecentNotifications] = useState<
    AppNotification[]
  >([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notificationToast, setNotificationToast] =
    useState<AppNotification | null>(null);
  const [notificationError, setNotificationError] = useState<string | null>(
    null
  );
  const knownNotificationIdsRef = useRef<Set<string>>(new Set());
  const notificationsInitializedRef = useRef(false);
  const notificationGenerationRef = useRef(0);
  const notificationInFlightGenerationRef = useRef<number | null>(null);
  const notificationFailureCountRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);

  const topbarRef = useRef<HTMLElement>(null);
  const userId = user?.id ?? null;

  useEffect(() => {
    mobileSearchOpenRef.current = mobileSearchOpen;
    if (mobileSearchOpen) {
      window.setTimeout(() => mobileSearchInputRef.current?.focus(), 0);
    }
  }, [mobileSearchOpen]);

  useEffect(() => {
    notificationGenerationRef.current += 1;
    notificationInFlightGenerationRef.current = null;
    knownNotificationIdsRef.current = new Set();
    notificationsInitializedRef.current = false;
    notificationFailureCountRef.current = 0;
    setRecentNotifications([]);
    setUnreadCount(0);
    setNotificationToast(null);
    setNotificationError(null);
    setNotifOpen(false);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
  }, [userId]);

  const loadNotifications = useCallback(
    async (options?: { toastNew?: boolean }) => {
      if (!userId) return;
      const generation = notificationGenerationRef.current;
      if (notificationInFlightGenerationRef.current === generation) return;
      notificationInFlightGenerationRef.current = generation;
      try {
        const data = await notificationApi.list({ page_size: 10 });
        if (notificationGenerationRef.current !== generation) return;
        const known = knownNotificationIdsRef.current;
        const newItems = data.items.filter((item) => !known.has(item.id));
        data.items.forEach((item) => known.add(item.id));
        if (
          options?.toastNew &&
          notificationsInitializedRef.current &&
          newItems.length > 0
        ) {
          const newest = newItems[0];
          setNotificationToast(newest);
          if (toastTimerRef.current !== null) {
            window.clearTimeout(toastTimerRef.current);
          }
          toastTimerRef.current = window.setTimeout(() => {
            setNotificationToast(null);
          }, 6000);
        }
        notificationsInitializedRef.current = true;
        notificationFailureCountRef.current = 0;
        setNotificationError(null);
        setRecentNotifications(data.items.slice(0, 5));
        setUnreadCount(data.unread_count);
      } catch {
        if (notificationGenerationRef.current !== generation) return;
        notificationFailureCountRef.current += 1;
        if (notificationFailureCountRef.current >= 2) {
          setNotificationError(
            "Could not load notifications. Check your connection and try again."
          );
        }
      } finally {
        if (notificationInFlightGenerationRef.current === generation) {
          notificationInFlightGenerationRef.current = null;
        }
      }
    },
    [userId]
  );

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications, activeWorkspace?.id]);

  useEffect(() => {
    if (!userId) return;
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      void loadNotifications({ toastNew: true });
    }, 20000);
    const handleFocusOrVisible = () => {
      if (document.visibilityState !== "hidden") {
        void loadNotifications({ toastNew: true });
      }
    };
    window.addEventListener("focus", handleFocusOrVisible);
    document.addEventListener("visibilitychange", handleFocusOrVisible);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("focus", handleFocusOrVisible);
      document.removeEventListener("visibilitychange", handleFocusOrVisible);
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, [userId, loadNotifications]);

  const visibleNavGroups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => {
      if (item.requires === "notes") return canViewNotes;
      if (item.requires === "audit") return canViewAudit;
      return true;
    }),
  }));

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
        if (mobileSearchOpenRef.current) {
          setMobileSearchOpen(false);
        }
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setWsMenuOpen(false);
        setCreateMenuOpen(false);
        setNotifOpen(false);
        setProfileMenuOpen(false);
        setSearchOpen(false);
        setMobileSearchOpen(false);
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
        setSearchActiveIndex(-1);
        return;
      }
      setSearching(true);
      setSearchError(null);
      setSearchOpen(true);
      setSearchActiveIndex(-1);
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

  const handleSearchInputKeyDown = (
    event: ReactKeyboardEvent<HTMLInputElement>
  ) => {
    if (!searchOpen || searchResults.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSearchActiveIndex((prev) => (prev + 1) % searchResults.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSearchActiveIndex((prev) =>
        prev <= 0 ? searchResults.length - 1 : prev - 1
      );
    } else if (event.key === "Enter" && searchActiveIndex >= 0) {
      event.preventDefault();
      const item = searchResults[searchActiveIndex];
      if (item) {
        setSearchOpen(false);
        setMobileSearchOpen(false);
        navigate(getSearchRoute(item));
      }
    }
  };

  const renderSearchResults = () => {
    if (!searchOpen) return null;
    return (
      <div
        className="dropdown-menu dropdown-menu-left search-results-menu"
        role="listbox"
        aria-label="Search results"
      >
        {searching ? (
          <div className="search-empty-msg" role="status">
            <span className="spinner spinner-sm" aria-hidden="true" />
            <span>Searching...</span>
          </div>
        ) : searchError ? (
          <div className="search-empty-msg text-danger" role="alert">
            {searchError}
          </div>
        ) : searchResults.length === 0 ? (
          <div className="search-empty-msg">
            No matching items found. Try a task, project, event, or note
            title.
          </div>
        ) : (
          SEARCH_GROUP_ORDER.map((type) => {
            const groupItems = searchResults.filter(
              (item) => item.entity_type === type
            );
            if (groupItems.length === 0) return null;
            return (
              <div key={type} className="search-result-group">
                <div className="search-result-group-label">
                  {SEARCH_GROUP_LABELS[type]}
                </div>
                {groupItems.map((item) => {
                  const flatIndex = searchResults.indexOf(item);
                  return (
                    <button
                      key={`${item.entity_type}-${item.id}`}
                      type="button"
                      className={`dropdown-item search-result-item ${
                        flatIndex === searchActiveIndex ? "active" : ""
                      }`}
                      role="option"
                      aria-selected={flatIndex === searchActiveIndex}
                      onMouseEnter={() => setSearchActiveIndex(flatIndex)}
                      onClick={() => {
                        setSearchOpen(false);
                        setMobileSearchOpen(false);
                        navigate(getSearchRoute(item));
                      }}
                    >
                      <span className="search-result-icon" aria-hidden="true">
                        <SearchResultIcon type={item.entity_type} />
                      </span>
                      <span className="search-result-text">
                        <span className="search-result-title">
                          {item.title}
                        </span>
                        {item.subtitle && (
                          <span className="text-muted-sm" style={{ display: "block", fontSize: "0.78rem" }}>
                            {item.subtitle}
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            );
          })
        )}
      </div>
    );
  };

  const initials = (user?.full_name || "U")
    .split(" ")
    .map((part) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  const workspaceInitial = (activeWorkspace?.name || "W")
    .trim()
    .charAt(0)
    .toUpperCase();

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>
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
          <button
            type="button"
            className="btn btn-ghost btn-sm sidebar-mobile-close"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation menu"
          >
            <X size={18} />
          </button>
        </div>

        <nav className="sidebar-nav" aria-label="Workspace navigation">
          {visibleNavGroups.map((group) => (
            <div className="nav-group" key={group.label}>
              <span className="nav-group-label">{group.label}</span>
              {group.items.map(({ to, label, icon: Icon }) => (
                <NavLink
                  key={to}
                  to={to}
                  className={({ isActive }) =>
                    `nav-item ${isActive ? "active" : ""}`
                  }
                  onClick={() => setMobileMenuOpen(false)}
                  title={sidebarCollapsed ? label : undefined}
                >
                  <Icon size={18} aria-hidden="true" />
                  {!sidebarCollapsed && <span>{label}</span>}
                </NavLink>
              ))}
            </div>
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
                className="btn btn-secondary btn-sm workspace-selector-btn"
                onClick={() => {
                  setWsMenuOpen((prev) => !prev);
                  setCreateMenuOpen(false);
                  setNotifOpen(false);
                  setProfileMenuOpen(false);
                }}
                aria-expanded={wsMenuOpen}
                aria-label="Workspace selector"
              >
                <span className="workspace-tile" aria-hidden="true">
                  {workspaceInitial}
                </span>
                <span className="workspace-selector-text">
                  <span className="workspace-selector-name">
                    {activeWorkspace?.name || "Select Workspace"}
                  </span>
                  {activeWorkspace?.role && (
                    <span className="workspace-selector-role">
                      {activeWorkspace.role}
                    </span>
                  )}
                </span>
                <ChevronDown size={15} />
              </button>

              {wsMenuOpen && (
                <div className="dropdown-menu dropdown-menu-left" role="menu">
                  <div className="dropdown-label">Your workspaces</div>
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
                      {ws.id === activeWorkspace?.id && (
                        <Check size={15} aria-hidden="true" />
                      )}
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

            <button
              type="button"
              className="btn btn-ghost btn-sm mobile-search-btn"
              onClick={() => setMobileSearchOpen(true)}
              aria-label="Open search"
            >
              <Search size={18} />
            </button>

            <div className="dropdown-wrapper search-wrapper">
              <form className="search-box" onSubmit={handleSearchSubmit}>
                <Search size={15} className="search-icon" aria-hidden="true" />
                <input
                  type="search"
                  className="search-input"
                  placeholder="Search tasks, projects, events, notes..."
                  value={searchQuery}
                  onChange={(e) => {
                    const next = e.target.value;
                    setSearchQuery(next);
                    setSearchActiveIndex(-1);
                    if (!next.trim()) {
                      setSearchOpen(false);
                      setSearchResults([]);
                    }
                  }}
                  onKeyDown={handleSearchInputKeyDown}
                  aria-label="Global search"
                />
              </form>

              {renderSearchResults()}
            </div>
          </div>

          <div className="topbar-right">
            <ThemeToggle />

            {canCreateResources && (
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
                  <div className="dropdown-label">Create new</div>
                  {canCreateTasks && (
                    <button
                      type="button"
                      className="dropdown-item"
                      role="menuitem"
                      onClick={() => {
                        setCreateMenuOpen(false);
                        navigate("/app/tasks?new=1");
                      }}
                    >
                      <span>New Task</span>
                      <CheckSquare size={15} aria-hidden="true" />
                    </button>
                  )}
                  {canCreateProjects && (
                    <button
                      type="button"
                      className="dropdown-item"
                      role="menuitem"
                      onClick={() => {
                        setCreateMenuOpen(false);
                        navigate("/app/projects?new=1");
                      }}
                    >
                      <span>New Project</span>
                      <FolderKanban size={15} aria-hidden="true" />
                    </button>
                  )}
                  {canCreateEvents && (
                    <button
                      type="button"
                      className="dropdown-item"
                      role="menuitem"
                      onClick={() => {
                        setCreateMenuOpen(false);
                        navigate("/app/events?new=1");
                      }}
                    >
                      <span>New Event</span>
                      <Sparkles size={15} aria-hidden="true" />
                    </button>
                  )}
                  {canCreateNotes && (
                    <button
                      type="button"
                      className="dropdown-item"
                      role="menuitem"
                      onClick={() => {
                        setCreateMenuOpen(false);
                        navigate("/app/notes?new=1");
                      }}
                    >
                      <span>New Note</span>
                      <FileText size={15} aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}
            </div>
            )}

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
                <div className="dropdown-menu notif-menu">
                  <div className="notif-menu-header">
                    <span className="notif-menu-title">Notifications</span>
                    <div className="notif-menu-actions">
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
                  {notificationError && (
                    <div
                      className="notif-error"
                      role="alert"
                      style={{
                        padding: "10px 12px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                      }}
                    >
                      <span style={{ fontSize: "0.82rem" }}>
                        {notificationError}
                      </span>
                      <button
                        type="button"
                        className="text-link"
                        style={{ fontSize: "0.8rem" }}
                        onClick={() => void loadNotifications()}
                      >
                        Retry
                      </button>
                    </div>
                  )}
                  {recentNotifications.length === 0 ? (
                    <p className="notif-empty">
                      No notifications yet. You&apos;re all caught up.
                    </p>
                  ) : (
                    <div className="notif-menu-body notif-popover-list">
                      {recentNotifications.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          className={`dropdown-item notif-popover-item ${
                            !item.is_read ? "unread" : ""
                          }`}
                          onClick={() => void handleOpenNotification(item)}
                        >
                          {!item.is_read && (
                            <span
                              className="notif-unread-dot"
                              aria-hidden="true"
                            />
                          )}
                          <span className="notif-item-text">
                            <span
                              className="notif-item-title"
                              style={{
                                display: "block",
                                fontWeight: item.is_read ? 500 : 700,
                              }}
                            >
                              {item.title}
                            </span>
                            <span
                              className="notif-item-message"
                              style={{ display: "block" }}
                            >
                              {item.message}
                            </span>
                          </span>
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
                  <div className="user-menu-header">
                    <span className="avatar-circle" aria-hidden="true">
                      {initials}
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div className="user-menu-name">{user?.full_name}</div>
                      <div className="user-menu-email">{user?.email}</div>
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
                    <UserIcon size={15} aria-hidden="true" />
                  </button>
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
                    <Settings size={15} aria-hidden="true" />
                  </button>
                  <div className="dropdown-divider" />
                  <button
                    type="button"
                    className="dropdown-item"
                    role="menuitem"
                    onClick={() => void handleSignOut()}
                  >
                    <span>Sign Out</span>
                    <LogOut size={15} aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
          </div>

          {mobileSearchOpen && (
            <div className="mobile-search-panel">
              <form className="mobile-search-form" onSubmit={handleSearchSubmit}>
                <Search size={16} className="search-icon" aria-hidden="true" />
                <input
                  ref={mobileSearchInputRef}
                  type="search"
                  className="search-input"
                  placeholder="Search tasks, projects, events, notes..."
                  value={searchQuery}
                  onChange={(e) => {
                    const next = e.target.value;
                    setSearchQuery(next);
                    setSearchActiveIndex(-1);
                    if (!next.trim()) {
                      setSearchOpen(false);
                      setSearchResults([]);
                    }
                  }}
                  onKeyDown={handleSearchInputKeyDown}
                  aria-label="Global search"
                />
                <button
                  type="button"
                  className="btn btn-ghost btn-sm mobile-search-close"
                  onClick={() => {
                    setMobileSearchOpen(false);
                    setSearchOpen(false);
                  }}
                  aria-label="Close search"
                >
                  <X size={18} />
                </button>
              </form>
              <div className="mobile-search-results">
                {renderSearchResults()}
              </div>
            </div>
          )}
        </header>

        <main className="page-content" id="main-content" tabIndex={-1}>
          {workspacesLoading ? (
            <LoadingState label="Loading workspace..." />
          ) : workspacesError ? (
            <ErrorAlert message={workspacesError} onRetry={() => void reloadWorkspaces()} />
          ) : (
            <Outlet />
          )}
        </main>
      </div>

      {notificationToast && (
        <div
          className="card notification-toast"
          role="status"
          aria-live="polite"
          style={{
            position: "fixed",
            right: 20,
            bottom: 20,
            zIndex: 1000,
            maxWidth: 360,
            padding: 14,
            display: "flex",
            gap: 10,
            alignItems: "flex-start",
          }}
        >
          <button
            type="button"
            className="text-link"
            style={{
              flex: 1,
              textAlign: "left",
              background: "none",
              border: 0,
              padding: 0,
            }}
            onClick={() => {
              const item = notificationToast;
              setNotificationToast(null);
              void handleOpenNotification(item);
            }}
          >
            <strong style={{ display: "block" }}>
              {notificationToast.title}
            </strong>
            <span className="text-muted-sm">{notificationToast.message}</span>
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-label="Dismiss notification"
            onClick={() => setNotificationToast(null)}
          >
            <X size={14} />
          </button>
        </div>
      )}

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
          <div className="modal-actions">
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
