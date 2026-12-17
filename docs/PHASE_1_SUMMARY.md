# SmartDesk — Phase 1 Implementation Summary (Auth + Workspace + App Shell)

This document lists everything implemented for **Phase 1 (Foundation)** of SmartDesk, matching the current backend, database, frontend, and tests.

---

## 1. Repository & Environment Setup

* Updated `.gitignore` for Python virtual environments (`.venv/`), pytest cache, SQLite files (`*.db`, `*.sqlite3`), `backend/.env`, `node_modules/`, `frontend/dist/`, `frontend/.env.local`, and editor folders.
* Created Python virtual environment at `.venv/` and installed dependencies from `backend/requirements.txt`.
* Installed Node.js dependencies from `frontend/package.json` (React 18, React Router 7, Vite 6, Vitest, Testing Library, lucide-react).

---

## 2. Backend (`backend/`)

### Configuration, Security & Database

* `backend/.env.example` & `backend/.env`: `DATABASE_URL`, `SECRET_KEY`, `ACCESS_TOKEN_EXPIRE_MINUTES` (default **15**), `CORS_ORIGINS`, `APP_ENV`, `LOG_LEVEL`. Local default is SQLite (`sqlite:///./smartdesk_dev.db`); PostgreSQL (`postgresql+psycopg://...`) is documented in `.env.example`.
* `backend/app/core/config.py`: Pydantic `Settings` with:
  * CORS origin parsing from a comma-separated string.
  * `normalize_database_url`: rewrites `postgres://` and `postgresql://` to `postgresql+psycopg://`.
  * `is_production` helper (`APP_ENV == "production"`).
* `backend/app/core/security.py`:
  * Argon2 password hashing and verification via `pwdlib`.
  * JWT access token create/decode (`PyJWT`, HS256). Default TTL is 15 minutes.
* `backend/app/core/deps.py`:
  * `get_current_user`: Resolves the authenticated **active** user from `Authorization: Bearer <token>` only (optional `HTTPBearer`; missing/invalid/expired token → `401`).
  * `require_workspace_member`: Enforces workspace membership (`403` on cross-workspace access).
  * `require_workspace_admin`: Enforces `owner` or `admin` for workspace mutations.
* `backend/app/db/session.py` & `backend/app/db/base.py`: SQLAlchemy 2.x `Base`, engine, `SessionLocal`, and `get_db`.

### Models & Migrations

* `backend/app/models/user.py`: `User` (`id`, `full_name`, `email` unique/indexed, `password_hash`, `is_active`, `created_at`, `updated_at`).
* `backend/app/models/workspace.py`:
  * `WorkspaceRole` enum (`owner`, `admin`, `member`).
  * `Workspace` (`id`, `name`, `owner_id`, `created_at`, `updated_at`).
  * `WorkspaceMember` (`id`, `workspace_id`, `user_id`, `role`, `created_at`) with unique constraint `uq_workspace_member`.
* Alembic: `backend/alembic.ini`, `backend/alembic/env.py`, `backend/alembic/script.py.mako` (PostgreSQL and SQLite batch mode).
* `backend/alembic/versions/d924220a376a_initial_auth_and_workspaces.py`: Creates `users`, `workspaces`, and `workspace_members`. Applied via `alembic upgrade head`.

### Schemas, Services & API Routes (`/api/v1`)

* `backend/app/schemas/auth.py` & `backend/app/schemas/workspace.py`: Pydantic request/response models with whitespace trimming and lowercase email normalization. `AuthResponse` is `{ user, access_token, token_type: "bearer" }`.
* `backend/app/services/auth_service.py` & `backend/app/services/workspace_service.py`: Registration, login, profile updates, workspace create/list/update, member listing.
* `backend/app/api/v1/routers/`:
  * `GET /api/v1/health` and `GET /health`: Readiness probe `{ "status": "ok" }`.
  * `POST /api/v1/auth/register`: Creates account (`409` on duplicate email), returns `AuthResponse` with a 15-minute Bearer token (`201`).
  * `POST /api/v1/auth/login`: Verifies credentials (`401` on invalid), returns `AuthResponse`.
  * `POST /api/v1/auth/logout`: Stateless `204 No Content`. The client discards its stored token; the API does not set or clear cookies.
  * `GET /api/v1/users/me` & `PATCH /api/v1/users/me`: Read and update the signed-in user's profile (`full_name` only).
  * `GET /api/v1/workspaces` & `POST /api/v1/workspaces`: List the user's workspaces (role & member count) and create a workspace (creator is `owner`).
  * `GET /api/v1/workspaces/{workspace_id}` & `PATCH /api/v1/workspaces/{workspace_id}`: Workspace details (members) and rename (owners/admins only).
  * `GET /api/v1/workspaces/{workspace_id}/members`: List members and roles.
* `backend/app/main.py`: FastAPI app with CORS (`allow_credentials=True`, origins from settings), lifespan logging, Swagger at `/docs` and ReDoc at `/redoc` (both disabled in production).

### Backend Tests

* `backend/pyproject.toml`, `backend/app/tests/conftest.py`, `backend/app/tests/test_auth_and_workspaces.py`:
  * Isolated in-memory SQLite per test.
  * Postgres URL normalization.
  * Health check, duplicate-email `409`, email lowercasing, 15-minute token TTL.
  * Login/logout, unauthenticated `401`, expired-token `401`, profile `PATCH`.
  * Workspace create/list/rename, member listing, cross-workspace `403`.
  * Authenticated calls use `Authorization: Bearer <access_token>` from the JSON body.

---

## 3. Frontend (`frontend/`)

### Setup, Types & API Client

* `frontend/package.json`, `frontend/vite.config.ts` (`/api` proxy to `http://127.0.0.1:8000`), `frontend/vitest.config.ts` (jsdom + `src/test/setup.ts`), `frontend/tsconfig*.json`, `frontend/.env.example`.
* `frontend/src/types/api.ts`: `User`, `AuthResponse` (`access_token` + `token_type`), `Workspace`, `WorkspaceMember`, `WorkspaceRole`.
* `frontend/src/services/tokenStorage.ts`: Stores the JWT under `smartdesk_access_token` in **`sessionStorage`** (cleared when the browser tab session ends). Not `localStorage`, not an HTTP-only cookie.
* `frontend/src/services/apiClient.ts`: Typed `fetch` wrapper that:
  * Prefixes `VITE_API_BASE_URL` or `/api/v1`.
  * Sends `Authorization: Bearer <token>` when a token exists.
  * Normalizes FastAPI `detail` errors into `ApiError`.
  * On `401` for non-auth paths, clears the token and notifies `AuthContext`.
* `frontend/src/services/authApi.ts` & `workspaceApi.ts`: Register, login, logout, get/update me, workspace list/create/get/update/members.

### Favicon

* `frontend/public/favicon.svg`, `favicon-32x32.png`, `favicon.ico`, `apple-touch-icon.png`: browser tab icons based on the existing brand badge (blue `#2563eb` rounded square with a white **S**). `frontend/index.html` links them with a `?v=2` cache-busting query string. Vite copies `public/` into the production `dist/` build.

### State Providers & Routing

* `frontend/src/app/AuthContext.tsx`:
  * `isLoading` starts `true` only if a token is already in `sessionStorage`.
  * Calls `GET /users/me` on startup **only when a token exists** (landing page does not hit the API).
  * `login` / `register` persist `access_token` then set `user`.
  * `logout` calls `POST /auth/logout` if a token exists, then always clears storage and user.
* `frontend/src/app/WorkspaceContext.tsx`: Loads `/workspaces` when authenticated. Persists **only the selected workspace ID** in `localStorage` (`smartdesk_active_workspace_id`). Exposes `selectWorkspace`, `createWorkspace`, `updateActiveWorkspace`, `reloadWorkspaces`.
* `frontend/src/app/App.tsx`:
  * `ProtectedRoute`: redirects unauthenticated users to `/login` and stores `from` (path + search) for post-login return.
  * `PublicOnlyRoute`: redirects authenticated users to `/app/dashboard`.
  * Public: `/`, `/register`, `/login`.
  * Onboarding: `/onboarding/workspace`.
  * App shell: `/app/*` including dashboard, team, profile, settings, Coming Next placeholders, and `*` Not Found.

Authenticated routes:

| Path | Page |
|---|---|
| `/app` | Redirect to `/app/dashboard` |
| `/app/dashboard` | `DashboardPage` |
| `/app/tasks` | Coming Next — Phase 2 |
| `/app/projects` | Coming Next — Phase 3 |
| `/app/events` | Coming Next — Phase 3 |
| `/app/calendar` | Coming Next — Phase 4 |
| `/app/notes` | Coming Next — Phase 4 |
| `/app/team` | `TeamPage` |
| `/app/notifications` | Coming Next — Phase 4 |
| `/app/reports` | Coming Next — Phase 5 |
| `/app/profile` | `ProfilePage` |
| `/app/settings` | `SettingsPage` |

### Public Pages, Onboarding & Authenticated App Shell

* `LandingPage.tsx`: Public header, hero, `#features` (Tasks, Projects, Events, Workspace Isolation), footer. Signed-in visitors see **Open Dashboard** instead of Log In / Get Started.
* `RegisterPage.tsx`: Client-side validation (required name, email format, 8+ character password, matching confirmation), backend error display, redirect to `/onboarding/workspace`.
* `LoginPage.tsx`: Sign-in, redirect to saved `from` or `/app/dashboard`. **Forgot Password?** toggles an inline “coming soon” notice (not a dead link).
* `WorkspaceOnboardingPage.tsx`: First workspace create. Default name `{FirstName}'s Workspace`. Sign Out always available; **Continue to Dashboard** if the user already has a workspace. App Shell also redirects here when the signed-in user has **zero** workspaces.
* `AppShell.tsx`:
  * **Collapsible left sidebar** (icon-only when collapsed) and **mobile drawer** (backdrop + hamburger below 860px). The collapse/expand toggle uses the `sidebar-toggle` style: a fixed 32×32 button anchored to the right side of the sidebar header in both states. When collapsed, the brand mark is hidden so the toggle stays fully visible inside the 72px sidebar.
  * Nav: Dashboard, My Tasks, Projects, Events, Calendar, Notes, Team, Reports, Settings.
  * **Workspace selector**: switch workspace or open **Create Workspace** modal (dirty-state confirm on close/cancel).
  * **Global search**: submit shows a dismissible “search comes later” banner; search input is hidden on small screens.
  * **+ Create** menu: New Task / Project / Event / Note navigate to Coming Next routes and show a dismissible info banner.
  * **Notification bell**: empty-state popover + “View all” → `/app/notifications`.
  * **User menu**: name/email, My Profile, Workspace Settings (owners/admins only), Sign Out.
  * Click-outside closes all top-bar menus.
* Authenticated pages:
  * `DashboardPage.tsx`: Welcome header with active workspace and role, placeholder stat cards (0 until Phase 2), Phase 2/3 preview cards, links to Team / Settings / Profile.
  * `TeamPage.tsx`: Member table (name, email, role badge, joined date) from `GET /workspaces/{id}/members`. Copy notes invitations in Phase 4.
  * `ProfilePage.tsx`: Editable full name (`PATCH /users/me`), read-only email, Sign Out.
  * `SettingsPage.tsx`: Rename active workspace (`PATCH /workspaces/{id}`) for owners/admins; read-only notice for members; link to Team.
  * `ComingNextPage.tsx` & `NotFoundPage.tsx`: Module placeholders and 404 (Dashboard if signed in, Home if not).
* Shared UI (`frontend/src/components/ui/`) and `frontend/src/styles/global.css`: `LoadingState`, `EmptyState`, `ErrorAlert` (optional retry), `Modal` (unsaved-changes confirm), app-shell / public-page / table / dropdown styles.

### Frontend Tests

* `frontend/src/test/AppShellAuth.test.tsx` (Vitest + Testing Library, APIs mocked):
  * Landing renders without calling `getMe`.
  * Unauthenticated `/app/dashboard` redirects to login.
  * Registration client-side validation blocks submit.
  * Login stores the Bearer token in `tokenStorage` (`sessionStorage`), renders App Shell nav (My Tasks, Projects, Events, Calendar), and workspace switch writes `smartdesk_active_workspace_id` to `localStorage`.

---

## 4. How to Run Locally (free)

Use **Neon** (free Postgres) for the database and run the API + UI on your machine. No paid hosting is required.

1. Create a free Neon project and copy the **pooled** connection string (`…-pooler.…neon.tech…`, `sslmode=require`).
2. Put it in `backend/.env` as `DATABASE_URL`. Do not commit `.env`. The app rewrites `postgresql://` to `postgresql+psycopg://`.
3. From `backend/`, run `alembic upgrade head` so `users`, `workspaces`, and `workspace_members` exist on Neon.

### Terminal 1 — Backend API

```powershell
cd backend
..\.venv\Scripts\uvicorn.exe app.main:app --reload
```

* API: `http://127.0.0.1:8000`
* Swagger: `http://127.0.0.1:8000/docs`
* ReDoc: `http://127.0.0.1:8000/redoc`

### Terminal 2 — Frontend Dev Server

```powershell
cd frontend
npm run dev
```

* App: `http://localhost:5173`

---

## 5. Next Steps (Phase 2)

See the full Phase 2 implementation plan in [PHASE_2_PLAN.md](./PHASE_2_PLAN.md).

* Add `Task` SQLAlchemy model, Alembic migration, and `/api/v1/tasks` CRUD + filter endpoints (workspace and assignee membership).
* Build the My Tasks list, Create / Edit Task modal, Task Details page, and live Dashboard task counts (today the dashboard stats are hardcoded `0`).
