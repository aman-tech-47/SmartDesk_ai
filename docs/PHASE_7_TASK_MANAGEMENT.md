# Zuno — Phase 7: Advanced Task Management

**Branch:** `feature/phase-7-advanced-task-management` (created from latest `origin/DEV`)
**Date:** 2026-12-20

This document describes the Phase 7 implementation. It extends the existing Task Management system and reuses the existing RBAC, audit, notification, email outbox and reminder infrastructure. File attachments and full parent-child subtasks are out of scope.

---

## 1. Implemented Features

- Critical task priority.
- Priority filtering and sorting.
- Advanced filters: status, priority, assignee, unassigned, creator, due date, project, event, label, created by me, assigned to me.
- Sorting by due date, priority, title, recently created and recently updated.
- Debounced task search (250 ms) with safe SQL wildcard escaping.
- Workspace-scoped task labels with create, edit, delete, attach, detach and filter.
- Structured task checklists with completion progress.
- Task dependencies (blocked by / blocks) with cycle prevention, workspace validation and completion checks.
- Task comments with chronological display, author-only edit and delete.
- Per-task History section inside Task Details, backed by the existing audit log.
- Critical security and workflow fixes (see Section 3).
- In-app notifications for the new task activities.
- Reversible database migration for all new tables and indexes.

The four-status workflow is unchanged: `todo`, `in_progress`, `blocked`, `completed`. Workspace RBAC policies are unchanged.

---

## 2. Existing Functionality Reused

- **Task model and service:** `backend/app/models/task.py`, `backend/app/services/task_service.py`.
- **RBAC:** `backend/app/core/permissions.py`, `backend/app/services/authorization.py`, `frontend/src/app/permissions.ts`. No new roles or capabilities were added.
- **Audit system:** `audit_logs`, `record_audit`, `/api/v1/audit`. No second history table or system was created.
- **Notifications:** `notifications` table, `notify_users`, dedupe keys, read/unread state and polling.
- **Email:** existing `EmailService` outbox, worker, retries, idempotency keys and `user_email_preferences`. No new provider and no new email templates.
- **Reminders:** existing scheduler and `reminder_dispatches`.
- **Dashboard, projects, events, reports and calendar:** existing task serialization and progress helpers continue to work.
- **Frontend:** existing task pages, modal, badges, design tokens and UI components were extended. The Tasks page and Task Details page were not rebuilt.

---

## 3. Critical Security and Workflow Fixes

### 3.1 Removed workspace members

- Existing task assignments are preserved when a member is removed. This follows the instruction not to auto-unassign without an approved policy.
- Task emails and reminders already use `authorized_email_recipient_ids(..., task_notification=True)`. This helper checks that each recipient is an active user, is a current workspace member, and is not a Viewer. It is used by assignment, reassignment, completion, due-soon and overdue task emails.
- In-app task notifications already skip non-members, inactive users and Viewers.
- Task responses now include `assignee_is_workspace_member`. When an assignee was removed from the workspace, Task Details and task lists show the person as removed, and Task Details shows a warning. The stored assignment and audit history are preserved.
- Reassigning a task to a removed member is rejected by the existing assignee validation.
- Regression tests cover removed-member completion email, reminder email, in-app notification and task detail display.

#### Removed-member assignment policy options

The current implementation keeps existing assignments until a policy is approved. The available options are:

| Option | What happens | Consequence |
|---|---|---|
| Keep stale assignment (current behaviour) | `assignee_id` stays; UI marks the assignee as removed; emails and notifications stop | No history loss; task shows removed person until a permitted role reassigns it; reminder emails fall back to the task creator when eligible |
| Auto-unassign on member removal | Clear `assignee_id` for that member’s tasks in the workspace | Cleaner data; changes historical assignment state; needs audit rows and explicit approval |
| Transfer assignment to creator or owner | Move affected tasks to a chosen user | Avoids unassigned work; needs a product rule and notifications |
| Soft-delete membership history | Keep membership rows with a removed timestamp | Preserves richer history; requires schema and query changes |

Option 2 is **not implemented** because the task instructions require explicit approval before auto-unassigning. Documented here for review.

### 3.2 Completed task creation

- `POST /api/v1/tasks` rejects `status=completed` with HTTP 422.
- Completion must use an authorized status transition (`in_progress -> completed`).
- Completing a task through `PATCH` records `task.completed`, creates the existing in-app notification and sends the existing completion email.
- The create form only offers `To Do` and `In Progress` for new tasks.
- Regression tests verify the rejection, no audit row on failure, and the normal completion path.
- Existing tests that created completed tasks directly were updated to complete through the workflow.

### 3.3 Due Today filter

- `due_filter=today` now excludes completed tasks, matching `overdue` and `upcoming`.
- `today` computes day boundaries from the optional `timezone_offset_minutes` query parameter, validated between -840 and 840. The frontend sends the browser offset. Due dates remain stored in UTC.
- Regression tests cover completed-task exclusion and a shifted timezone boundary.

### 3.4 Removed member information

- Covered in Section 3.1. Historical audit entries keep the original actor and summary. Task responses never treat a removed member as a valid current assignee.

---

## 4. Priority Management

- Added `critical` to backend `TaskPriority` and frontend `TaskPriority`.
- No migration was needed: `tasks.priority` is stored as a non-native `varchar(20)` enum without a database check constraint.
- Priorities display in task lists, task details, dashboard cards, project/event task lists and calendar items through the shared badge component.
- Authorized detail editors can change priority in Task Details and the task modal. Viewer and non-creator Member restrictions are unchanged.
- Priority filter supports all four levels.
- Priority sorting uses an explicit order: `critical > high > medium > low`, with a deterministic secondary order.
- Priority changes record a dedicated `task.priority_changed` audit entry with old and new values.
- Priority changes create an in-app `task_priority_changed` notification for the assignee and creator, excluding the actor and Viewers. No email is sent.

---

## 5. Filtering and Sorting

### Backend query parameters on `GET /api/v1/tasks`

- Existing: `workspace_id`, `search`, `status`, `priority`, `assignee_id`, `assigned_to_me`, `project_id`, `event_id`, `due_filter`, `page`, `page_size`.
- Added: `unassigned`, `created_by_id`, `created_by_me`, `label_id`, `timezone_offset_minutes`, `sort`, `order`.
- Sorting allowlist: `due_date`, `priority`, `title`, `created_at`, `updated_at`. `order` is `asc` or `desc`; each sort has a safe default direction. Due date sorts put tasks without a due date last. `id` is always the final tie-breaker for stable pagination.
- Search escapes `\`, `%` and `_` before `ILIKE`.
- Composite index added: `tasks (workspace_id, archived_at, due_date)`.
- Audit index added: `audit_logs (workspace_id, entity_type, entity_id, created_at)`.

### Frontend Tasks page

- Added priority, creator, label and unassigned controls.
- Added sort field and sort direction controls.
- Added 250 ms search debounce and a stale-response guard for fast filter changes.
- Existing server-side pagination and filter retention across pages are preserved.
- Task rows show labels and checklist progress (`Checklist 1/2`), and mark removed assignees.

---

## 6. Labels

- New workspace-scoped tables: `labels` and `task_labels`.
- Label names must be non-empty, trimmed, max 60 characters, and unique per workspace (case-insensitive through a normalized name). Maximum 100 labels per workspace and 10 labels per task.
- Endpoints:
  - `GET /api/v1/labels?workspace_id=...` — any current workspace member (Viewer included).
  - `POST /api/v1/labels` — Owner/Admin.
  - `PATCH /api/v1/labels/{label_id}` — Owner/Admin.
  - `DELETE /api/v1/labels/{label_id}` — Owner/Admin; removes task links.
- Task labels are attached or detached through `PATCH /api/v1/tasks/{task_id}` with `label_ids`, which uses the existing task detail-edit permission (Owner/Admin or Member creator). Viewers and other Members are denied.
- Cross-workspace label IDs are rejected with HTTP 400.
- Deleting a label removes its task links through the foreign-key cascade.
- Audit actions: `label.created`, `label.updated`, `label.deleted`, `task.labels_changed`.
- Labels are shown in task lists, task details and the task form. Owner/Admin can create, rename and delete labels from Task Details.
- No email or in-app notification is sent for label changes.

---

## 7. Checklists

- New table `task_checklist_items`: `id`, `task_id` (CASCADE), `title` (max 200), `is_done`, `position`, `created_by_id`, timestamps. Index on `(task_id, position)`.
- Endpoints:
  - `GET /api/v1/tasks/{task_id}/checklist`
  - `POST /api/v1/tasks/{task_id}/checklist`
  - `PATCH /api/v1/tasks/{task_id}/checklist/{item_id}`
  - `DELETE /api/v1/tasks/{task_id}/checklist/{item_id}`
- Permissions:
  - Read: any workspace member who can view the task (Viewer included).
  - Add, rename, delete: Owner/Admin or Member creator (same as task detail edit).
  - Toggle completion: Owner/Admin or Member creator/assignee (same as status change).
- Task responses include checklist items plus `checklist_total` and `checklist_done`. The Tasks page shows progress and Task Details shows the checklist.
- Audit actions: `task.checklist_item_added`, `task.checklist_item_updated`, `task.checklist_item_toggled`, `task.checklist_item_removed`.
- In-app `task_checklist_updated` notifications are sent to the task assignee and creator (excluding the actor and Viewers) when an item is added or toggled. No email is sent.
- Checklist rows are preserved when a parent project or event archives and restores a task. They are only removed by cascade when a task is deleted (task deletion is prohibited) or when the workspace is deleted.
- Full assignable subtasks were not added. Checklists cover the requested structured-checklist use case without changing task progress calculations or the four-status workflow.

---

## 8. Dependencies

- New table `task_dependencies`: `task_id` is blocked by `depends_on_task_id`; both have CASCADE foreign keys; unique `(task_id, depends_on_task_id)`; check `task_id <> depends_on_task_id`; indexes on both sides.
- Endpoints:
  - `GET /api/v1/tasks/{task_id}/dependencies` — returns `blocked_by` and `blocks`.
  - `POST /api/v1/tasks/{task_id}/dependencies` with `{ "depends_on_task_id": "..." }`.
  - `DELETE /api/v1/tasks/{task_id}/dependencies/{depends_on_task_id}`.
- Validation:
  - Both tasks must be in the same workspace and not archived.
  - Self-dependencies are rejected.
  - Direct and indirect cycles are rejected with a bounded graph traversal.
  - Duplicate links return HTTP 409.
  - Only task detail editors (Owner/Admin or Member creator) can add or remove dependencies. Viewers are denied.
- Completing a task with incomplete, non-archived blockers is rejected with HTTP 409 and a list of blocking task titles. The four statuses are unchanged; `blocked` remains a manual status.
- Completing a blocker sends an in-app `task_dependency_completed` notification to the assignee and creator of active dependent tasks (excluding the actor and Viewers). The title says “Task unblocked” when no blockers remain. No email is sent.
- Task responses and Task Details show `blocked_by` and `blocks` with status badges.
- Dependency rows are preserved through parent archive and restore. Archived tasks are not treated as active blockers.
- Audit actions: `task.dependency_added`, `task.dependency_removed`.

---

## 9. Comments

- New table `task_comments`: `workspace_id`, `task_id` (CASCADE), `author_id`, `body` (1–2000 characters after trim), timestamps and `edited_at`. Indexes on `(task_id, created_at)` and workspace.
- Endpoints:
  - `GET /api/v1/tasks/{task_id}/comments?page=&page_size=` — chronological ascending order.
  - `POST /api/v1/tasks/{task_id}/comments`
  - `PATCH /api/v1/tasks/{task_id}/comments/{comment_id}`
  - `DELETE /api/v1/tasks/{task_id}/comments/{comment_id}`
- Permissions:
  - Read: any workspace member who can view the task (Viewer included). Archived task comments follow the existing archived-task visibility rule (Owner only, non-Owner receives 404).
  - Create: any non-Viewer workspace member. Archived tasks cannot receive comments.
  - Edit and delete: comment author only. Other users, including Owner/Admin, receive 403.
  - Cross-workspace and missing comment IDs return 404 to avoid leaking existence.
- Comments are rendered as plain text. No HTML or Markdown rendering is added.
- Audit actions: `task.comment_created`, `task.comment_updated`, `task.comment_deleted` with a short preview, not the full body.
- New comments create an in-app `task_comment_added` notification for the task assignee and creator, excluding the actor, duplicates, non-members and Viewers. No email is sent by default.
- Task response includes `comment_count`. Task Details shows comments with author, timestamps, edit marker and author-only edit/delete controls.

---

## 10. Task History

- Reuses the existing `audit_logs` table and `/api/v1/audit` endpoint.
- Added optional `entity_type` and `entity_id` filters to `GET /api/v1/audit`.
- Existing visibility rules still apply: archived task rows are hidden from non-Owners, Viewer note restrictions remain, and workspace isolation is unchanged.
- Task Details has a paginated History section (10 entries per page) that calls the existing audit endpoint with `entity_type=task` and `entity_id=<task id>`.
- History shows actor, timestamp, summary and details for:
  - task created, assigned, reassigned, status changed, completed, reopened;
  - priority changed, due date changed, labels changed;
  - checklist item changes;
  - dependency added or removed;
  - comment added, edited or deleted.
- Frontend activity helpers map the new action names to readable labels and place label events under the Tasks category.
- No second audit or history system was created.

---

## 11. Notification Changes

- Added `NotificationType` values:
  - `task_reopened`
  - `task_priority_changed`
  - `task_due_date_changed`
  - `task_comment_added`
  - `task_dependency_completed`
  - `task_checklist_updated`
- All new task types are included in `TASK_NOTIFICATION_TYPES`, so Viewers are excluded by the existing notification rules.
- Existing recipient rules are reused: active user, current workspace member, deduplicated recipients, actor excluded.
- Existing task notifications are preserved: assignment, reassignment, completion, due soon and overdue.
- Due-date changes now create an in-app notification to the assignee and creator (excluding actor). No email.
- Reopening a completed task now creates an in-app notification. No email.
- New notification deep links use `related_entity_type = "task"` and `related_entity_id = <task id>`, which the existing Notifications page routes to `/app/tasks/{id}`.
- Dedupe keys are deterministic for priority, due date, reopened, comment, checklist and dependency events. Read/unread state and polling are unchanged.

---

## 12. Email Changes and Brevo Considerations

- **No new email triggers were added.** Existing email events are preserved:
  - task assignment and reassignment;
  - task completion;
  - due-soon reminder;
  - overdue reminder.
- Email infrastructure was not rebuilt. Existing outbox, worker, retries, exponential backoff, idempotency keys, template functions and `task_emails` preference are reused.
- No new templates and no new email provider were introduced.
- Task-management emails now (and continuously) use `authorized_email_recipient_ids`:
  - recipients must be active users;
  - recipients must be current workspace members;
  - Viewers are excluded from task emails;
  - removed workspace members do not receive completion or reminder emails.
- Email idempotency keys still include task id, state/target timestamp and recipient. Existing regression tests for outbox retry, rollback and idempotency pass.
- The Brevo daily free-plan limit is 300 emails per day. The application currently has **no reliable persisted daily send counter or quota enforcement** for Brevo. The auth email rate limiter in `backend/app/core/rate_limit.py` is request throttling, not a daily outbox quota. This is reported separately as a gap.
- Recommended before adding more email triggers: add a persisted per-day send counter or provider quota check in the outbox worker, alert when approaching the limit, and never silently drop important emails (prefer queuing to the next day or surfacing an error). No quota logic was added in Phase 7.

---

## 13. Database Migrations

**Revision:** `9c4e7f1a2b3d` (`phase 7 advanced task management tables and indexes`), down revision `f7c2a9d4e6b1`.

Why required:

- Labels, task-label links, checklist items, task dependencies and task comments are new concepts with no existing tables.
- Per-task history needs a composite audit index for efficient filter queries.
- The composite task index supports workspace task lists filtered by archive state and due date.
- Priority `critical` needed no schema change because `tasks.priority` is a non-native `varchar(20)` without a database check constraint.

Upgrade creates:

- `labels` with unique `(workspace_id, name_normalized)` and indexes on `workspace_id`, `created_by_id`.
- `task_labels` with unique `(task_id, label_id)` and indexes on `task_id`, `label_id`.
- `task_checklist_items` with index on `task_id` and `(task_id, position)`.
- `task_dependencies` with unique pair, self-dependency check constraint and indexes on both task columns.
- `task_comments` with indexes on workspace, task, author and `(task_id, created_at)`.
- `ix_audit_logs_workspace_entity` on `audit_logs (workspace_id, entity_type, entity_id, created_at)`.
- `ix_tasks_workspace_archived_due` on `tasks (workspace_id, archived_at, due_date)`.

Existing records:

- No existing table columns were changed or dropped.
- Existing tasks start with no labels, no checklist items, no dependencies and no comments.
- Existing priority values remain valid.

Downgrade drops the new indexes and tables. **Data-loss note:** downgrade removes label definitions, task-label links, checklist content, dependency links and comments. Do not run downgrade on production data without a backup. All foreign keys cascade from tasks/workspaces/labels appropriately.

Migration test executed on a temporary SQLite database:

1. `alembic upgrade head` — passed, reached `9c4e7f1a2b3d`.
2. `alembic downgrade -1` — passed, returned to `f7c2a9d4e6b1`.
3. `alembic upgrade head` — passed again.
4. Temporary database file was deleted after the test.

---

## 14. API Changes

### Task list

`GET /api/v1/tasks` gains optional query parameters:

- `unassigned: bool`
- `created_by_id: UUID`
- `created_by_me: bool`
- `label_id: UUID`
- `timezone_offset_minutes: int` (-840 to 840)
- `sort: due_date | priority | title | created_at | updated_at` (default `due_date`)
- `order: asc | desc` (optional; per-sort default)

`TaskResponse` gains:

- `assignee_is_workspace_member: bool | null`
- `labels: [{id, name, color}]`
- `checklist_items`, `checklist_total`, `checklist_done`
- `blocked_by`, `blocks` (task id, workspace id, title, status, is_archived)
- `comment_count`

`TaskCreateRequest` and `TaskUpdateRequest` gain `label_ids`. `TaskCreateRequest` rejects `status=completed`.

### Labels

- `GET /api/v1/labels?workspace_id=...`
- `POST /api/v1/labels`
- `PATCH /api/v1/labels/{label_id}`
- `DELETE /api/v1/labels/{label_id}`

### Task collaboration

- `GET|POST /api/v1/tasks/{task_id}/checklist`
- `PATCH|DELETE /api/v1/tasks/{task_id}/checklist/{item_id}`
- `GET|POST /api/v1/tasks/{task_id}/dependencies`
- `DELETE /api/v1/tasks/{task_id}/dependencies/{depends_on_task_id}`
- `GET|POST /api/v1/tasks/{task_id}/comments`
- `PATCH|DELETE /api/v1/tasks/{task_id}/comments/{comment_id}`

### Audit

`GET /api/v1/audit` gains optional `entity_type` and `entity_id` query parameters. No response schema changes.

---

## 15. Files Modified and Created

### Backend created

- `backend/app/models/label.py`
- `backend/app/models/task_checklist_item.py`
- `backend/app/models/task_dependency.py`
- `backend/app/models/task_comment.py`
- `backend/app/schemas/label.py`
- `backend/app/services/label_service.py`
- `backend/app/services/task_collab_service.py`
- `backend/app/api/v1/routers/labels.py`
- `backend/alembic/versions/9c4e7f1a2b3d_phase7_advanced_task_management.py`
- `backend/app/tests/test_phase7_task_management.py`

### Backend modified

- `backend/app/models/task.py` (critical priority, new relationships)
- `backend/app/models/notification.py` (new notification types)
- `backend/app/db/base.py` (register new models)
- `backend/app/schemas/task.py` (new fields and request schemas)
- `backend/app/services/task_service.py` (security fixes, filters, sorting, priority, audit, notifications, dependencies, labels)
- `backend/app/services/notification_service.py` (task notification type set)
- `backend/app/services/audit_service.py` (entity filters, label category)
- `backend/app/services/workspace_service.py` (workspace delete cleanup for new tables)
- `backend/app/services/dashboard_service.py`, `project_service.py`, `event_service.py` (pass DB session to task serializer)
- `backend/app/api/v1/routers/tasks.py` (query params and checklist/dependency/comment routes)
- `backend/app/api/v1/routers/audit.py` (entity filters)
- `backend/app/api/v1/router.py` (register labels router)
- Existing tests updated to complete tasks through the workflow instead of creating them as completed:
  - `test_tasks_and_dashboard.py`
  - `test_projects_and_events.py`
  - `test_phase5_finish_polish.py`
  - `test_phase6_dashboard_activity.py`
  - `test_email_notifications_and_reminders.py`

### Frontend created

- `frontend/src/services/labelApi.ts`
- `frontend/src/test/Phase7TaskManagement.test.tsx`

### Frontend modified

- `frontend/src/types/api.ts` (critical priority, labels, checklist, dependencies, comments, sort/filter params, notification types, audit filters)
- `frontend/src/services/taskApi.ts` (query builder, checklist/dependency/comment methods)
- `frontend/src/services/auditApi.ts` (entity filters)
- `frontend/src/features/tasks/TaskBadges.tsx` (critical priority)
- `frontend/src/features/tasks/TasksPage.tsx` (filters, sort, debounce, labels, checklist progress, removed assignee)
- `frontend/src/features/tasks/TaskDetailsPage.tsx` (priority, labels, checklist, dependencies, comments, history)
- `frontend/src/features/tasks/TaskFormModal.tsx` (critical priority, create status options, labels)
- `frontend/src/features/audit/auditHelpers.ts` (new action labels and label category)
- `frontend/src/styles/global.css` (new task sections and critical badge styles)
- `frontend/package.json` (test script runs Vitest files sequentially for stable local runs)

### Documentation

- `docs/PHASE_7_TASK_MANAGEMENT.md` (this file)

No attachment models, storage providers or parent-child subtask tables were added.

---

## 16. Test Results

All checks below were executed in this workspace.

### Backend

Command: `python -m pytest -q` (from `backend/`, project venv)

Result: **63 passed, 1 warning** (the warning is the existing Starlette TestClient deprecation notice; unrelated to Phase 7).

New regression tests in `backend/app/tests/test_phase7_task_management.py` cover:

- completed-task creation rejection and normal completion audit/notification/email;
- Due Today completed exclusion and timezone offset boundary;
- critical priority update, audit, notification, filtering and sorting;
- viewer priority update denial;
- unassigned and creator filters;
- title sorting and wildcard-safe search;
- removed member task detail flag, completion email blocking, reminder email blocking and notification blocking;
- label CRUD, duplicate name rejection, RBAC, cross-workspace rejection, attachment/filter, delete and audit;
- checklist CRUD, permissions, progress, audit and archive/restore preservation;
- dependency add/remove, self-dependency, cross-workspace rejection, cycle prevention, completion blocking, unblocking notification and audit;
- comments create/list/edit/delete, ownership, Viewer denial, cross-workspace 404, notifications, no comment email and audit;
- per-task history entity filters, actor/timestamp data and archived history role visibility.

### Frontend

Command: `npm test` (runs `vitest run --fileParallelism=false`)

Result: **16 test files passed, 73 tests passed.**

New tests in `frontend/src/test/Phase7TaskManagement.test.tsx` cover:

- critical priority display and filter option;
- priority, unassigned, creator, label filters;
- priority sorting and direction;
- search debounce;
- labels, checklist progress, dependency display, comments and history in Task Details;
- checklist toggle/add, dependency add, comment add and priority edit calls;
- Viewer read-only controls;
- workspace switching and task query scoping.

### TypeScript and build

- `npx tsc --noEmit` — exit code 0.
- `npm run build` (`tsc -b && vite build`) — passed; Vite built 1650 modules and produced `dist/index.html`, CSS and JS bundle.

### Migration

- Temporary SQLite database: upgrade to head, downgrade one revision, upgrade to head — all passed. Head is `9c4e7f1a2b3d`.

---

## 17. Known Limitations

- **Removed member assignments are not auto-cleared.** They remain stored but are marked as removed in responses/UI, and task emails/notifications skip them. Auto-unassignment needs explicit policy approval.
- **No Brevo daily quota enforcement.** The 300/day limit is not tracked by a persisted application counter. No emails are silently discarded; quota handling should be added before adding many new email triggers.
- **No email for new activities.** Comments, priority changes, due-date changes, checklist updates, dependency completion and task reopening are in-app only, per the suggested default.
- **Task creation still allows `blocked` as an initial status.** Only `completed` is rejected on create, to preserve existing tests and behaviour. New-task UI offers only To Do and In Progress.
- **No standalone task archive or restore endpoint.** Archive/restore remains parent project/event cascade; new data survives that cascade. Task list still hides archived tasks; Owner can open archived tasks directly.
- **Due Today timezone support relies on a client-supplied offset.** Server storage and overdue checks remain UTC. Tasks still do not store a per-task timezone.
- **Comments are plain text and paginated.** No replies, mentions, rich text or attachments.
- **Checklists are simple items, not assignable subtasks.** They do not affect project/event progress percentages or task status.
- **Dependencies only block completion.** They do not auto-change status to `blocked`, to keep the existing four-status workflow.
- **Label management is Owner/Admin only.** Members can attach existing labels to tasks they can edit.
- **Files attachments are not implemented.** No storage provider or attachment table exists.
- **Full frontend suite runs sequentially.** `frontend/package.json` uses `--fileParallelism=false` because parallel jsdom workers caused timeouts on this machine. No test logic was weakened.
- **No browser/visual verification was done.** UI was verified by component tests, typecheck and production build only.
- **Existing unrelated warning:** Starlette TestClient deprecation warning remains in backend test output.

---

## 18. Git Operations

- A local feature branch, `feature/phase-7-advanced-task-management`, was created from the latest fetched `origin/DEV` as requested.
- No commits, pushes, pull requests, merges or deployments were performed.
- Pre-existing untracked files were left untouched.
