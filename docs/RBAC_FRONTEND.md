# RBAC Frontend Implementation

Branch: `feature/frontend-rbac`

This document records the frontend RBAC work completed on this branch. All changes are local and uncommitted. No commit, push, or pull request was created.

## Scope

- Added frontend support for four workspace roles: `owner`, `admin`, `member`, and `viewer`.
- Added a centralized permission matrix and reusable hook.
- Added Viewer as an invitation role.
- Added role-aware controls across workspace, task, project, event, and note screens.
- Added ownership transfer UI.
- Added guards for forms, handlers, and direct URL navigation.
- Preserved backend authority and JWT authentication behavior.

## Role Permission Matrix

| Capability | Owner | Admin | Member | Viewer |
|---|---|---|---|---|
| View workspace | Yes | Yes | Yes | Yes |
| Update workspace settings | Yes | Yes | No | No |
| Invite members | Yes | Yes | No | No |
| Change member roles | Yes | Limited | No | No |
| Remove members | Yes | Limited | No | No |
| Transfer ownership | Yes | No | No | No |
| View tasks | Yes | Yes | Yes | Yes |
| Create tasks | Yes | Yes | Yes | No |
| Edit tasks | Yes | Yes | Yes | No |
| Delete tasks | Yes | Yes | Yes | No |
| View projects | Yes | Yes | Yes | Yes |
| Create projects | Yes | Yes | Yes | No |
| Edit projects | Yes | Yes | Yes | No |
| Delete projects | Yes | Yes | Yes | No |
| View events | Yes | Yes | Yes | Yes |
| Create events | Yes | Yes | Yes | No |
| Edit events | Yes | Yes | Yes | No |
| Delete events | Yes | Yes | Yes | No |
| View notes | Yes | Yes | Yes | Yes |
| Create notes | Yes | Yes | Yes | No |
| Edit notes | Yes | Yes | Yes | No |
| Delete notes | Yes | Yes | Yes | No |

Additional rules:

- Admin cannot change or remove another Admin or the Owner.
- Admin cannot remove themselves.
- Only the Owner can transfer ownership.
- Viewer has read-only access to shared resources.

## Frontend Changes

- `frontend/src/app/permissions.ts`: centralized role definitions, capability matrix, `usePermissions` hook, and target-role checks.
- `frontend/src/components/ui/PermissionNotice.tsx`: shared read-only notice for Viewers.
- `frontend/src/app/WorkspaceContext.tsx`: loads workspaces, supports background refresh without unmounting the active page, updates role after ownership transfer, and refreshes after 403 responses.
- `frontend/src/components/layout/AppShell.tsx`: role-aware navigation and workspace controls.
- `frontend/src/features/team/TeamPage.tsx`: invitation role selection including Viewer, role change and removal controls, Admin restrictions, and ownership transfer modal.
- `frontend/src/features/settings/SettingsPage.tsx`: role-aware workspace settings access.
- `frontend/src/features/tasks/*`, `frontend/src/features/projects/*`, `frontend/src/features/events/*`, `frontend/src/features/notes/*`: role-aware create, edit, delete, assignment, and participant controls, plus direct URL guards.
- `frontend/src/features/dashboard/DashboardPage.tsx` and `frontend/src/features/calendar/CalendarPage.tsx`: permission-aware quick actions.
- `frontend/src/services/workspaceApi.ts`: added ownership transfer client method and Viewer invitation support.
- `frontend/src/types/api.ts`: added Viewer to role and invitation types.

## Permission Architecture

- All UI permissions come from `ROLE_CAPABILITIES` in `frontend/src/app/permissions.ts`.
- The frontend matrix mirrors `backend/app/core/permissions.py`.
- `usePermissions()` provides capability checks and target-role checks.
- Permissions refresh on window focus, after a 403 response, and after ownership transfer.
- Workspace switching keeps permissions aligned with the selected workspace.
- Background workspace reload keeps the active page mounted so success messages are not lost.

## Ownership Transfer

- Only the current Owner sees the transfer control.
- Eligible members are listed in a modal.
- Consequences are explained before confirmation.
- Typed confirmation is required.
- The existing backend ownership transfer endpoint is used.
- Workspace and member data refresh after success.
- The previous Owner becomes an Admin in the UI immediately.

## Resource Handling

- Viewers can open permitted read-only screens but cannot perform write operations.
- Create, edit, delete, assignment, and participant controls are hidden or disabled by role.
- Forms and handlers are guarded in addition to hiding buttons.
- Direct navigation such as `?new=1` is blocked for unauthorized users.
- Backend 403 responses are handled gracefully.

## Testing

Frontend tests: `52 passed`

New tests in `frontend/src/test/FrontendRbacPhase4.test.tsx` (10 tests):

- Owner invites a Viewer and changes member roles including Viewer.
- Owner transfers ownership, refreshes workspace role, and loses owner-only controls.
- Admin cannot manage Owner or another Admin, can manage lower roles, invite Viewer, and use shared resources.
- Member can create, edit, and delete shared resources but cannot manage the workspace.
- Viewer has read-only access to shared resources.
- Direct URL navigation is guarded for unauthorized creation.
- Workspace switching updates permissions.
- Role changes while logged in refresh permissions.
- Ownership transfer while both users are logged in updates permissions.
- Backend 403 responses are handled gracefully.

Backend tests: `52 passed`

## Verification

- `npm test`: passed (`52 passed`)
- `npm run build`: passed (`tsc -b && vite build`)
- `python -m pytest` in `backend/` via root `.venv`: passed (`52 passed`)
- `git diff --check`: passed
- No lint script is configured in `frontend/package.json`

## Known Issues and Remaining Gaps

- No authenticated browser end-to-end test was run.
- Responsive breakpoints were not visually inspected.
- Remote role changes are reflected on focus, after a 403, or after reload, not through realtime updates.
- Live DEV backend integration was not run; tests use mocked APIs.
- Excluded untracked files were left untouched: `ZUNO_REPOSITORY_AUDIT.md`, `docs/screenshots/`, `frontend/.vite/`, and `rbac-pr-26.diff`.

## Phase 5

Phase 5 was not started. Backend notification logic, email behavior, templates, recipients, authentication, and token refresh were not changed.
