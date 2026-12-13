# SmartDesk — Phase 3 Development Plan (Organize Work: Projects & Events)

This document defines the implementation plan, agreed policy rules, API contract, backend scope, frontend scope, and verification checklist for **Phase 3 (Organize Work)** of SmartDesk, building on [PHASE_1_SUMMARY.md](./PHASE_1_SUMMARY.md) and [PHASE_2_PLAN.md](./PHASE_2_PLAN.md).

---

## 1. Phase 3 Goal & Scope Boundaries

### Included in Phase 3
* **Backend**:
  * `Project` & `ProjectMember` models, `Event` & `EventParticipant` models, and `Task.project_id` / `Task.event_id` foreign keys.
  * Alembic migration adding `projects`, `project_members`, `events`, `event_participants`, and `tasks.project_id` / `tasks.event_id`.
  * Workspace-scoped `/api/v1/projects` and `/api/v1/events` CRUD + filtering/pagination endpoints.
  * Updated `/api/v1/tasks` (filter by and link to `project_id` / `event_id`) and `/api/v1/dashboard/summary` (active projects progress + upcoming events).
  * `pytest` unit & API integration tests.
* **Frontend**:
  * **Projects** (`/app/projects`) & **Project Details** (`/app/projects/:projectId`) + **Create / Edit Project** modal.
  * **Events** (`/app/events`) & **Event Details** (`/app/events/:eventId`) + **Create / Edit Event** modal.
  * **Task Linking**: Optional Project & Event selectors in `TaskFormModal`, Project/Event filters & badges on `TasksPage`, and linked Project/Event links on `TaskDetailsPage`.
  * **Live Dashboard Updates**: Replace the `"Projects & Events in Phase 3"` placeholder on `DashboardPage` with live **Active Projects** and **Upcoming Events** cards.
  * **AppShell Quick-Create Wiring**: Wire `+ Create → New Project` and `+ Create → New Event` to open/navigate directly to creation flows (`New Note` remains Phase 4).
  * **SPA Hosting Config**: Add `frontend/vercel.json` rewrite (`/* -> /index.html`) so hard-refreshing nested routes like `/app/projects/:projectId` works cleanly on Vercel.
  * Vitest + Testing Library component/integration tests.

### Deferred to Phase 4 / 5 (Following the "No Dead Controls" Rule)
* **Calendar view** (`/app/calendar`) and **Open Calendar** button on Event Details → **Phase 4**.
* **Notes** (`/app/notes`) and **Add Note** button on Event Details → **Phase 4**.
* **Team invitations, in-app notifications, global search results, and reports** → **Phase 4 / Phase 5**.
* **Recurring events** → Deferred outside MVP per UI Spec §10.

---

## 2. Agreed Business & Policy Rules

1. **Deletion & Data-Retention Rule (Projects & Events)**:
   * Deleting a **Project** or **Event** **retains all linked tasks** and unlinks them (`project_id = NULL` / `event_id = NULL` via `ondelete="SET NULL"`).
   * Both UI delete confirmation dialogs explicitly explain that linked tasks will be kept and unlinked.
   * Projects also support **Archive** (`status = "archived"`) as a non-destructive option.
2. **Task ↔ Project / Event Validation**:
   * A task may optionally reference `project_id` and/or `event_id`.
   * Both referenced records must exist and belong to the **same `workspace_id`** as the task (`400 Bad Request` otherwise).
3. **Date & Timezone Rules**:
   * **Project**: `start_date` and `due_date` are optional `date` (or UTC `datetime`) fields; when both are provided, `due_date >= start_date` (`422` otherwise).
   * **Event**: `starts_at` and `ends_at` are required `DateTime(timezone=True)` fields stored in UTC, with `ends_at > starts_at` (`422` otherwise).
   * **Timezone**: Events store an IANA timezone string (`timezone`, max 64 chars, e.g., `"Asia/Kolkata"`, `"America/New_York"`, `"UTC"`). Frontend defaults to `Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"` and displays timestamps in clear local/event context.
4. **Derived Progress & Readiness**:
   * **Project progress**: Computed from linked tasks (`total_tasks`, `completed_tasks`, `progress_percent = round(completed / total * 100)` or `0` when `total == 0`).
   * **Event readiness**: Computed from linked preparation tasks (`total_tasks`, `completed_tasks`, `readiness_percent = round(completed / total * 100)` or `0` when `total == 0`).
5. **Project Members & Event Participants**:
   * All `member_ids` / `participant_ids` must be valid members of the active workspace (`400` otherwise).

---

## 3. Agreed API Contract (`/api/v1`)

All endpoints require `Authorization: Bearer <access_token>` and enforce workspace membership (`403 Forbidden` on cross-workspace access).

### Enumerations
* **`ProjectStatus`**: `"planned"` (**Planned**), `"active"` (**Active**), `"completed"` (**Completed**), `"archived"` (**Archived**).
* **`EventTimeFilter`**: `"all"` | `"upcoming"` | `"past"`.

### Projects Endpoints

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/v1/projects` | List paginated projects (`workspace_id` required, `search`, `status`, `page`, `page_size`) |
| `POST` | `/api/v1/projects` | Create project (`201 Created`) |
| `GET` | `/api/v1/projects/{project_id}` | Get project details including `members` and linked `tasks` |
| `PATCH` | `/api/v1/projects/{project_id}` | Update project fields, status (including archive), or `member_ids` |
| `DELETE` | `/api/v1/projects/{project_id}` | Delete project (`204 No Content`), unlinking tasks |

* **`ProjectResponse`**
  ```json
  {
    "id": "uuid",
    "workspace_id": "uuid",
    "name": "string",
    "description": "string | null",
    "status": "planned | active | completed | archived",
    "start_date": "YYYY-MM-DD | null",
    "due_date": "YYYY-MM-DD | null",
    "member_count": 3,
    "members": [TaskUserSummary],
    "total_tasks": 8,
    "completed_tasks": 5,
    "progress_percent": 63,
    "created_by": TaskUserSummary,
    "created_at": "iso-datetime",
    "updated_at": "iso-datetime"
  }
  ```
* **`ProjectDetailResponse`** extends `ProjectResponse` with `"tasks": [TaskResponse]`.

### Events Endpoints

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/v1/events` | List paginated events (`workspace_id` required, `search`, `time_filter`, `from_date`, `to_date`, `page`, `page_size`) |
| `POST` | `/api/v1/events` | Create event (`201 Created`) |
| `GET` | `/api/v1/events/{event_id}` | Get event details including `participants` and preparation `tasks` |
| `PATCH` | `/api/v1/events/{event_id}` | Update event fields or `participant_ids` |
| `DELETE` | `/api/v1/events/{event_id}` | Delete event (`204 No Content`), unlinking preparation tasks |

* **`EventResponse`**
  ```json
  {
    "id": "uuid",
    "workspace_id": "uuid",
    "title": "string",
    "description": "string | null",
    "starts_at": "iso-datetime",
    "ends_at": "iso-datetime",
    "timezone": "string",
    "location_or_url": "string | null",
    "is_past": false,
    "participant_count": 2,
    "participants": [TaskUserSummary],
    "total_tasks": 4,
    "completed_tasks": 2,
    "readiness_percent": 50,
    "created_by": TaskUserSummary,
    "created_at": "iso-datetime",
    "updated_at": "iso-datetime"
  }
  ```
* **`EventDetailResponse`** extends `EventResponse` with `"tasks": [TaskResponse]`.

### Updates to Existing Phase 2 Endpoints
* **`TaskResponse`** adds:
  * `"project": { "id": "uuid", "name": "string" } | null`
  * `"event": { "id": "uuid", "title": "string" } | null`
* **`POST /api/v1/tasks` & `PATCH /api/v1/tasks/{task_id}`** add optional nullable `project_id` and `event_id`.
* **`GET /api/v1/tasks`** adds optional `project_id: UUID | None` and `event_id: UUID | None` filters.
* **`GET /api/v1/dashboard/summary`** adds:
  * `"active_projects": [ProjectResponse]` (up to 4 active/planned projects ordered by nearest `due_date`)
  * `"upcoming_events": [EventResponse]` (up to 4 upcoming events ordered by nearest `starts_at`, respecting `range_days` if passed)

---

## 4. Backend Implementation Plan (`backend/`)

1. **Models & Migration**
   * `backend/app/models/project.py`: `ProjectStatus`, `Project`, `ProjectMember` (unique `(project_id, user_id)`).
   * `backend/app/models/event.py`: `Event`, `EventParticipant` (unique `(event_id, user_id)`).
   * `backend/app/models/task.py`: Add nullable `project_id` (`ForeignKey("projects.id", ondelete="SET NULL")`, indexed) and `event_id` (`ForeignKey("events.id", ondelete="SET NULL")`, indexed) + relationships.
   * `backend/app/db/base.py`: Export new models.
   * Alembic migration via `alembic revision --autogenerate -m "add projects and events"` (SQLite batch-mode safe + PostgreSQL safe).

2. **Schemas & Services**
   * `backend/app/schemas/project.py`, `backend/app/schemas/event.py`, and updates to `task.py` & `dashboard.py`.
   * `backend/app/services/project_service.py`: CRUD, archive, membership validation, aggregated task counts without N+1 queries.
   * `backend/app/services/event_service.py`: CRUD, `upcoming`/`past`/date-range filtering, timezone + end-after-start validation, participant validation, preparation-task readiness aggregation.
   * Update `backend/app/services/task_service.py` and `backend/app/services/dashboard_service.py`.

3. **Routers & Tests**
   * `backend/app/api/v1/routers/projects.py` & `events.py`, registered in `backend/app/api/v1/router.py`.
   * `backend/app/tests/test_projects_and_events.py` covering CRUD, date/timezone validation, member/participant workspace checks, task linking & unlink-on-delete, derived progress/readiness, dashboard summaries, and cross-workspace `403`.

---

## 5. Frontend Implementation Plan (`frontend/`)

1. **Types & API Clients**
   * Update `frontend/src/types/api.ts` and `frontend/src/services/taskApi.ts`.
   * Add `frontend/src/services/projectApi.ts` and `frontend/src/services/eventApi.ts`.

2. **Projects Feature (`frontend/src/features/projects/`)**
   * `ProjectFormModal.tsx`: Create/Edit modal (`name`, `description`, `status`, `start_date`, `due_date`, multi-select workspace members, `due_date >= start_date` validation, unsaved-changes guard).
   * `ProjectsPage.tsx` (`/app/projects`): Search, status filter (`All`, `Planned`, `Active`, `Completed`, `Archived`), project cards/table with progress bar, member count, due date, Edit, Archive, and Delete (confirming tasks will be kept & unlinked).
   * `ProjectDetailsPage.tsx` (`/app/projects/:projectId`): Breadcrumb, progress bar, dates, members list, linked tasks grouped by status (`To Do`, `In Progress`, `Blocked`, `Completed`), inline status toggle recalculating progress, `Add Task` (preselected `project_id`), `Edit Project`, `Archive`, and `Delete Project`.

3. **Events Feature (`frontend/src/features/events/`)**
   * `EventFormModal.tsx`: Create/Edit modal (`title`, `description`, `starts_at`, `ends_at`, `timezone`, `location_or_url`, multi-select workspace participants, `ends_at > starts_at` validation, unsaved-changes guard).
   * `EventsPage.tsx` (`/app/events`): Search, time filter (`All`, `Upcoming`, `Past`), date range filter, event list/cards showing date/time + timezone, location/meeting link, readiness progress, Edit, and Delete (explaining linked tasks will be unlinked).
   * `EventDetailsPage.tsx` (`/app/events/:eventId`): Breadcrumb, schedule & timezone, location/meeting link, organizer/participants, readiness progress bar, preparation tasks checklist with quick complete toggle, `Add Preparation Task` (preselected `event_id`), `Edit Event`, and `Delete Event`.

4. **Tasks, Dashboard, Shell & Hosting Updates**
   * `TaskFormModal.tsx`: Optional `Project` and `Event` dropdowns (supporting `defaultProjectId` / `defaultEventId` when opened from Project/Event Details).
   * `TasksPage.tsx` & `TaskDetailsPage.tsx`: Project/Event filter dropdowns, linked project/event badges & links.
   * `DashboardPage.tsx`: Live **Active Projects** (progress bars) and **Upcoming Events** (readiness + date/time) cards + quick create actions.
   * `AppShell.tsx` & `App.tsx`: Wire `/app/projects`, `/app/projects/:projectId`, `/app/events`, `/app/events/:eventId`, and `+ Create → New Project` / `New Event`.
   * `frontend/vercel.json`: SPA fallback rewrite to `/index.html`.
   * `frontend/src/test/ProjectsAndEvents.test.tsx` + update existing tests for new `DashboardSummary` fields.

---

## 6. Verification Checklist Before PR
1. `alembic upgrade head` & `alembic downgrade -1` & `alembic upgrade head`.
2. Backend `pytest -v` (Phase 1 + Phase 2 + Phase 3 tests all passing).
3. Frontend `npm test` and `npm run build` (`tsc -b && vite build`).
4. Local smoke check against FastAPI + Vite dev servers for Journeys B & C (Event + preparation tasks, Project + linked tasks + progress).
5. Merge PR into `DEV` and confirm Render (`alembic upgrade head`) + Vercel deployment.
