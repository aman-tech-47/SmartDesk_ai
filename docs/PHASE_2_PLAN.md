# SmartDesk — Phase 2 Development Plan (Core Work: Tasks + Live Dashboard)

This document defines the implementation plan, API contract, backend scope, frontend scope, and verification checklist for **Phase 2 (Core Work)** of SmartDesk, building on [PHASE_1_SUMMARY.md](./PHASE_1_SUMMARY.md).

---

## 1. Phase 2 Goal & Scope Boundaries

### Included in Phase 2
* **Backend**: `Task` SQLAlchemy model, Alembic migration, workspace-scoped `/api/v1/tasks` CRUD + filter/pagination endpoints, `/api/v1/dashboard/summary` endpoint, and `pytest` unit/API integration tests.
* **Frontend**:
  * **My Tasks** page (`/app/tasks`) with list view, search, filters, pagination, quick complete toggle, edit, and delete.
  * **Create / Edit Task** modal with unsaved-changes confirmation, wired from My Tasks, Dashboard, and topbar `+ Create → New Task`.
  * **Task Details** page (`/app/tasks/:taskId`) with inline status change, Mark Complete, assignee change, edit, and delete.
  * **Live Dashboard** (`/app/dashboard`) with real task summary counts, clickable status cards, upcoming deadlines, and quick Create Task action.
  * Vitest + Testing Library component/integration tests.

### Deferred to Later Phases (Following the "No Dead Controls" Rule)
* **Project & Event associations on tasks (`project_id`, `event_id`)**: Deferred to **Phase 3** (Projects & Events). Phase 2 omits Project/Event dropdowns from the Task form and filters so there are no empty/non-functional controls.
* **Board (Kanban) view**: Deferred as a post-list enhancement; Phase 2 delivers list view first.
* **Task comments & ActivityLog**: Marked optional MVP+ in the specs; deferred beyond Phase 2.
* **Global search results & in-app notifications**: Deferred to Phase 4 (topbar search continues to show a helpful informational banner until Phase 3/4 records exist, or searches tasks if enabled later).

---

## 2. Agreed API Contract (`/api/v1`)

All endpoints require `Authorization: Bearer <access_token>` and enforce workspace membership (`403 Forbidden` if the authenticated user is not a member of the target workspace).

### Enumerations
* **`TaskStatus`** (stored lowercase in API/DB; displayed in UI as shown):
  * `"todo"` → **To Do**
  * `"in_progress"` → **In Progress**
  * `"blocked"` → **Blocked**
  * `"completed"` → **Completed**
* **`TaskPriority`** (stored lowercase in API/DB; displayed in UI as shown):
  * `"low"` → **Low**
  * `"medium"` → **Medium**
  * `"high"` → **High**

### Endpoints

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/v1/tasks` | List workspace tasks with filtering, sorting, and pagination |
| `POST` | `/api/v1/tasks` | Create a new task in a workspace |
| `GET` | `/api/v1/tasks/{task_id}` | Get full details for a single task |
| `PATCH` | `/api/v1/tasks/{task_id}` | Update task fields (title, description, status, priority, due_date, assignee_id) |
| `DELETE` | `/api/v1/tasks/{task_id}` | Delete a task (`204 No Content`) |
| `GET` | `/api/v1/dashboard/summary` | Get live task counts and upcoming deadlines for a workspace |

### Request & Response Shapes

* **`GET /api/v1/tasks`**
  * Query params:
    * `workspace_id: UUID` (**required**)
    * `search: str | None` (case-insensitive match on `title` or `description`)
    * `status: TaskStatus | None`
    * `priority: TaskPriority | None`
    * `assignee_id: UUID | None`
    * `assigned_to_me: bool = False` (convenience filter matching `assignee_id == current_user.id`)
    * `due_filter: "overdue" | "today" | "upcoming" | "no_due_date" | None`
    * `page: int = 1` (min 1)
    * `page_size: int = 20` (min 1, max 100)
  * Response (`200 OK`):
    ```json
    {
      "items": [TaskResponse],
      "total": 42,
      "page": 1,
      "page_size": 20,
      "total_pages": 3
    }
    ```

* **`TaskResponse`**
  ```json
  {
    "id": "uuid",
    "workspace_id": "uuid",
    "title": "string",
    "description": "string | null",
    "status": "todo | in_progress | blocked | completed",
    "priority": "low | medium | high",
    "due_date": "iso-datetime | null",
    "assignee": {
      "user_id": "uuid",
      "full_name": "string",
      "email": "string"
    },
    "created_by": {
      "user_id": "uuid",
      "full_name": "string",
      "email": "string"
    },
    "is_overdue": false,
    "created_at": "iso-datetime",
    "updated_at": "iso-datetime"
  }
  ```
  *(Note: `assignee` is `null` when unassigned.)*

* **`POST /api/v1/tasks`** (`201 Created`)
  * Body: `workspace_id` (required), `title` (required, 1–200 chars trimmed), `description` (optional), `status` (default `"todo"`), `priority` (default `"medium"`), `due_date` (optional ISO datetime), `assignee_id` (optional UUID).
  * Validation:
    * Creator must be a member of `workspace_id` (`403` otherwise).
    * If `assignee_id` is provided, that user must also be a member of `workspace_id` (`400`/`422` otherwise).

* **`PATCH /api/v1/tasks/{task_id}`** (`200 OK`)
  * Partial update of `title`, `description`, `status`, `priority`, `due_date`, `assignee_id` (passing `null` for `assignee_id` or `due_date` clears it).
  * Enforces workspace membership for the task's `workspace_id` and validates any new `assignee_id` belongs to the same workspace.

* **`DELETE /api/v1/tasks/{task_id}`** (`204 No Content`)
  * Enforces workspace membership on the task's `workspace_id`.

* **`GET /api/v1/dashboard/summary`** (`200 OK`)
  * Query params: `workspace_id: UUID` (**required**), `range_days: int | None` (optional period filter for upcoming deadlines/counts).
  * Response:
    ```json
    {
      "workspace_id": "uuid",
      "counts": {
        "total": 12,
        "todo": 5,
        "in_progress": 3,
        "blocked": 1,
        "completed": 3,
        "overdue": 2
      },
      "upcoming_deadlines": [TaskResponse]
    }
    ```
  * Overdue definition: `due_date IS NOT NULL`, `due_date < current UTC time`, and `status != "completed"`.

---

## 3. Backend Implementation Plan (`backend/`)

1. **Model (`backend/app/models/task.py`) & Exports (`backend/app/models/__init__.py`)**
   * `TaskStatus` and `TaskPriority` `StrEnum` definitions (with `native_enum=False` matching `WorkspaceRole` for SQLite + PostgreSQL compatibility).
   * `Task` table:
     * `id: UUID` (PK, `uuid4`)
     * `workspace_id: UUID` (FK `workspaces.id`, `ondelete="CASCADE"`, indexed)
     * `title: str` (`String(200)`, non-null)
     * `description: str | None` (`Text`, nullable)
     * `status: TaskStatus` (default `TaskStatus.TODO`, indexed)
     * `priority: TaskPriority` (default `TaskPriority.MEDIUM`, indexed)
     * `due_date: datetime | None` (`DateTime(timezone=True)`, nullable, indexed)
     * `assignee_id: UUID | None` (FK `users.id`, `ondelete="SET NULL"`, nullable, indexed)
     * `created_by_id: UUID` (FK `users.id`, `ondelete="RESTRICT"`, non-null)
     * `created_at`, `updated_at` (`DateTime(timezone=True)`, UTC)
   * Composite index on `(workspace_id, status)` and `(workspace_id, due_date)` for fast workspace list/summary queries.

2. **Alembic Migration**
   * Generate migration under `backend/alembic/versions/` creating `tasks` and its indexes, and verify `alembic upgrade head` works on SQLite and PostgreSQL.

3. **Schemas (`backend/app/schemas/task.py`, `backend/app/schemas/dashboard.py`)**
   * `TaskCreateRequest`, `TaskUpdateRequest`, `TaskUserSummary`, `TaskResponse`, `TaskListResponse`.
   * `DashboardTaskCounts`, `DashboardSummaryResponse`.
   * Validate non-empty stripped `title`; handle explicit `null` clearing on `PATCH` via `model_fields_set`.

4. **Services (`backend/app/services/task_service.py`, `backend/app/services/dashboard_service.py`)**
   * Reusable membership/assignee verification helper (`require_workspace_member` logic + verifying `assignee_id` exists in `WorkspaceMember` for that `workspace_id`).
   * Avoid N+1 queries by eager-loading `assignee` and `created_by` (`joinedload` / `selectinload`).
   * Compute `is_overdue` consistently in one helper.
   * Aggregate dashboard counts efficiently in SQL and return up to 5 nearest non-completed upcoming deadlines.

5. **Routers (`backend/app/api/v1/routers/tasks.py`, `backend/app/api/v1/routers/dashboard.py`)**
   * Register both routers in `backend/app/api/v1/router.py`.

6. **Backend Tests (`backend/app/tests/test_tasks_and_dashboard.py`)**
   * Create task (minimal title-only and full fields), list tasks scoped to workspace.
   * Filter by `search`, `status`, `priority`, `assignee_id`, `assigned_to_me`, `due_filter` (`overdue`, `upcoming`, etc.), and pagination.
   * Update task (including status → `completed`, clearing `assignee_id` / `due_date`), delete task (`204`, subsequent `GET` → `404`).
   * Authorization & validation: unauthenticated `401`, cross-workspace read/create/update/delete `403`, assigning a non-member user rejected (`400`/`422`), invalid empty title `422`.
   * Dashboard summary counts (`todo`, `in_progress`, `blocked`, `completed`, `overdue`) and `upcoming_deadlines` exclude completed tasks and respect workspace isolation.

---

## 4. Frontend Implementation Plan (`frontend/`)

1. **Types & API Services**
   * `frontend/src/types/api.ts`: Add `TaskStatus`, `TaskPriority`, `TaskUserSummary`, `Task`, `TaskListResponse`, `TaskCreatePayload`, `TaskUpdatePayload`, `TaskQueryParams`, `DashboardSummary`.
   * `frontend/src/services/taskApi.ts`: `listTasks`, `getTask`, `createTask`, `updateTask`, `deleteTask`.
   * `frontend/src/services/dashboardApi.ts`: `getDashboardSummary`.

2. **Shared Task UI Components (`frontend/src/features/tasks/`)**
   * `TaskStatusBadge.tsx` & `TaskPriorityBadge.tsx`: Consistent status/priority labels (`To Do`, `In Progress`, `Blocked`, `Completed`; `Low`, `Medium`, `High`) with accessible text + styling (not color-only).
   * `TaskFormModal.tsx`: Reusable Create / Edit Task modal using existing `Modal` component (`isDirty` unsaved-changes guard), workspace member dropdown loaded from `workspaceApi.listMembers`, client validation for required `title`, loading/disabled submit state, and API error display.

3. **My Tasks Page (`frontend/src/features/tasks/TasksPage.tsx`)**
   * Route: `/app/tasks` (replaces `ComingNextPage` in `frontend/src/app/App.tsx`).
   * Controls:
     * **New Task** primary button opening `TaskFormModal`.
     * **Search** input + **Status**, **Priority**, **Assignee** (including "Assigned to me"), **Due Date** (`All`, `Overdue`, `Today`, `Upcoming`, `No due date`) filters, and **Clear Filters** button.
     * Supports reading initial URL query params (e.g., `?status=in_progress` or `?due_filter=overdue`) so clicking Dashboard cards lands on a pre-filtered list.
     * Task list table/rows showing title (links to `/app/tasks/:taskId`), status, priority, due date (with overdue indicator), assignee, quick **Mark Complete** checkbox (toggles `completed` ↔ `todo`), **Edit** action, and **Delete** action (with confirmation).
     * Pagination controls (`Previous` / `Next` preserving active filters).
     * Explicit loading (`LoadingState`), empty (`EmptyState` with Create Task CTA or Clear Filters CTA), error (`ErrorAlert` with retry), and success feedback states.
   * Re-fetches list cleanly when `activeWorkspace` changes.

4. **Task Details Page (`frontend/src/features/tasks/TaskDetailsPage.tsx`)**
   * Route: `/app/tasks/:taskId` in `frontend/src/app/App.tsx`.
   * Breadcrumb back to `My Tasks`.
   * Displays title, description, status, priority, due date, assignee, creator, and created/updated timestamps.
   * Actions:
     * **Change Status** selector (`To Do`, `In Progress`, `Blocked`, `Completed`) with immediate save + feedback.
     * **Mark Complete** quick button (when not already completed).
     * **Change Assignee** selector (workspace members + Unassigned) with immediate save.
     * **Edit Task** button opening `TaskFormModal` prefilled.
     * **Delete Task** button with confirmation, navigating back to `/app/tasks`.
   * Clean **Not Found / Access Denied** state if a task was deleted or belongs to another workspace.

5. **Live Dashboard (`frontend/src/features/dashboard/DashboardPage.tsx`)**
   * Fetch `/api/v1/dashboard/summary` for `activeWorkspace.id` (handling loading, error + retry, and workspace switch).
   * Header actions: **Create Task** primary button (opens `TaskFormModal` and refreshes summary on save), plus links to Team / Settings.
   * Live summary cards: **To Do**, **In Progress**, **Completed**, **Overdue** (clickable links to `/app/tasks?status=...` / `/app/tasks?due_filter=overdue`), plus **Workspace Members**.
   * **Upcoming Deadlines** panel showing upcoming non-completed tasks with due dates and links to Task Details, plus an empty-state `Create Task` action when none exist.
   * Replace the "Tasks arrive in Phase 2" placeholder card with live task summary/deadlines while keeping the Phase 3 Projects & Events preview card intact.

6. **AppShell Quick-Create Wiring (`frontend/src/components/layout/AppShell.tsx`)**
   * Update `+ Create → New Task` so it navigates to `/app/tasks?new=1` (or opens the Create Task modal directly) instead of showing the "next phase" notice banner. Keep `New Project`, `New Event`, and `New Note` pointing to their Coming Next routes.

7. **Frontend Tests (`frontend/src/test/`)**
   * Expand test coverage (e.g., `TasksAndDashboard.test.tsx`) covering:
     * My Tasks renders tasks, applies filters, creates a task via modal, marks complete, and deletes with confirmation.
     * Task Details renders, updates status/assignee, and handles 404/error state.
     * Dashboard displays live counts from `/dashboard/summary` and opens Create Task modal.

---

## 5. Execution & Verification Workflow

1. **Environment & Baseline Check**: Verify local Python `.venv` and `frontend/node_modules`, run existing Phase 1 tests (`pytest` and `vitest`).
2. **Branching**: Create `feature/phase2-tasks` from updated `dev`.
3. **Implementation**: Build Backend (model → migration → schemas → services → routers → pytest) followed by Frontend (types → API services → components/pages → App/AppShell wiring → Vitest + build).
4. **Verification Before PR**:
   * Backend: `pytest -v` (all Phase 1 + Phase 2 tests passing) and `alembic upgrade head`.
   * Frontend: `npm test` and `npm run build` (`tsc -b && vite build`) with zero TypeScript/build errors.
   * End-to-end manual/browser smoke check against local FastAPI + Vite dev servers for Journey A (create task from Dashboard, filter/edit/complete in My Tasks, inspect Task Details, verify Dashboard counts update).
   * Update `docs/` summary if needed before opening PR into `DEV`.
