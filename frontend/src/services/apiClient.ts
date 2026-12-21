import { tokenStorage } from "./tokenStorage";

export const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL || "/api/v1"
).replace(/\/$/, "");

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

type UnauthorizedListener = () => void;
type RefreshHandler = () => Promise<string | null>;

let unauthorizedListener: UnauthorizedListener | null = null;
let refreshHandler: RefreshHandler | null = null;
let refreshInFlight: Promise<string | null> | null = null;

export function setUnauthorizedListener(
  listener: UnauthorizedListener | null
): void {
  unauthorizedListener = listener;
}

export function setRefreshHandler(handler: RefreshHandler | null): void {
  refreshHandler = handler;
}

export function runSingleFlightRefresh(): Promise<string | null> {
  if (refreshInFlight) {
    return refreshInFlight;
  }

  const executor: RefreshHandler =
    refreshHandler ??
    (async () => {
      const response = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: "POST",
        credentials: "include",
        headers: {
          "X-Requested-With": "XMLHttpRequest",
        },
      });
      if (!response.ok) {
        return null;
      }
      const data = (await response.json()) as { access_token?: string };
      if (!data.access_token) {
        return null;
      }
      tokenStorage.set(data.access_token);
      return data.access_token;
    });

  refreshInFlight = executor().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

interface RequestOptions extends Omit<RequestInit, "body"> {
  body?: unknown;
  _retried?: boolean;
}

function shouldAttemptRefresh(path: string): boolean {
  return (
    path !== "/auth/login" &&
    path !== "/auth/register" &&
    path !== "/auth/google" &&
    path !== "/auth/refresh" &&
    path !== "/auth/logout"
  );
}

export async function apiRequestRaw(
  path: string,
  options: RequestOptions = {}
): Promise<Response> {
  const { body, headers, _retried = false, ...rest } = options;
  const token = tokenStorage.get();

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...rest,
    credentials: "include",
    headers: {
      "X-Requested-With": "XMLHttpRequest",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (response.status === 401 && !_retried && shouldAttemptRefresh(path)) {
    const newToken = await runSingleFlightRefresh();
    if (newToken) {
      return apiRequestRaw(path, { ...options, _retried: true });
    }
    tokenStorage.clear();
    unauthorizedListener?.();
  }

  return response;
}

export async function apiRequest<T>(
  path: string,
  options: RequestOptions = {}
): Promise<T> {
  const response = await apiRequestRaw(path, options);

  if (response.status === 204) {
    return undefined as T;
  }

  let data: unknown = null;
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    data = await response.json();
  }

  if (!response.ok) {
    const detail = extractErrorMessage(data, response.status);
    throw new ApiError(response.status, detail);
  }

  return data as T;
}

function extractErrorMessage(data: unknown, status: number): string {
  if (data && typeof data === "object" && "detail" in data) {
    const detail = (data as { detail: unknown }).detail;
    if (typeof detail === "string") {
      return detail;
    }
    if (Array.isArray(detail) && detail.length > 0) {
      const first = detail[0];
      if (first && typeof first === "object" && "msg" in first) {
        return String((first as { msg: unknown }).msg);
      }
    }
  }
  if (status === 401) return "Please sign in to continue.";
  if (status === 403) return "You do not have permission to perform this action.";
  return "Something went wrong. Please try again.";
}
