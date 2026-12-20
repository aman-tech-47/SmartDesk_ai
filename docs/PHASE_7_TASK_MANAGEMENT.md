# Zuno — Phase 7: Advanced Task Management

**Branch:** `feature/phase-7-advanced-task-management` (created from latest `origin/DEV`)  
**Last updated:** 2026-12-20

This document describes the Phase 7 implementation and the final improvements. Phase 7 extends the existing Task Management system and reuses the existing RBAC, audit, notification, email outbox and reminder infrastructure. Labels were removed in the final improvements. File attachments and full parent-child subtasks are out of scope.

---

## 1. Implemented Features

- Critical task priority.
- Priority filtering and sorting.
- Advanced filters: status, priority, assignee, unassigned, creator, due date, project, event, created by me, assigned to me.
- Sorting by due date, priority, title, recently created and recently updated.
- Debounced task search (250 ms) with safe SQL wildcard escaping.
- Structured task checklists with completion progress.
- Task dependencies (blocked by / blocks) with cycle prevention, workspace validation and completion checks.
- Task comments with immediate add, edit and delete updates, author-only edit/delete, avatars/initials and chronological display.
- Per-task History section inside Task Details, backed by the existing audit log.
- Balanced two-column Task Details layout on desktop with responsive stacking on tablets and mobile.
- Critical security and workflow fixes (see Section 3).
- In-app notifications for the new task activities.
- Reversible database migrations for all Phase 7 tables and for Label removal.

**Labels were removed completely.** Projects, tasks, priorities and due dates cover the organization needs. See Section 6.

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
- **Frontend:** existing task pages, modal, badges, design tokens and UI components were extended. The Tasks page and Task Details page were not rebuilt from scratch. The existing `.task-detail-grid` styles used by Project, Event and Note detail pages were kept unchanged.

---

## 3. Critical Security and Workflow Fixes

### 3.1 Removed workspace members

- Existing task assignments are preserved when a member is removed. This follows the instruction not to auto-unassign without an approved policy.
- Task emails and reminders already use `authorized_email_recipient_ids(..., task_notification=True)`. This helper checks that each recipient is an active user, is a current workspace member, and is not a Viewer. It is used by assignment, reassignment, completion, due-soon and overdue task emails.
- In-app task notifications already skip non-members, inactive users and Viewers.
- Task responses include `assignee_is_workspace_member`. When an assignee was removed from the workspace, Task Details and task lists show the person as removed, and Task Details shows a warning. The stored assignment and audit history are preserved.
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

- `due_filter=today` excludes completed tasks, matching `overdue` and `upcoming`.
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
- Added: `unassigned`, `created_by_id`, `created_by_me`, `timezone_offset_minutes`, `sort`, `order`.
- Label filter `label_id` was removed along with Labels.
- Sorting allowlist: `due_date`, `priority`, `title`, `created_at`, `updated_at`. `order` is `asc` or `desc`; each sort has a safe default direction. Due date sorts put tasks without a due date last. `id` is always the final tie-breaker for stable pagination.
- Search escapes `\`, `%` and `_` before `ILIKE`.
- Composite index added: `tasks (workspace_id, archived_at, due_date)`.
- Audit index added: `audit_logs (workspace_id, entity_type, entity_id, created_at)`.

### Frontend Tasks page

- Added priority, creator and unassigned controls.
- Added sort field and sort direction controls.
- Added 250 ms search debounce and a stale-response guard for fast filter changes.
- Existing server-side pagination and filter retention across pages are preserved.
- Task rows show checklist progress (`Checklist 1/2`) and mark removed assignees.
- Label filters, label chips and label API calls were removed.

---

## 6. Labels Removal

Labels were removed completely in the final Phase 7 improvements.

### Removed frontend functionality

- Removed label selection from task creation and task editing (`TaskFormModal`).
- Removed the Labels card, label chips, label manager and label toggles from Task Details.
- Removed the label filter, label loading and label chips from the Tasks page.
- Deleted `frontend/src/services/labelApi.ts`.
- Removed `Label`, `LabelListResponse`, `TaskLabelSummary`, `labels`, `label_ids` and `label_id` types from `frontend/src/types/api.ts`.
- Removed `label_id` handling from `taskApi.buildTaskQuery`.
- Removed label audit-category and action-label mappings from `auditHelpers.ts`.
- Removed all `.label-chip`, `.label-checkbox-grid`, `.label-checkbox-item`, `.label-manager` and `.label-manager-list` CSS.

### Removed backend functionality

- Deleted `backend/app/models/label.py`, `backend/app/schemas/label.py`, `backend/app/services/label_service.py` and `backend/app/api/v1/routers/labels.py`.
- Removed Label model exports from `backend/app/db/base.py`.
- Removed the `Task.label_links` relationship.
- Removed `TaskLabelSummary`, `label_ids`, `labels` and `label_id` from task schemas and task queries.
- Removed label validation, label attachment, label filters, label serialization and `task.labels_changed` audit writes from `task_service.py`.
- Removed the labels router registration from `backend/app/api/v1/router.py`.
- Removed label workspace-delete cleanup from `workspace_service.py`.
- Removed the `label` audit category mapping from `audit_service.py`.

### Behaviour after removal

- `/api/v1/labels` routes return 404.
- OpenAPI no longer contains label routes or label schemas.
- Task create, update and list ignore removed `label_ids` / `label_id` inputs and do not return a `labels` field.
- All existing task rows and unrelated task management features continue to work unchanged.

### Database migration

Revision `c8f3a1d6e4b2` (`phase 7 remove labels`, down revision `9c4e7f1a2b3d`) removes:

- indexes `ix_task_labels_task_id`, `ix_task_labels_label_id`, `ix_labels_workspace_id`, `ix_labels_created_by_id`;
- tables `task_labels` and `labels` (their unique constraints and foreign keys are removed with the tables).

No other tables or columns are touched. Existing tasks, comments, checklists, dependencies, notifications, audit rows and workspaces are unaffected.

Downgrade recreates the empty `labels` and `task_labels` tables for schema compatibility only. Upgrade removes label data permanently; take a backup before production use.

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

### Backend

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
- Task response includes `comment_count`.

### Frontend improvements

- **Immediate add:** submitting a comment appends an optimistic comment to the Comments list before the API responds. The input clears right away. While pending, the button shows “Posting…” and is disabled, and a duplicate-submit guard prevents repeated API calls.
- **Success:** the optimistic item is replaced with the server response when the comment stays on the current page. If the current page is not the newest page, or the last page is full, the list moves to the newest comment page.
- **Failure:** the optimistic item is removed, the typed text is restored, and a clear error message appears inside the Comments card.
- **Immediate edit:** saving an edit updates the comment text and shows “(edited)” right away. On success the list reconciles with the server response. On failure the previous comment is restored and the editor reopens with the typed text.
- **Immediate delete:** clicking delete removes the comment right away. On success the list reconciles with the server; deleting the last item on a later page moves back one page. On failure the previous list is restored and an error message is shown.
- **No full-page refresh:** comment actions update only the Comments card and refresh Task History in the background. The whole Task Details page does not reload.
- **Display:** each comment shows the author’s avatar initials, author name, comment text, date and time, edited marker, and edit/delete actions only for the author when editing is allowed.
- **Order:** comments remain chronological (oldest first). After adding, the newest comment stays visible and the view scrolls it into view when possible.
- **Errors and loading:** add shows a loading indicator; edit and delete disable their controls and mark the item busy while the request runs.
- Author-only edit/delete permissions, Viewer read-only behaviour, workspace isolation and archived-task rules are preserved.

---

## 10. Task History

- Reuses the existing `audit_logs` table and `/api/v1/audit` endpoint.
- Added optional `entity_type` and `entity_id` filters to `GET /api/v1/audit`.
- Existing visibility rules still apply: archived task rows are hidden from non-Owners, Viewer note restrictions remain, and workspace isolation is unchanged.
- Task Details has a paginated History section (10 entries per page) that calls the existing audit endpoint with `entity_type=task` and `entity_id=<task id>`.
- History shows actor, timestamp, summary and details for:
  - task created, assigned, reassigned, status changed, completed, reopened;
  - priority changed, due date changed;
  - checklist item changes;
  - dependency added or removed;
  - comment added, edited or deleted.
- No second audit or history system was created.

---

## 11. Task Details Layout

Task Details is arranged in two balanced columns on desktop:

- **Left column:** Description, Checklist, Comments.
- **Right column:** Task Details, Dependencies, Task History.

Layout details:

- Desktop uses a two-column CSS grid with flexible column widths (`minmax(0, 1.1fr)` and `minmax(0, 0.9fr)`) and a consistent 20 px gap.
- Each column uses a vertical flex layout with equal card spacing. Cards use consistent padding and heading alignment.
- Task Details controls are stacked with aligned labels and inputs. The metadata section uses a two-column grid so related fields do not leave large empty areas.
- Checklist and Comments cards keep the description/comments flow in the left column; Task Details, Dependencies and History stay together in the right column.
- At `max-width: 960px`, the layout stacks into one column. The column wrappers become `display: contents` and cards stack in this order: Description, Task Details, Checklist, Dependencies, Comments, Task History.
- At `max-width: 640px`, dependency columns stack into one column.
- At `max-width: 520px`, the metadata grid and comment header/footer stack for narrow screens.
- Existing controls, permissions, inline forms, comment pagination and history pagination are preserved.
- The shared `.task-detail-grid` class used by unrelated Project, Event and Note detail pages was not changed.

---

## 12. Notification Changes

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
- Due-date changes create an in-app notification to the assignee and creator (excluding actor). No email.
- Reopening a completed task creates an in-app notification. No email.
- New notification deep links use `related_entity_type = "task"` and `related_entity_id = <task id>`, which the existing Notifications page routes to `/app/tasks/{id}`.
- Dedupe keys are deterministic for priority, due date, reopened, comment, checklist and dependency events. Read/unread state and polling are unchanged.

---

## 13. Email Changes and Brevo Considerations

- **No new email triggers were added.** Existing email events are preserved:
  - task assignment and reassignment;
  - task completion;
  - due-soon reminder;
  - overdue reminder.
- Email infrastructure was not rebuilt. Existing outbox, worker, retries, exponential backoff, idempotency keys, template functions and `task_emails` preference are reused.
- No new templates and no new email provider were introduced.
- Task-management emails use `authorized_email_recipient_ids`:
  - recipients must be active users;
  - recipients must be current workspace members;
  - Viewers are excluded from task emails;
  - removed workspace members do not receive completion or reminder emails.
- Email idempotency keys still include task id, state/target timestamp and recipient. Existing regression tests for outbox retry, rollback and idempotency pass.
- The Brevo daily free-plan limit is 300 emails per day. The application currently has **no reliable persisted daily send counter or quota enforcement** for Brevo. The auth email rate limiter in `backend/app/core/rate_limit.py` is request throttling, not a daily outbox quota. This is reported separately as a gap.
- Recommended before adding more email triggers: add a persisted per-day send counter or provider quota check in the outbox worker, alert when approaching the limit, and never silently drop important emails (prefer queuing to the next day or surfacing an error). No quota logic was added in Phase 7.

---

## 14. Database Migrations

### `9c4e7f1a2b3d` — Phase 7 advanced task management tables and indexes

Down revision: `f7c2a9d4e6b1`.

Creates:

- `labels` and `task_labels` — later removed by `c8f3a1d6e4b2`. They remain in this historical revision so existing databases that already applied it stay consistent.
- `task_checklist_items` with index on `task_id` and `(task_id, position)`.
- `task_dependencies` with unique pair, self-dependency check constraint and indexes on both task columns.
- `task_comments` with indexes on workspace, task, author and `(task_id, created_at)`.
- `ix_audit_logs_workspace_entity` on `audit_logs (workspace_id, entity_type, entity_id, created_at)`.
- `ix_tasks_workspace_archived_due` on `tasks (workspace_id, archived_at, due_date)`.

### `c8f3a1d6e4b2` — Phase 7 remove labels

Down revision: `9c4e7f1a2b3d`.

Upgrade drops the label indexes and tables:

- drops `ix_task_labels_task_id`, `ix_task_labels_label_id`;
- drops table `task_labels`;
- drops `ix_labels_workspace_id`, `ix_labels_created_by_id`;
- drops table `labels`.

No other tables, columns, constraints or data are changed.

Downgrade recreates the empty `labels` and `task_labels` tables with the original schema, indexes and constraints. It does not restore deleted label values.

### Existing records and data loss

- No existing non-label table columns were changed or dropped.
- Existing tasks start with no checklist items, no dependencies and no comments.
- Existing priority values remain valid.
- Comment, checklist and dependency data is preserved by the label-removal migration.
- **Data-loss note:** upgrading `c8f3a1d6e4b2` permanently removes label definitions and task-label links. Downgrading `9c4e7f1a2b3d` drops all Phase 7 collaboration tables and data. Take a backup before production use.

### Migration tests executed

On a temporary SQLite database:

1. `alembic upgrade head` — passed, reached `c8f3a1d6e4b2`.
2. Checked tables at head — `tasks` and `task_comments` present; `labels` and `task_labels` absent.
3. `alembic downgrade -1` — passed, returned to `9c4e7f1a2b3d`; `labels` and `task_labels` recreated.
4. `alembic upgrade head` — passed again; final revision `c8f3a1d6e4b2`.
5. Temporary database file deleted after the test.

---

## 15. API Changes

### Task list

`GET /api/v1/tasks` gains optional query parameters:

- `unassigned: bool`
- `created_by_id: UUID`
- `created_by_me: bool`
- `timezone_offset_minutes: int` (-840 to 840)
- `sort: due_date | priority | title | created_at | updated_at` (default `due_date`)
- `order: asc | desc` (optional; per-sort default)

Removed: `label_id`.

`TaskResponse` gains:

- `assignee_is_workspace_member: bool | null`
- `checklist_items`, `checklist_total`, `checklist_done`
- `blocked_by`, `blocks` (task id, workspace id, title, status, is_archived)
- `comment_count`

Removed: `labels`.

Removed from `TaskCreateRequest` and `TaskUpdateRequest`: `label_ids`. `TaskCreateRequest` still rejects `status=completed`.

### Task collaboration

- `GET|POST /api/v1/tasks/{task_id}/checklist`
- `PATCH|DELETE /api/v1/tasks/{task_id}/checklist/{item_id}`
- `GET|POST /api/v1/tasks/{task_id}/dependencies`
- `DELETE /api/v1/tasks/{task_id}/dependencies/{depends_on_task_id}`
- `GET|POST /api/v1/tasks/{task_id}/comments`
- `PATCH|DELETE /api/v1/tasks/{task_id}/comments/{comment_id}`

### Audit

`GET /api/v1/audit` gains optional `entity_type` and `entity_id` query parameters. No response schema changes. The `label` category mapping was removed.

### Removed endpoints

- `GET /api/v1/labels`
- `POST /api/v1/labels`
- `PATCH /api/v1/labels/{label_id}`
- `DELETE /api/v1/labels/{label_id}`

---

## 16. Files Modified and Created

### Backend created

- `backend/app/models/task_checklist_item.py`
- `backend/app/models/task_dependency.py`
- `backend/app/models/task_comment.py`
- `backend/app/services/task_collab_service.py`
- `backend/alembic/versions/9c4e7f1a2b3d_phase7_advanced_task_management.py`
- `backend/alembic/versions/c8f3a1d6e4b2_phase7_remove_labels.py`
- `backend/app/tests/test_phase7_task_management.py`

### Backend removed (final improvements)

- `backend/app/models/label.py`
- `backend/app/schemas/label.py`
- `backend/app/services/label_service.py`
- `backend/app/api/v1/routers/labels.py`

### Backend modified

- `backend/app/models/task.py` (critical priority, checklist/comments relationships)
- `backend/app/models/notification.py` (new notification types)
- `backend/app/db/base.py` (register models; Label exports removed)
- `backend/app/schemas/task.py` (new fields and request schemas; label fields removed)
- `backend/app/services/task_service.py` (security fixes, filters, sorting, priority, audit, notifications, dependencies; label logic removed)
- `backend/app/services/notification_service.py` (task notification type set)
- `backend/app/services/audit_service.py` (entity filters; label category removed)
- `backend/app/services/workspace_service.py` (workspace delete cleanup for new tables; label cleanup removed)
- `backend/app/services/dashboard_service.py`, `project_service.py`, `event_service.py` (pass DB session to task serializer)
- `backend/app/api/v1/routers/tasks.py` (query params and checklist/dependency/comment routes; label param removed)
- `backend/app/api/v1/routers/audit.py` (entity filters)
- `backend/app/api/v1/router.py` (labels router removed)
- Existing tests updated to complete tasks through the workflow instead of creating them as completed:
  - `test_tasks_and_dashboard.py`
  - `test_projects_and_events.py`
  - `test_phase5_finish_polish.py`
  - `test_phase6_dashboard_activity.py`
  - `test_email_notifications_and_reminders.py`

### Frontend created

- `frontend/src/test/Phase7TaskManagement.test.tsx`

### Frontend removed (final improvements)

- `frontend/src/services/labelApi.ts`

### Frontend modified

- `frontend/src/types/api.ts` (critical priority, checklist, dependencies, comments, sort/filter params, notification types, audit filters; label types and fields removed)
- `frontend/src/services/taskApi.ts` (query builder, checklist/dependency/comment methods; label query removed)
- `frontend/src/services/auditApi.ts` (entity filters)
- `frontend/src/features/tasks/TaskBadges.tsx` (critical priority)
- `frontend/src/features/tasks/TasksPage.tsx` (filters, sort, debounce, checklist progress, removed assignee; labels removed)
- `frontend/src/features/tasks/TaskDetailsPage.tsx` (two-column layout, task details, priority, checklist, dependencies, comments with immediate updates, history; labels removed)
- `frontend/src/features/tasks/TaskFormModal.tsx` (critical priority, create status options; labels removed)
- `frontend/src/features/audit/auditHelpers.ts` (new action labels; label category/action removed)
- `frontend/src/styles/global.css` (new task detail layout, comment styles and responsive rules; label styles removed)
- `frontend/package.json` (test script runs Vitest files sequentially for stable local runs)

### Documentation

- `docs/PHASE_7_TASK_MANAGEMENT.md` (this file)

No attachment models, storage providers or parent-child subtask tables were added.

---

## 17. Test Results

All checks below were executed in this workspace.

### Backend

Command: `python -m pytest -q` (from `backend/`, project venv)

Result: **64 passed, 1 warning** (the warning is the existing Starlette TestClient deprecation notice; unrelated to Phase 7).

New regression tests in `backend/app/tests/test_phase7_task_management.py` cover:

- completed-task creation rejection and normal completion audit/notification/email;
- Due Today completed exclusion and timezone offset boundary;
- critical priority update, audit, notification, filtering and sorting;
- viewer priority update denial;
- unassigned and creator filters;
- title sorting and wildcard-safe search;
- removed member task detail flag, completion email blocking, reminder email blocking and notification blocking;
- labels removed: `/api/v1/labels` routes return 404, OpenAPI has no label routes/schemas/fields, task create/list/update work without label fields, and label tables are absent from the application schema;
- checklist CRUD, permissions, progress, audit and archive/restore preservation;
- dependency add/remove, self-dependency, cross-workspace rejection, cycle prevention, completion blocking, unblocking notification and audit;
- comments create/list/edit/delete, ownership, Viewer denial, cross-workspace 404, notifications, no comment email and audit;
- per-task history entity filters, actor/timestamp data and archived history role visibility.

### Frontend

Command: `npm test` (runs `vitest run --fileParallelism=false`)

Result: **16 test files passed, 77 tests passed.**

`frontend/src/test/Phase7TaskManagement.test.tsx` covers:

- critical priority display and filter option;
- priority, unassigned and creator filters;
- priority sorting and direction;
- search debounce;
- no Labels references in the Tasks page, task creation form, task editing form, Task Details, and CSS;
- checklist progress, dependency display, comments and history in Task Details;
- checklist toggle/add, dependency add, comment add and priority edit calls;
- Viewer read-only controls;
- workspace switching and task query scoping;
- comment immediate add, loading state, duplicate-submit prevention, input clearing, and failed-add rollback with error message;
- comment immediate edit and delete, with reconciliation and no full-page reload;
- Task Details two-column structure: left column has Description, Checklist, Comments; right column has Task Details, Dependencies, Task History;
- responsive CSS rules: two-column desktop grid, `960px` single-column stacking with logical card order, and absence of removed label CSS classes.

### Build and type checks

- `npm run build` (`tsc -b && vite build`) — passed; Vite built 1649 modules and produced `dist/index.html`, CSS and JS bundle.
- `npx tsc --noEmit` — exit code 0.

### Migration

- Temporary SQLite database: upgrade to `c8f3a1d6e4b2`, verify label tables absent, downgrade one revision, verify label tables recreated, upgrade again — all passed. Final head is `c8f3a1d6e4b2`.

---

## 18. Known Limitations

- **Removed member assignments are not auto-cleared.** They remain stored but are marked as removed in responses/UI, and task emails/notifications skip them. Auto-unassignment needs explicit policy approval.
- **No Brevo daily quota enforcement.** The 300/day limit is not tracked by a persisted application counter. No emails are silently discarded; quota handling should be added before adding many new email triggers.
- **No email for new activities.** Comments, priority changes, due-date changes, checklist updates, dependency completion and task reopening are in-app only, per the suggested default.
- **Task creation still allows `blocked` as an initial status.** Only `completed` is rejected on create, to preserve existing tests and behaviour. New-task UI offers only To Do and In Progress.
- **No standalone task archive or restore endpoint.** Archive/restore remains parent project/event cascade; new data survives that cascade. Task list still hides archived tasks; Owner can open archived tasks directly.
- **Due Today timezone support relies on a client-supplied offset.** Server storage and overdue checks remain UTC. Tasks still do not store a per-task timezone.
- **Comments are plain text and paginated.** No replies, mentions, rich text or attachments. The list moves to the newest page after adding when the user is not already on it.
- **Checklists are simple items, not assignable subtasks.** They do not affect project/event progress percentages or task status.
- **Dependencies only block completion.** They do not auto-change status to `blocked`, to keep the existing four-status workflow.
- **Files attachments are not implemented.** No storage provider or attachment table exists.
- **Label removal migration drops label data.** Upgrade is not reversible for data; downgrade only recreates empty tables.
- **Full frontend suite runs sequentially.** `frontend/package.json` uses `--fileParallelism=false` because parallel jsdom workers caused timeouts on this machine. No test logic was weakened.
- **No browser/visual verification was done.** Layout and responsiveness were checked by DOM structure tests, CSS rule assertions, typecheck and production build only. A manual browser check at desktop and mobile sizes is still recommended.
- **Existing unrelated warning:** Starlette TestClient deprecation warning remains in backend test output.

---

## 19. Git Operations

- A local feature branch, `feature/phase-7-advanced-task-management`, was created from the latest fetched `origin/DEV` as requested earlier.
- No commits, pushes, pull requests, merges or deployments were performed.
- Pre-existing untracked files were left untouched.
