# SmartDesk — Improve Auth Plan (Automatic JWT Refresh & Session Safeguards)

This document defines the architecture, API contract, database schema, security safeguards, frontend changes, and verification plan for upgrading SmartDesk authentication on branch **`feature/improve-auth`**.

---

## 1. Objectives & Requirements

1. **Short-lived Access Tokens (5 minutes)**:
   * Reduce `ACCESS_TOKEN_EXPIRE_MINUTES` from `15` to **`5`** minutes.
   * Store the access token **in memory** on the frontend (replacing `sessionStorage`) and send it via `Authorization: Bearer <token>`.
2. **Persistent Browser Sessions via Refresh Cookies (7-day sliding, 30-day absolute)**:
   * Issue a cryptographically random refresh token stored in a **`Secure`, `HttpOnly`** cookie (`Path=/api/v1/auth`).
   * **Sliding expiration**: Each refresh token is valid for **7 days**.
   * **Absolute session lifetime**: Each login/registration creates a device session family with a hard **30-day** maximum lifetime (`absolute_expires_at`); rotated tokens cannot extend past that cap.
3. **Separate Device Sessions**:
   * Each `login` / `register` creates its own independent `family_id`.
   * Logging out on one browser/device (or revoking one compromised family) never logs out other devices.
4. **Atomic Token Rotation & Reuse Detection**:
   * Store only **SHA-256 hashes** of refresh tokens in PostgreSQL/SQLite (`refresh_sessions`).
   * Consume refresh tokens atomically using a conditional database `UPDATE` so two concurrent requests cannot both use the same token.
   * If an already-revoked refresh token is replayed, revoke the entire `family_id` immediately and return `401`.
5. **Automatic Frontend Refresh (Proactive + Reactive)**:
   * **Startup restore**: On page load / browser reopen, silently call `POST /api/v1/auth/refresh` to obtain a fresh access token and user profile.
   * **Proactive refresh**: Schedule a timer ~60 seconds before the 5-minute `exp` claim to refresh silently in the background.
   * **Reactive fallback**: Deduplicate concurrent `401` responses behind a single shared in-flight refresh promise and retry the failed request once.
6. **Comprehensive Session Revocation**:
   * Revoke the current device family on **logout**.
   * Revoke all active sessions for a user on **password change**, **account deactivation (`is_active = False`)**, or **account deletion**.

---

## 2. Backend Design (`backend/`)

### 2.1 Configuration (`backend/app/core/config.py`)
Add settings with safe defaults and production validation:
* `ACCESS_TOKEN_EXPIRE_MINUTES: int = 5`
* `REFRESH_TOKEN_EXPIRE_DAYS: int = 7`
* `ABSOLUTE_SESSION_EXPIRE_DAYS: int = 30`
* `REFRESH_COOKIE_NAME: str = "smartdesk_refresh_token"`
* `COOKIE_SECURE: bool | None = None` (defaults to `True` when `APP_ENV == "production"`, `False` in local HTTP dev/test)
* `COOKIE_SAMESITE: Literal["lax", "strict", "none"] | None = None` (defaults to `"none"` in production for cross-origin Vercel ↔ Render HTTPS, `"lax"` in local dev)
* Keep `validate_production_settings`: in production, require `COOKIE_SAMESITE != "none"` only when secure is `True` (browser requirement: `SameSite=None` requires `Secure=True`).

### 2.2 Database Model & Alembic Migration (`backend/app/models/refresh_session.py`)
New `refresh_sessions` table:
* `id: UUID` (PK, `uuid4`)
* `user_id: UUID` (FK `users.id`, `ondelete="CASCADE"`, indexed)
* `family_id: UUID` (indexed — identifies one device login chain)
* `token_hash: str` (`String(64)`, unique, indexed — SHA-256 hex digest of raw secret)
* `expires_at: datetime` (`DateTime(timezone=True)`, indexed — `min(now + 7d, absolute_expires_at)`)
* `absolute_expires_at: datetime` (`DateTime(timezone=True)` — `created_at + 30d`, preserved across rotations)
* `revoked_at: datetime | None` (`DateTime(timezone=True)`, nullable)
* `revoked_reason: str | None` (`String(40)`, nullable — e.g. `"rotated"`, `"logout"`, `"reuse_detected"`, `"password_changed"`, `"account_inactive"`)
* `created_at: datetime` (`DateTime(timezone=True)`, UTC)
* Composite index `ix_refresh_sessions_user_active` on `(user_id, revoked_at)` and `ix_refresh_sessions_family` on `(family_id, revoked_at)`.

Alembic migration:
* Autogenerate `add refresh_sessions table` and verify `upgrade` → `downgrade` → `upgrade` on SQLite and PostgreSQL.

### 2.3 Security & Cookie Helpers (`backend/app/core/security.py`)
* `generate_refresh_token() -> str`: `secrets.token_urlsafe(48)`.
* `hash_refresh_token(raw_token: str) -> str`: `hashlib.sha256(raw_token.encode("utf-8")).hexdigest()`.
* Cookie helpers (`set_refresh_cookie`, `clear_refresh_cookie`) on FastAPI `Response`:
  * `httponly=True`
  * `secure=effective_cookie_secure`
  * `samesite=effective_cookie_samesite`
  * `path="/api/v1/auth"`
  * `max_age` = remaining seconds until token `expires_at` (or `0` when clearing).
* **CSRF safeguard for cookie-authenticated endpoints** (`/auth/refresh`, `/auth/logout`):
  * Verify `Origin` (if present) is in `settings.CORS_ORIGINS` (or match `Referer` origin when `Origin` is absent in browser POSTs) and/or require `X-Requested-With` header for non-test browser requests, rejecting cross-site forged POSTs with `403`.

### 2.4 Atomic Token Rotation & Revocation (`backend/app/services/auth_service.py`)
1. **`register_user` & `authenticate_user`**:
   * Generate a 5-minute access token (`create_access_token(user.id)`).
   * Create a new `family_id = uuid4()`, `now = datetime.now(UTC)`, `absolute_expires_at = now + timedelta(days=30)`, `expires_at = now + timedelta(days=7)`.
   * Store `RefreshSession` with `token_hash = hash_refresh_token(raw_token)` and return `(user, access_token, raw_refresh_token, expires_at)`.
2. **`refresh_user_session(db, raw_refresh_token)`**:
   * Hash `raw_refresh_token` and look up `RefreshSession` joined/paired with `User`.
   * If missing → raise `401`.
   * Check `user.is_active`: if `False`, revoke all active `refresh_sessions` for `user.id` (`revoked_reason="account_inactive"`), commit, and raise `401`.
   * **Atomic consumption**: Execute conditional `UPDATE`:
     ```python
     stmt = (
         update(RefreshSession)
         .where(
             RefreshSession.id == session_row.id,
             RefreshSession.revoked_at.is_(None),
             RefreshSession.expires_at > now,
             RefreshSession.absolute_expires_at > now,
         )
         .values(revoked_at=now, revoked_reason="rotated")
     )
     ```
     * If `result.rowcount == 0`:
       * Re-read `session_row` (or check why it failed): if `session_row.revoked_at is not None` (and wasn't simply expired), **reuse detected** → revoke all active rows in `session_row.family_id` (`revoked_reason="reuse_detected"`), commit, and raise `401` (caller clears cookie).
       * If expired (`expires_at <= now` or `absolute_expires_at <= now`) → raise `401` (caller clears cookie).
     * If `result.rowcount == 1`:
       * Compute `new_expires_at = min(now + timedelta(days=7), absolute_expires_at)`.
       * Insert new `RefreshSession` keeping the **same `family_id` and `absolute_expires_at`**, commit, and return `(user, new_access_token, new_raw_refresh_token, new_expires_at)`.
3. **`logout_device_session(db, raw_refresh_token)`**:
   * If cookie present and matches a `RefreshSession`, revoke active rows in that `family_id` only (`revoked_reason="logout"`), keeping other device sessions intact.
4. **`change_user_password(db, user, payload)`**:
   * Update `user.password_hash` and revoke **all** active `RefreshSession` rows for `user.id` (`revoked_reason="password_changed"`) in the same DB transaction.
   * *(UX note: router clears the refresh cookie so all devices including the current one must sign in with the new password, or we can confirm if you'd rather re-issue a fresh session for the current device only.)*
5. **Account deactivation / deletion helper (`revoke_all_user_sessions(db, user_id, reason)`)**:
   * Reusable helper called on password change, inactive user check, and any future account-disable/delete flow (`ON DELETE CASCADE` also cleans up on user deletion).

### 2.5 Auth Router Updates (`backend/app/api/v1/routers/auth.py`)
* `POST /api/v1/auth/register`: sets refresh cookie on `Response`, returns `AuthResponse` (`access_token` 5-min TTL + `expires_in: 300`).
* `POST /api/v1/auth/login`: sets refresh cookie on `Response`, returns `AuthResponse`.
* `POST /api/v1/auth/refresh`: validates CSRF/origin, reads cookie `smartdesk_refresh_token`, rotates session atomically, sets new refresh cookie (or clears cookie on `401`), returns `AuthResponse`.
* `POST /api/v1/auth/logout`: validates CSRF/origin, revokes current device's `family_id`, clears refresh cookie, returns `204`.
* `POST /api/v1/auth/change-password`: revokes all active user sessions and clears refresh cookie (`204`).

---

## 3. Frontend Design (`frontend/`)

### 3.1 In-Memory Token Store (`frontend/src/services/tokenStorage.ts`)
* Replace `sessionStorage` with a pure in-memory module variable (`let accessToken: string | null = null`).
* Never persists JWTs to `localStorage` or `sessionStorage`; browser reopen restores auth cleanly via the `HttpOnly` refresh cookie.

### 3.2 API Client Single-Flight Refresh (`frontend/src/services/apiClient.ts`)
* Send `credentials: "include"` on requests (or specifically on `/auth/*` + `X-Requested-With: XMLHttpRequest` header) so cookies work both on same-origin Vite proxy and cross-origin Vercel ↔ Render.
* Maintain a module-level `refreshInFlight: Promise<string | null> | null = null` lock and a registered refresh callback (`setRefreshHandler`).
* On `401` for any non-auth endpoint (i.e., not `/auth/login`, `/auth/register`, `/auth/refresh`):
  1. Wait on the single shared `refreshInFlight` call (`POST /api/v1/auth/refresh`).
  2. If a new access token is returned, retry the original `fetch` **once** with the new `Authorization: Bearer <token>` header.
  3. If refresh fails (`401`), clear in-memory token and trigger `unauthorizedListener` (redirecting to `/login`).

### 3.3 Auth Service & Context (`authApi.ts`, `AuthContext.tsx`)
* `authApi.refresh()`: `POST /api/v1/auth/refresh` with `credentials: "include"`.
* `authApi.login` / `register` / `logout`: include `credentials: "include"`.
* `AuthContext`:
  * **Startup**: Always attempt silent `authApi.refresh()` on mount (`isLoading = true` until resolved). If valid cookie exists, store access token in memory, set `user`, and schedule proactive refresh; if `401` (no/expired cookie), clear token and set `user = null`.
  * **Proactive refresh timer**: Decode the JWT `exp` payload (base64url) to schedule `authApi.refresh()` **~60 seconds before expiration** (minimum 10s delay fallback for short test tokens). Reschedule automatically on every login, register, and refresh; clear timer on unmount or logout.
  * **Password change**: Expose/handle post-password-change sign-out cleanly if cookie is cleared on password change (or refresh state cleanly).
  * **Silent refresh**: A routine background refresh must not change the `user` object reference. Keep the previous `user` object when the refreshed `user.id` is the same. Consumers (`WorkspaceContext`, `AppShell`) must depend on the stable `user.id`, not the `user` object. A routine refresh must not trigger a workspace reload, must not set the loading state, and must not unmount the current page, open modals, or unsaved form data.

### 3.4 Network Failure Resilience (Branch `feature/auth-refresh-resilience`)

Temporary connectivity problems must never sign out an authenticated user. Only a confirmed authentication rejection clears the session.

#### Three-state refresh result (`frontend/src/services/apiClient.ts`)

`runSingleFlightRefresh()` and the registered refresh handler return `RefreshResult`:

* `SUCCESS`: a new access token (and user when available).
* `INVALID_SESSION`: a confirmed HTTP `401` or `403` from `/auth/refresh`.
* `TEMPORARY_FAILURE`: no HTTP response (network, DNS, timeout, offline) or any other non-`401`/`403` response (`5xx`, gateway errors, rate limits, malformed `200`).

`classifyRefreshError()` maps thrown refresh errors to the same three states. A missing HTTP response is never treated as an authentication rejection.

#### Frontend behavior (`frontend/src/app/AuthContext.tsx`, `frontend/src/app/App.tsx`)

* `performRefresh` handles the three states. Only `INVALID_SESSION` clears the user, the in-memory token, the proactive timer, and schedules no more retries. `TEMPORARY_FAILURE` keeps the existing user and access token.
* Temporary failures set `isReconnecting` and schedule a controlled retry with exponential backoff: 1s, 2s, 4s, 8s, 16s, then capped at 30s. There are no rapid repeated retries.
* Scheduled proactive refresh, startup restore refresh, and reactive `401` refresh all call `runSingleFlightRefresh()`, so they share one in-flight refresh promise.
* The browser `online` event triggers an immediate refresh for an active session. When a tab becomes visible again (`visibilitychange`), the app rechecks refresh: it retries a pending temporary failure, refreshes when the token is missing or due, and otherwise reschedules the proactive timer.
* Startup restore keeps the existing behavior: if an access token exists in memory it calls `authApi.getMe()`, otherwise it uses the shared refresh. If restoration fails temporarily, the app keeps the token and shows a recoverable `Connection problem. Reconnecting...` loading state in `ProtectedRoute` and `PublicOnlyRoute` instead of redirecting to `/login`.
* During a reactive `401`, if refresh fails temporarily, the failed request throws `ApiError` with status `0` and the connection message. The session is kept. Only a confirmed invalid session clears the session and redirects to `/login`.
* While a user is signed in, a temporary refresh failure does not unmount the app shell, reload the page, or change the current route. Open modals, form inputs, and drafts stay in place. A successful retry updates the access token only; when the user ID is unchanged, the user reference stays the same and workspaces do not reload. The user continues from the same page and data.
* Logout, login, registration, Google Sign-In, token rotation, refresh cookies, and RBAC behavior are unchanged.

#### Tests (`frontend/src/test/AuthRefreshResilience.test.tsx`)

* Network disconnected during proactive refresh.
* Network disconnected during startup restoration.
* Network disconnected during reactive `401` refresh.
* DNS failure during startup.
* HTTP `502` and `503` from refresh.
* Internet reconnect (`online` event) resumes refresh and succeeds.
* Expired refresh token still logs out.
* Revoked refresh token still logs out.
* Multiple simultaneous refresh attempts share one request.
* Background tab becomes visible again after connectivity returns.
* Current route and unsaved form data stay intact across a temporary refresh failure and a successful retry.
* Exponential backoff prevents rapid retries.

### 3.5 Cross-Site Deployment Note (Vercel ↔ Render)
* Because `*.vercel.app` and `*.onrender.com` are cross-site, Render production requires `APP_ENV=production` (so `Secure=True; SameSite=None` cookies are sent) and `CORS_ORIGINS` containing the exact Vercel origin(s).
* For browsers that strictly block third-party cookies (Safari / Brave Shields), we can optionally add a `/api/v1/*` proxy rewrite in `frontend/vercel.json` later if needed—documented as a deployment note.

---

## 4. Verification Plan

### Backend (`pytest`)
* `test_access_token_ttl_is_5_minutes`: verify `exp - iat == 5 * 60`.
* `test_login_sets_httponly_refresh_cookie_and_refresh_rotates_token`: verify cookie flags, new access token, new refresh token, and old token marked `"rotated"`.
* `test_separate_device_sessions_logout_isolated`: login twice (Device A & Device B); logout on Device A revokes A's family while Device B still refreshes successfully.
* `test_absolute_30_day_session_expiry_enforced`: verify `expires_at` never exceeds `absolute_expires_at` and refresh fails with `401` past 30 days.
* `test_atomic_rotation_and_reuse_detection_revokes_family`: replaying an already-rotated token fails with `401` and revokes the child token in that `family_id`.
* `test_revocation_on_password_change_and_inactive_user`: changing password revokes all active sessions; deactivating a user (`is_active=False`) rejects `/auth/refresh` and revokes sessions.
* `test_csrf_origin_validation`: cross-origin `POST /auth/refresh` from an untrusted `Origin` is rejected (`403`).

### Frontend (`vitest` & `npm run build`)
* Startup silent refresh restores authenticated session without `sessionStorage` / `localStorage`.
* Proactive timer refreshes access token before 5-minute expiry.
* Concurrent `401` responses trigger only **one** `authApi.refresh()` call and retry both requests.
* Logout clears in-memory token, cancels timer, and redirects to `/login`.
* Network, DNS, timeout, `502`, and `503` refresh failures keep the user and token, show the recoverable connection state, and retry with backoff.
* `online` and tab visibility changes recheck refresh; confirmed `401`/`403` still clears the session and redirects to `/login`.
* Full `npm test` (all Phase 1–5 + new auth tests) and `tsc -b && vite build` pass cleanly.
