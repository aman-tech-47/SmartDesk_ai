import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ApiError,
  setRefreshHandler,
  setUnauthorizedListener,
} from "../services/apiClient";
import {
  authApi,
  type LoginPayload,
  type RegisterPayload,
} from "../services/authApi";
import { tokenStorage } from "../services/tokenStorage";
import type { RegisterResponse, User } from "../types/api";

const REFRESH_LEAD_TIME_MS = 60_000;
const MIN_REFRESH_DELAY_MS = 5_000;

interface AuthContextValue {
  user: User | null;
  isLoading: boolean;
  login: (payload: LoginPayload) => Promise<User>;
  loginWithGoogle: (credential: string) => Promise<User>;
  register: (payload: RegisterPayload) => Promise<RegisterResponse>;
  logout: () => Promise<void>;
  updateProfile: (fullName: string) => Promise<User>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function getTokenRefreshDelayMs(token: string): number | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const normalized = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const decoded = JSON.parse(atob(normalized)) as { exp?: unknown };
    if (typeof decoded.exp !== "number") return null;
    const delay = decoded.exp * 1000 - Date.now() - REFRESH_LEAD_TIME_MS;
    return Math.max(MIN_REFRESH_DELAY_MS, delay);
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const refreshTimerRef = useRef<number | null>(null);

  const clearRefreshTimer = useCallback(() => {
    if (refreshTimerRef.current !== null) {
      window.clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
    }
  }, []);

  const performRefreshRef = useRef<() => Promise<string | null>>(async () => null);

  const scheduleRefresh = useCallback(
    (token: string) => {
      clearRefreshTimer();
      const delayMs = getTokenRefreshDelayMs(token);
      if (delayMs === null) return;
      refreshTimerRef.current = window.setTimeout(() => {
        void performRefreshRef.current();
      }, delayMs);
    },
    [clearRefreshTimer]
  );

  const performRefresh = useCallback(async (): Promise<string | null> => {
    try {
      const res = await authApi.refresh();
      tokenStorage.set(res.access_token);
      // Routine token refresh must keep the existing user reference when the
      // identity is unchanged, so dependent contexts do not re-run effects.
      setUser((prev) =>
        prev && prev.id === res.user.id ? prev : res.user
      );
      scheduleRefresh(res.access_token);
      return res.access_token;
    } catch {
      clearRefreshTimer();
      tokenStorage.clear();
      setUser(null);
      return null;
    }
  }, [clearRefreshTimer, scheduleRefresh]);

  useEffect(() => {
    performRefreshRef.current = performRefresh;
  }, [performRefresh]);

  useEffect(() => {
    setUnauthorizedListener(() => {
      clearRefreshTimer();
      tokenStorage.clear();
      setUser(null);
    });
    setRefreshHandler(performRefresh);
    return () => {
      setUnauthorizedListener(null);
      setRefreshHandler(null);
      clearRefreshTimer();
    };
  }, [clearRefreshTimer, performRefresh]);

  useEffect(() => {
    let active = true;
    const existingToken = tokenStorage.get();

    const restore = async () => {
      try {
        if (existingToken) {
          const me = await authApi.getMe();
          if (active) {
            setUser(me);
            scheduleRefresh(existingToken);
          }
          return;
        }
        const res = await authApi.refresh();
        if (active) {
          tokenStorage.set(res.access_token);
          setUser(res.user);
          scheduleRefresh(res.access_token);
        }
      } catch (err) {
        if (active) {
          if (err instanceof ApiError && err.status === 401) {
            tokenStorage.clear();
          }
          clearRefreshTimer();
          setUser(null);
        }
      } finally {
        if (active) setIsLoading(false);
      }
    };

    void restore();

    return () => {
      active = false;
    };
  }, [clearRefreshTimer, scheduleRefresh]);

  const login = useCallback(
    async (payload: LoginPayload) => {
      const res = await authApi.login(payload);
      tokenStorage.set(res.access_token);
      setUser(res.user);
      scheduleRefresh(res.access_token);
      return res.user;
    },
    [scheduleRefresh]
  );

  const loginWithGoogle = useCallback(
    async (credential: string) => {
      const res = await authApi.googleLogin(credential);
      tokenStorage.set(res.access_token);
      setUser(res.user);
      scheduleRefresh(res.access_token);
      return res.user;
    },
    [scheduleRefresh]
  );

  const register = useCallback(
    async (payload: RegisterPayload) => {
      clearRefreshTimer();
      tokenStorage.clear();
      setUser(null);
      return authApi.register(payload);
    },
    [clearRefreshTimer]
  );

  const logout = useCallback(async () => {
    clearRefreshTimer();
    try {
      await authApi.logout();
    } catch {
      // Ignore network errors during logout; always clear local state.
    } finally {
      tokenStorage.clear();
      setUser(null);
    }
  }, [clearRefreshTimer]);

  const updateProfile = useCallback(async (fullName: string) => {
    const updated = await authApi.updateMe(fullName);
    setUser(updated);
    return updated;
  }, []);

  const value = useMemo(
    () => ({
      user,
      isLoading,
      login,
      loginWithGoogle,
      register,
      logout,
      updateProfile,
    }),
    [user, isLoading, login, loginWithGoogle, register, logout, updateProfile]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return ctx;
}
