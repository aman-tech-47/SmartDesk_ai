# SmartDesk — Phase 5 Development Plan (Finish & Polish: Reports, Global Search, Profile/Settings, Accessibility & Final Tests)

This document defines the implementation plan, API contract, backend scope, frontend scope, and verification checklist for **Phase 5 (Finish & Polish)** of SmartDesk, completing the MVP roadmap from [PHASE_1_SUMMARY.md](./PHASE_1_SUMMARY.md), [PHASE_2_PLAN.md](./PHASE_2_PLAN.md), [PHASE_3_PLAN.md](./PHASE_3_PLAN.md), and [PHASE_4_PLAN.md](./PHASE_4_PLAN.md).

---

## 1. Phase 5 Goal & Scope Boundaries

### Included in Phase 5
* **Reports (`/app/reports` + `/api/v1/reports/...`)**:
  * Simple MVP task completion summary (`total`, `todo`, `in_progress`, `blocked`, `completed`, `overdue`, completion rate), project progress cards, and upcoming events list.
  * Filters by date range (`All time`, `Last 7 days`, `Last 30 days`, or custom `from_date` / `to_date`) and workspace member (`All members` or specific `member_id`).
  * **Export CSV** (`GET /api/v1/reports/export`): downloads filtered workspace task report as a safe CSV file.
* **Global Search (Topbar Search in `AppShell.tsx` + `GET /api/v1/search`)**:
  * Searches workspace tasks, projects, events, and notes the user has access to.
  * Displays grouped quick results in a dropdown; selecting an item opens its detail page (`/app/tasks/:id`, `/app/projects/:id`, `/app/events/:id`, `/app/notes/:id`).
  * Accessible on mobile as well as desktop.
* **Profile & Settings Polish**:
  * **Change Password** (`POST /api/v1/auth/change-password` + modal/form on `/app/profile`): verifies current password, enforces 8+ char minimum and confirmation match, updates Argon2 hash.
  * **Owner-only Delete Workspace** (`DELETE /api/v1/workspaces/{workspace_id}` + typed-name confirmation modal on `/app/settings`): permanently deletes the workspace and its scoped records with explicit data-impact confirmation (only visible to workspace `owner`).
* **Accessibility, UX & Code Polish**:
  * `Escape` key closes open `Modal` dialogs (with dirty-state confirmation) and topbar dropdowns.
  * Remove unused `ComingNextPage` route placeholders (all MVP routes live!).
  * Replace deprecated `HTTP_422_UNPROCESSABLE_ENTITY` references in backend services with `HTTP_422_UNPROCESSABLE_CONTENT`.
* **Testing & Verification**:
  * Backend `pytest` coverage for Reports, CSV export, Global Search, Change Password, and Owner Delete Workspace.
  * Frontend Vitest + Testing Library coverage for Reports, Global Search, Change Password, Workspace Deletion, and modal `Escape` handling.

### Out of Scope (Post-MVP)
* Advanced analytics charts, billing, real-time WebSockets, email/push notifications, and external calendar sync remain outside the MVP boundary.

---

## 2. Agreed API Contract (`/api/v1`)

All workspace-scoped endpoints require `Authorization: Bearer <access_token>` and enforce workspace membership (`403 Forbidden` on cross-workspace access).

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/v1/reports/summary` | Workspace report summary (`workspace_id`, optional `member_id`, `from_date`, `to_date`) |
| `GET` | `/api/v1/reports/export` | Download filtered tasks report as `text/csv` |
| `GET` | `/api/v1/search` | Search tasks, projects, events, and notes (`workspace_id`, `q`, optional `limit`) |
| `POST` | `/api/v1/auth/change-password` | Update password for authenticated user (`current_password`, `new_password`) |
| `DELETE` | `/api/v1/workspaces/{workspace_id}` | Delete workspace (`204 No Content`, **owner only**) |

### Request & Response Shapes

* **`GET /api/v1/reports/summary`**
  * Query params: `workspace_id: UUID` (required), `member_id: UUID | None`, `from_date: date | None`, `to_date: date | None`.
  * Date filtering applies to task `due_date` (or `created_at` when filtering historical completion if needed—specifically: tasks with `due_date` in `[from_date, to_date]`, plus events overlapping `[from_date, to_date]`). When `member_id` is passed, task counts filter to `assignee_id == member_id` and projects/events filter to those involving that member (or workspace projects if none).
  * Response (`200 OK`):
    ```json
    {
      "workspace_id": "uuid",
      "task_summary": {
        "total": 10,
        "todo": 3,
        "in_progress": 2,
        "blocked": 1,
        "completed": 4,
        "overdue": 1,
        "completion_rate": 40
      },
      "projects": [ProjectResponse],
      "upcoming_events": [EventResponse]
    }
    ```

* **`GET /api/v1/reports/export`**
  * Same filter query params (`workspace_id`, `member_id`, `from_date`, `to_date`).
  * Returns `200 OK` with `Content-Type: text/csv; charset=utf-8` and `Content-Disposition: attachment; filename="smartdesk-report.csv"`.
  * Columns: `Title,Status,Priority,Due Date,Assignee,Project,Event,Overdue,Created At`.
  * Mitigates CSV formula injection by prefixing values starting with `=`, `+`, `-`, or `@` with a single quote (`'`).

* **`GET /api/v1/search`**
  * Query params: `workspace_id: UUID` (required), `q: str` (min 1 char trimmed), `limit: int = 5` (per category, max 20).
  * Response (`200 OK`):
    ```json
    {
      "query": "launch",
      "results": [
        {
          "entity_type": "task | project | event | note",
          "id": "uuid",
          "title": "string",
          "subtitle": "string | null"
        }
      ]
    }
    ```

* **`POST /api/v1/auth/change-password`** (`204 No Content`)
  * Body: `{ "current_password": "string", "new_password": "string (min 8 chars)" }`.
  * Verifies `current_password` with `verify_password` (`400` / `401` on mismatch), rejects reusing empty/too-short passwords (`422`), updates `user.password_hash`.

* **`DELETE /api/v1/workspaces/{workspace_id}`** (`204 No Content`)
  * Requires `membership.role == WorkspaceRole.OWNER` (`403` for admins/members).
  * Cleanly removes workspace and dependent workspace records (`tasks`, `projects`, `events`, `notes`, `invitations`, `notifications`, `members`) respecting FK constraints (`RESTRICT` on `created_by_id` only applies to users, not workspaces—cascade deletes cleanly from `workspace_id`).

---

## 3. Backend Implementation Plan (`backend/`)

1. **Schemas**:
   * `backend/app/schemas/report.py`: `ReportTaskSummary`, `ReportSummaryResponse`.
   * `backend/app/schemas/search.py`: `SearchResultItem`, `GlobalSearchResponse`.
   * Update `backend/app/schemas/auth.py`: `ChangePasswordRequest`.
2. **Services**:
   * `backend/app/services/report_service.py`: `get_report_summary`, `export_report_csv`.
   * `backend/app/services/search_service.py`: `search_workspace` (case-insensitive `ilike` queries across `Task`, `Project`, `Event`, `Note`).
   * Update `backend/app/services/auth_service.py`: `change_password`.
   * Update `backend/app/services/workspace_service.py` & `backend/app/core/deps.py`: `require_workspace_owner` + `delete_workspace` (verify `notifications`, `invitations`, `notes`, `tasks`, `events`, `projects`, `workspace_members` delete cleanly on both SQLite and PostgreSQL).
   * Replace `HTTP_422_UNPROCESSABLE_ENTITY` with `HTTP_422_UNPROCESSABLE_CONTENT` in `project_service.py` and `event_service.py`.
3. **Routers & Tests**:
   * `backend/app/api/v1/routers/reports.py`, `search.py`, plus routes in `auth.py` and `workspaces.py`, registered in `backend/app/api/v1/router.py`.
   * `backend/app/tests/test_phase5_finish_polish.py` covering reports, CSV export & formula escaping, global search & workspace isolation, change password, and owner-only delete workspace.

---

## 4. Frontend Implementation Plan (`frontend/`)

1. **Types & API Services**:
   * Update `frontend/src/types/api.ts`.
   * Add `frontend/src/services/reportApi.ts` and `frontend/src/services/searchApi.ts`.
   * Update `frontend/src/services/authApi.ts` (`changePassword`) and `frontend/src/services/workspaceApi.ts` (`remove`).
2. **Pages & Shell**:
   * `frontend/src/features/reports/ReportsPage.tsx` (`/app/reports`): date range & member filters, completion summary cards + rate bar, project progress list, upcoming events list, and **Export CSV** download button (attaching Bearer auth via `fetch` Blob download).
   * `frontend/src/components/layout/AppShell.tsx`: live global search dropdown querying `/api/v1/search` with keyboard/click navigation to detail routes, `Escape` key closes open dropdowns, and mobile search toggle/access.
   * `frontend/src/components/ui/Modal.tsx`: `Escape` key handler respecting `isDirty`.
   * `frontend/src/features/settings/ProfilePage.tsx`: add **Change Password** modal/section.
   * `frontend/src/features/settings/SettingsPage.tsx`: add owner-only **Danger Zone → Delete Workspace** with typed-name confirmation modal (`reloadWorkspaces()` + redirect to `/app/dashboard` or `/onboarding/workspace`).
   * `frontend/src/app/App.tsx`: wire `/app/reports` → `ReportsPage` and remove unused `ComingNextPage` import/usage.
3. **Tests**:
   * `frontend/src/test/Phase5FinishPolish.test.tsx` covering Reports rendering/filtering/CSV export, Global Search dropdown navigation, Change Password, Owner Delete Workspace, and Modal `Escape` behavior.

---

## 5. Verification Checklist Before PR
1. Backend `pytest -v` (all Phase 1–5 tests passing with zero warnings from our code).
2. Frontend `npm test` and `npm run build` (`tsc -b && vite build`).
3. Verify no placeholder `ComingNextPage` routes remain in `App.tsx`.
4. Local smoke test + PR into `DEV` (and optional `DEV` → `main` release PR).
