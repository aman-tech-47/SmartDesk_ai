import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { workspaceApi } from "../services/workspaceApi";
import type { Workspace } from "../types/api";
import { useAuth } from "./AuthContext";

const ACTIVE_WORKSPACE_STORAGE_KEY = "smartdesk_active_workspace_id";

interface WorkspaceContextValue {
  workspaces: Workspace[];
  activeWorkspace: Workspace | null;
  isLoading: boolean;
  error: string | null;
  selectWorkspace: (workspaceId: string) => void;
  createWorkspace: (name: string) => Promise<Workspace>;
  updateActiveWorkspace: (name: string) => Promise<Workspace>;
  deleteActiveWorkspace: () => Promise<void>;
  reloadWorkspaces: () => Promise<void>;
  refreshWorkspaces: () => Promise<void>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | undefined>(
  undefined
);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(() =>
    localStorage.getItem(ACTIVE_WORKSPACE_STORAGE_KEY)
  );
  const [isLoading, setIsLoading] = useState(false);
  const [loadedUserId, setLoadedUserId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reloadWorkspaces = useCallback(async () => {
    if (!userId) {
      setWorkspaces([]);
      setError(null);
      setLoadedUserId(null);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      const list = await workspaceApi.list();
      setWorkspaces(list);
      setActiveWorkspaceId((prevId) => {
        const stored = prevId || localStorage.getItem(ACTIVE_WORKSPACE_STORAGE_KEY);
        if (stored && list.some((ws) => ws.id === stored)) {
          return stored;
        }
        const firstId = list[0]?.id ?? null;
        if (firstId) {
          localStorage.setItem(ACTIVE_WORKSPACE_STORAGE_KEY, firstId);
        } else {
          localStorage.removeItem(ACTIVE_WORKSPACE_STORAGE_KEY);
        }
        return firstId;
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load workspaces."
      );
    } finally {
      setLoadedUserId(userId);
      setIsLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void reloadWorkspaces();
  }, [reloadWorkspaces]);

  const refreshWorkspaces = useCallback(async () => {
    if (!userId) return;
    try {
      const list = await workspaceApi.list();
      setWorkspaces(list);
      setActiveWorkspaceId((prevId) => {
        const stored = prevId || localStorage.getItem(ACTIVE_WORKSPACE_STORAGE_KEY);
        if (stored && list.some((ws) => ws.id === stored)) {
          return stored;
        }
        const firstId = list[0]?.id ?? null;
        if (firstId) {
          localStorage.setItem(ACTIVE_WORKSPACE_STORAGE_KEY, firstId);
        } else {
          localStorage.removeItem(ACTIVE_WORKSPACE_STORAGE_KEY);
        }
        return firstId;
      });
    } catch {
      // Keep the current workspace state if a silent role refresh fails.
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    const handleSync = () => {
      if (document.visibilityState !== "hidden") {
        void refreshWorkspaces();
      }
    };
    window.addEventListener("focus", handleSync);
    document.addEventListener("visibilitychange", handleSync);
    return () => {
      window.removeEventListener("focus", handleSync);
      document.removeEventListener("visibilitychange", handleSync);
    };
  }, [userId, refreshWorkspaces]);

  const selectWorkspace = useCallback((workspaceId: string) => {
    setActiveWorkspaceId(workspaceId);
    localStorage.setItem(ACTIVE_WORKSPACE_STORAGE_KEY, workspaceId);
  }, []);

  const createWorkspace = useCallback(async (name: string) => {
    const created = await workspaceApi.create(name);
    setWorkspaces((prev) => [...prev, created]);
    setActiveWorkspaceId(created.id);
    localStorage.setItem(ACTIVE_WORKSPACE_STORAGE_KEY, created.id);
    return created;
  }, []);

  const updateActiveWorkspace = useCallback(
    async (name: string) => {
      if (!activeWorkspaceId) {
        throw new Error("No active workspace selected.");
      }
      const updated = await workspaceApi.update(activeWorkspaceId, name);
      setWorkspaces((prev) =>
        prev.map((ws) => (ws.id === updated.id ? updated : ws))
      );
      return updated;
    },
    [activeWorkspaceId]
  );

  const deleteActiveWorkspace = useCallback(async () => {
    if (!activeWorkspaceId) {
      throw new Error("No active workspace selected.");
    }
    const targetId = activeWorkspaceId;
    await workspaceApi.remove(targetId);
    const remaining = workspaces.filter((ws) => ws.id !== targetId);
    setWorkspaces(remaining);
    const nextId = remaining[0]?.id ?? null;
    setActiveWorkspaceId(nextId);
    if (nextId) {
      localStorage.setItem(ACTIVE_WORKSPACE_STORAGE_KEY, nextId);
    } else {
      localStorage.removeItem(ACTIVE_WORKSPACE_STORAGE_KEY);
    }
  }, [activeWorkspaceId, workspaces]);

  const activeWorkspace = useMemo(
    () => workspaces.find((ws) => ws.id === activeWorkspaceId) ?? null,
    [workspaces, activeWorkspaceId]
  );

  // Keep mounted pages stable during background reloads, but still show a
  // loading state for first load, user changes, and retries with no data.
  const effectiveLoading =
    (userId !== null && loadedUserId !== userId) ||
    (isLoading && workspaces.length === 0);

  const value = useMemo(
    () => ({
      workspaces,
      activeWorkspace,
      isLoading: effectiveLoading,
      error,
      selectWorkspace,
      createWorkspace,
      updateActiveWorkspace,
      deleteActiveWorkspace,
      reloadWorkspaces,
      refreshWorkspaces,
    }),
    [
      workspaces,
      activeWorkspace,
      effectiveLoading,
      error,
      selectWorkspace,
      createWorkspace,
      updateActiveWorkspace,
      deleteActiveWorkspace,
      reloadWorkspaces,
      refreshWorkspaces,
    ]
  );

  return (
    <WorkspaceContext.Provider value={value}>
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error("useWorkspace must be used within a WorkspaceProvider");
  }
  return ctx;
}
