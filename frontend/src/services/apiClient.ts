import { tokenStorage } from "./tokenStorage";
import type { User } from "../types/api";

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

export type RefreshResult =
  | { status: "SUCCESS"; accessToken: string; user: User | null }
  | { status: "INVALID_SESSION" }
  | { status: "TEMPORARY_FAILURE" };

type UnauthorizedListener = () => void;
type RefreshHandler = () => Promise<RefreshResult>;

let unauthorizedListener: UnauthorizedListener | null = null;
let refreshHandler: RefreshHandler | null = null;
let refreshInFlight: Promise<RefreshResult> | null = null;

export const CONNECTION_PROBLEM_MESSAGE =
  "Connection problem. Please check your internet connection and try again.";

export function setUnauthorizedListener(
  listener: UnauthorizedListener | null
): void {
  unauthorizedListener = listener;
}

export function setRefreshHandler(handler: RefreshHandler | null): void {
  refreshHandler = handler;
}

export function classifyRefreshError(error: unknown): RefreshResult {
  if (
    error instanceof ApiError &&
    (error.status === 401 || error.status === 403)
  ) {
    return { status: "INVALID_SESSION" };
  }
  // Network errors, DNS errors, timeouts, 5xx, and other missing or
  // non-auth responses are temporary failures.
  return { status: "TEMPORARY_FAILURE" };
}

async function defaultRefresh(): Promise<RefreshResult> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/auth/refresh`, {
      method: "POST",
      credentials: "include",
      headers: {
        "X-Requested-With": "XMLHttpRequest",
      },
    });
  } catch {
    // No HTTP response: network, DNS, timeout, or offline failure.
    return { status: "TEMPORARY_FAILURE" };
  }

  if (response.status === 401 || response.status === 403) {
    return { status: "INVALID_SESSION" };
  }

  if (!response.ok) {
    // 5xx, gateway, and rate-limit responses are not auth rejections.
    return { status: "TEMPORARY_FAILURE" };
  }

  try {
    const data = (await response.json()) as {
      access_token?: unknown;
      user?: User;
    };
    if (typeof data.access_token !== "string" || !data.access_token) {
      return { status: "TEMPORARY_FAILURE" };
    }
    tokenStorage.set(data.access_token);
    return {
      status: "SUCCESS",
      accessToken: data.access_token,
      user: data.user ?? null,
    };
  } catch {
    return { status: "TEMPORARY_FAILURE" };
  }
}

export function runSingleFlightRefresh(): Promise<RefreshResult> {
  if (refreshInFlight) {
    return refreshInFlight;
  }

  const executor: RefreshHandler = refreshHandler ?? defaultRefresh;
  const run = executor().catch(
    (): RefreshResult => ({ status: "TEMPORARY_FAILURE" })
  );
  refreshInFlight = run.finally(() => {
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
    const result = await runSingleFlightRefresh();
    if (result.status === "SUCCESS") {
      return apiRequestRaw(path, { ...options, _retried: true });
    }
    if (result.status === "INVALID_SESSION") {
      tokenStorage.clear();
      unauthorizedListener?.();
    } else {
      // Temporary refresh failure: keep the existing session and do not
      // treat the original 401 as a confirmed authentication rejection.
      throw new ApiError(0, CONNECTION_PROBLEM_MESSAGE);
    }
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
