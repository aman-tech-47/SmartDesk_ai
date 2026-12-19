# Phase 4.5 – Workspace RBAC and Resource Lifecycle Refinement

Branch: `feature/workspace-rbac-lifecycle`

This document records the Phase 4.5 implementation. All changes are local and uncommitted. No commit, push, merge, Production change, or unrelated file change was made.

## Scope

- Enforced workspace-scoped permissions on the backend and mirrored them in the frontend.
- Refined task, project, event, note, notification, archive, and audit behavior.
- Added archive and restore for projects and events with cascading task archive/restore.
- Added workspace audit history with API and a read-only Activity page for all four roles.
- Improved in-app notification polling and toast behavior without WebSockets.
- Preserved existing email notification behavior and tests.

## Role Rules Implemented

| Action | Owner | Admin | Member | Viewer |
|---|---|---|---|---|
| Create task | Yes | Yes | Yes | No |
| View task | Yes | Yes | Yes | Yes |
| Edit task details | Yes | Yes | Own task only | No |
| Change task status | Yes | Yes | Own task or assigned task | No |
| Reassign task | Yes | Yes | Own task only | No |
| Delete task | No | No | No | No |
| Create project | Yes | No | No | No |
| Edit project details | Yes | No | No | No |
| Manage project members/status | Yes | Yes | No | No |
| Archive/restore/view archived project | Yes | No | No | No |
| Create event | Yes | No | No | No |
| Edit event details | Yes | No | No | No |
| Manage event participants | Yes | Yes | No | No |
| Archive/restore/view archived event | Yes | No | No | No |
| View active events | Yes | Yes | Yes | Yes |
| Create/view notes | Yes | Yes | Yes | No |
| Edit/delete note | Creator only | Creator only | Creator only | No |
| View audit history | Yes | Yes | Yes | Yes |
| Delete workspace | Yes | No | No | No |

Task status transitions:

- `todo -> in_progress`
- `in_progress -> blocked | completed`
- `blocked -> in_progress`
- `completed -> todo`
- Same status is accepted (no change).
- Direct `todo -> completed` and `blocked -> completed` are rejected with `422`.

Reopening a completed task is allowed for the task creator, current assignee, Owner, and Admin.

## Backend Changes

- `backend/app/core/permissions.py`: fine-grained capabilities for tasks, projects, events, notes, and audit.
- `backend/app/models/{task,project,event}.py`: added `archived_at` lifecycle marker without adding a task status.
- `backend/app/models/audit_log.py`, `backend/app/schemas/audit.py`, `backend/app/services/audit_service.py`, `backend/app/api/v1/routers/audit.py`: audit model, schemas, service, and read-only `GET /api/v1/audit` endpoint.
- `backend/app/services/task_service.py`: per-task permission checks, status transition validation, no deletion for any role, Viewer assignee rejection, archived task handling, audit records, and preserved notifications/emails.
- `backend/app/services/project_service.py`: Owner-only create/edit/archive/restore/archived visibility, Admin member/status management, delete returns `403`, transactional archive cascade and restore, audit records.
- `backend/app/services/event_service.py`: Owner-only create/edit/archive/restore/archived visibility, Admin participant management, delete returns `403`, transactional archive cascade/restore, audit records, preserved invitation/update emails, and `event_cancelled` in-app/email behavior on archive.
- `backend/app/services/note_service.py`: Viewer blocked from notes; only the creator edits or deletes a note; audit records.
- `backend/app/services/workspace_service.py`: audit records for join, role change, removal, and ownership transfer.
- `backend/app/services/notification_service.py`: task notification types skip Viewer recipients; event and workspace notifications still reach Viewer.
- Calendar, dashboard, reports, search, and email scheduler exclude archived resources; search hides notes from Viewer.
- Cross-workspace access remains denied and uses not-found/forbidden responses without leaking resource existence.

## Frontend Changes

- `frontend/src/app/permissions.ts`: centralized Phase 4.5 capability matrix, task transition helpers, assignee/note/project/event/archive helpers, and audit view permission.
- `frontend/src/types/api.ts` and `frontend/src/services/{projectApi,eventApi,auditApi}.ts`: archive/restore APIs and audit API.
- `frontend/src/features/audit/AuditHistoryPage.tsx`: read-only Activity page for Owner, Admin, Member, and Viewer.
- `frontend/src/components/layout/AppShell.tsx`:
  - Role-aware Create menu and navigation (Notes hidden for Viewer; Activity shown for all roles).
  - Notification auto-fetch after login, 20-second polling, focus/visibility refresh, unread badge update without opening the bell, one toast per new notification, deduplication, and read state preserved.
- `frontend/src/app/App.tsx`: added `/app/audit` route.
- Task screens: assignee filter and options refined (Viewer hidden, own name removed from individual options), per-task edit/status controls, status transition options, no delete UI.
- Project and event screens: Owner-only create/edit/archive/restore and archived filters/visibility, Admin manage controls, no delete UI.
- Notes screens: Viewer unavailable state/direct URL guard, creator-only edit/delete controls.
- Dashboard and Calendar quick actions respect fine-grained create permissions.

## Database Migrations

Added `backend/alembic/versions/f7c2a9d4e6b1_workspace_rbac_lifecycle_audit.py` (revises `e1a7c3d9b5f2`):

- Adds nullable `archived_at` and indexes to `tasks`, `projects`, and `events`.
- Backfills `projects.archived_at` from `updated_at` where legacy `status = 'archived'`.
- Creates `audit_logs` with workspace/actor indexes and `ix_audit_logs_workspace_created`.
- Downgrade removes the audit table/indexes and the `archived_at` columns/indexes.

## Audit Actions Recorded

`task.created`, `task.updated`, `task.status_changed`, `task.reassigned`, `project.created`, `project.updated`, `project.archived`, `project.restored`, `event.created`, `event.updated`, `event.archived`, `event.restored`, `workspace.member_joined`, `workspace.role_changed`, `workspace.member_removed`, `workspace.ownership_transferred`, `note.created`, `note.updated`, `note.deleted`.

Audit export permissions were not changed. No new audit export restriction was added.

## Notification and Email Verification

In-app notifications:

- Fetched automatically after login and polled every 20 seconds.
- Unread badge updates without opening the bell.
- New items show a toast once; duplicate polls do not toast again.
- Focus and visibility changes refresh notifications.
- No WebSockets were added.

Viewer rules:

- Viewer receives event notifications and workspace update notifications.
- Viewer is excluded from task assignment, completion, and reminder notification recipients.

Email behavior preserved:

- Existing email templates, recipients, preferences, deduplication, outbox, retry, and scheduler behavior are unchanged.
- Existing email tests pass, including task/project/event triggers.
- Event deletion is prohibited by Phase 4.5; the existing `event_cancelled` email scenario is preserved by sending it on event archive, with idempotency key `event-cancelled:{event_id}:{user}`.

## Tests Added and Updated

Backend:

- Added `backend/app/tests/test_phase45_rbac_lifecycle.py`: four-role permissions, task ownership/assignment/status workflow/no-delete, project/event lifecycle and multi-parent archive/restore, note ownership/Viewer restriction, audit actions, Viewer notification rules, membership revocation, and cross-workspace isolation.
- Updated existing tests for the new deletion, archive, note, and role policies without reducing assertions.

Frontend:

- Added `frontend/src/test/Phase45RbacLifecycle.test.tsx`: assignee filter/options, Viewer filter restriction, Owner archive/restore/filter, Admin manage-only controls, note ownership and Viewer guard, Activity page, notification polling, badge update, toast deduplication, and focus refresh.
- Updated existing frontend tests and fixtures for new fields and removed delete actions.

## Verification Results

- Backend tests: `53 passed` (`pytest -q`).
- Frontend tests: `60 passed` across `13` test files (`npm test`).
- Frontend production build: passed (`npm run build` – `tsc -b && vite build`).
- Temporary SQLite Alembic `upgrade head`, `check`, `downgrade e1a7c3d9b5f2`, `upgrade head`, and `check`: all passed with `No new upgrade operations detected.`
- `git diff --check`: clean (line-ending warnings only).
- No commit or push was made. Current branch: `feature/workspace-rbac-lifecycle`.

## Unresolved Issues and Notes

- The Phase 4.5 task deletion prohibition conflicts with the old `event_cancelled` email test that triggered email on event delete. Policy requires no deletion, so the email is now sent on event archive to preserve the email type and recipients.
- Backend tests use SQLite and mocked/in-memory email providers. PostgreSQL/Neon and live email delivery were not tested here.
- No live browser end-to-end test or live backend integration was run; frontend tests use mocked APIs.
- Unrelated untracked files were preserved and not modified: `ZUNO_REPOSITORY_AUDIT.md`, `docs/screenshots/`, `frontend/.vite/`, `phase4-pr-27.diff`, `rbac-pr-26.diff`.
