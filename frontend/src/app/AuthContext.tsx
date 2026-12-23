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
  classifyRefreshError,
  runSingleFlightRefresh,
  setRefreshHandler,
  setUnauthorizedListener,
  type RefreshResult,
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
const RETRY_BASE_DELAY_MS = 1_000;
const RETRY_MAX_DELAY_MS = 30_000;

interface AuthContextValue {
  user: User | null;
  isLoading: boolean;
  isReconnecting: boolean;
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

function isTokenDueForRefresh(token: string): boolean {
  const delay = getTokenRefreshDelayMs(token);
  return delay !== null && delay <= MIN_REFRESH_DELAY_MS;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const refreshTimerRef = useRef<number | null>(null);
  const retryAttemptRef = useRef(0);
  const retryPendingRef = useRef(false);
  const sessionActiveRef = useRef(false);

  const clearRefreshTimer = useCallback(() => {
    if (refreshTimerRef.current !== null) {
      window.clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
    }
  }, []);

  const scheduleRefresh = useCallback(
    (token: string) => {
      clearRefreshTimer();
      retryPendingRef.current = false;
      const delayMs = getTokenRefreshDelayMs(token);
      if (delayMs === null) return;
      refreshTimerRef.current = window.setTimeout(() => {
        refreshTimerRef.current = null;
        void runSingleFlightRefresh();
      }, delayMs);
    },
    [clearRefreshTimer]
  );

  const scheduleRetry = useCallback(() => {
    clearRefreshTimer();
    retryPendingRef.current = true;
    const attempt = retryAttemptRef.current + 1;
    retryAttemptRef.current = attempt;
    const exponent = Math.min(attempt - 1, 5);
    const delayMs = Math.min(
      RETRY_BASE_DELAY_MS * 2 ** exponent,
      RETRY_MAX_DELAY_MS
    );
    refreshTimerRef.current = window.setTimeout(() => {
      refreshTimerRef.current = null;
      void runSingleFlightRefresh();
    }, delayMs);
  }, [clearRefreshTimer]);

  const performRefresh = useCallback(async (): Promise<RefreshResult> => {
    try {
      const res = await authApi.refresh();
      tokenStorage.set(res.access_token);
      sessionActiveRef.current = true;
      retryAttemptRef.current = 0;
      // Routine token refresh must keep the existing user reference when the
      // identity is unchanged, so dependent contexts do not re-run effects.
      setUser((prev) => (prev && prev.id === res.user.id ? prev : res.user));
      setIsReconnecting(false);
      scheduleRefresh(res.access_token);
      return {
        status: "SUCCESS",
        accessToken: res.access_token,
        user: res.user,
      };
    } catch (err) {
      const result = classifyRefreshError(err);
      if (result.status === "INVALID_SESSION") {
        clearRefreshTimer();
        retryAttemptRef.current = 0;
        retryPendingRef.current = false;
        sessionActiveRef.current = false;
        tokenStorage.clear();
        setIsReconnecting(false);
        setUser(null);
        return result;
      }
      // TEMPORARY_FAILURE: keep the existing user and access token.
      setIsReconnecting(true);
      scheduleRetry();
      return result;
    }
  }, [clearRefreshTimer, scheduleRefresh, scheduleRetry]);

  const handleUnauthorized = useCallback(() => {
    clearRefreshTimer();
    retryAttemptRef.current = 0;
    retryPendingRef.current = false;
    sessionActiveRef.current = false;
    tokenStorage.clear();
    setIsReconnecting(false);
    setUser(null);
  }, [clearRefreshTimer]);

  useEffect(() => {
    setUnauthorizedListener(handleUnauthorized);
    setRefreshHandler(performRefresh);
    return () => {
      setUnauthorizedListener(null);
      setRefreshHandler(null);
      clearRefreshTimer();
    };
  }, [clearRefreshTimer, handleUnauthorized, performRefresh]);

  useEffect(() => {
    let active = true;
    sessionActiveRef.current = true;

    const restore = async () => {
      const existingToken = tokenStorage.get();
      try {
        if (existingToken) {
          const me = await authApi.getMe();
          if (!active) return;
          sessionActiveRef.current = true;
          retryAttemptRef.current = 0;
          setUser(me);
          setIsReconnecting(false);
          scheduleRefresh(existingToken);
          return;
        }
        await runSingleFlightRefresh();
      } catch (err) {
        if (!active) return;
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          handleUnauthorized();
        } else {
          // Temporary failure: preserve the token and keep retrying instead
          // of redirecting the user to the login page.
          setIsReconnecting(true);
          scheduleRetry();
        }
      } finally {
        if (active) setIsLoading(false);
      }
    };

    void restore();

    return () => {
      active = false;
    };
  }, [handleUnauthorized, scheduleRefresh, scheduleRetry]);

  useEffect(() => {
    const refreshNow = () => {
      retryAttemptRef.current = 0;
      retryPendingRef.current = false;
      clearRefreshTimer();
      void runSingleFlightRefresh();
    };

    const handleOnline = () => {
      if (!sessionActiveRef.current) return;
      refreshNow();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState !== "visible") return;
      if (!sessionActiveRef.current) return;
      const token = tokenStorage.get();
      if (retryPendingRef.current || !token || isTokenDueForRefresh(token)) {
        refreshNow();
        return;
      }
      // Reschedule in case a background tab throttled the proactive timer.
      scheduleRefresh(token);
    };

    window.addEventListener("online", handleOnline);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.removeEventListener("online", handleOnline);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [clearRefreshTimer, scheduleRefresh]);

  const login = useCallback(
    async (payload: LoginPayload) => {
      const res = await authApi.login(payload);
      tokenStorage.set(res.access_token);
      sessionActiveRef.current = true;
      retryAttemptRef.current = 0;
      setUser(res.user);
      setIsReconnecting(false);
      scheduleRefresh(res.access_token);
      return res.user;
    },
    [scheduleRefresh]
  );

  const loginWithGoogle = useCallback(
    async (credential: string) => {
      const res = await authApi.googleLogin(credential);
      tokenStorage.set(res.access_token);
      sessionActiveRef.current = true;
      retryAttemptRef.current = 0;
      setUser(res.user);
      setIsReconnecting(false);
      scheduleRefresh(res.access_token);
      return res.user;
    },
    [scheduleRefresh]
  );

  const register = useCallback(
    async (payload: RegisterPayload) => {
      clearRefreshTimer();
      retryAttemptRef.current = 0;
      retryPendingRef.current = false;
      sessionActiveRef.current = false;
      tokenStorage.clear();
      setIsReconnecting(false);
      setUser(null);
      return authApi.register(payload);
    },
    [clearRefreshTimer]
  );

  const logout = useCallback(async () => {
    clearRefreshTimer();
    retryAttemptRef.current = 0;
    retryPendingRef.current = false;
    sessionActiveRef.current = false;
    try {
      await authApi.logout();
    } catch {
      // Ignore network errors during logout; always clear local state.
    } finally {
      tokenStorage.clear();
      setIsReconnecting(false);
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
      isReconnecting,
      login,
      loginWithGoogle,
      register,
      logout,
      updateProfile,
    }),
    [
      user,
      isLoading,
      isReconnecting,
      login,
      loginWithGoogle,
      register,
      logout,
      updateProfile,
    ]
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
