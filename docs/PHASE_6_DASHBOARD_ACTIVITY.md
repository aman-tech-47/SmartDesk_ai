# Phase 6 — Dashboard & Activity Feed

## Scope

This document describes the Phase 6 improvements to the existing Zuno Dashboard and Activity pages. The work was done on the local branch `feature/phase-6-dashboard-activity`, created from the latest `DEV` branch. No Git commit, push, pull request, merge, or deployment was performed.

## Existing functionality reused

- Existing `DashboardPage`, `AuditHistoryPage`, workspace/auth/permission contexts, and Zuno design tokens/components.
- Existing `GET /api/v1/dashboard/summary` and `GET /api/v1/audit` endpoints and response contracts (new fields are additive/optional where possible).
- Existing `AuditLog` model and `audit_service` logging infrastructure. No second audit system was added.
- Existing task-based progress calculations for projects and events.
- Existing Reports page and its detailed reporting/CSV export area. Reports were not duplicated on the Dashboard.
- Existing notification and email behavior was not rebuilt or changed.
- Existing workspace RBAC capability matrix was preserved.

## Critical bugs fixed

### Activity authorization

- Authorization filtering is enforced on the backend in `audit_service.list_audit_logs`.
- Viewers cannot see `note` entity activity or Note summaries/details.
- Non-owners (Admin, Member, Viewer) cannot see archived Project or Event activity, archived action records (`project.archived`, `event.archived`), or activity records whose referenced Project, Event, or Task is currently archived.
- Activity remains accessible to Viewers as a read-only page.
- Invitation audit summaries do not expose invitee email addresses.
- Each audit row now includes `resource_available`, calculated from backend visibility rules. The frontend also checks capability/owner rules before creating a resource link, so inaccessible resources are not exposed through navigation.
- Cross-workspace audit and dashboard access continues to require workspace membership and returns `403` for non-members.

### Workspace switching / stale responses

- Dashboard clears the previous workspace summary, error, and My Work tab immediately on workspace change.
- Dashboard uses a request sequence guard so an older workspace response or error cannot overwrite the current workspace.
- Activity clears the previous data/error, resets filters and page on workspace change, and uses sequence guards for both audit requests and member-list requests.
- Loading and error state updates are also guarded by the request sequence.

### Project and Event progress accuracy

- Archived tasks are excluded from active project progress and event preparation/readiness counts.
- Counts are recalculated from non-archived tasks for task stats maps and project/event detail responses.
- Existing archive and restore behavior is preserved; restoring a parent Project or Event makes its tasks count again.
- No separate/manual progress system was introduced.

## Dashboard improvements

- Overview cards now show: To Do, In Progress, Completed, Overdue, Blocked, Workspace Members, Active Projects, and Upcoming Events. All values come from the active workspace summary.
- New **My Work** section with tabs:
  - Assigned to me
  - Created by me
  - Overdue
  - Due soon
  - Recently completed
- Created-by-me excludes tasks assigned to the same user to avoid creator/assignee duplicates.
- My Work tasks show title, status, priority, due date, assignee where relevant, and linked project. Tasks link to `/app/tasks/:id`.
- Empty states exist for each My Work tab and each dashboard panel.
- Upcoming Deadlines now separates **Overdue** and **Upcoming** tasks and shows title, due date, priority, assignee, project link, and task link.
- Active Projects show name, description, status, completion progress, `completed/total active tasks`, and deadline. Progress excludes archived tasks.
- Upcoming Events show title, timezone-aware date/time, location/URL, preparation task progress (`completed/total prep tasks` and readiness percent), and event link.
- Dashboard date filter supports **Today**, **This week**, **This month**, and **All time**. It applies to deadline/event windows on the existing summary API through a `range` parameter. Legacy `range_days` remains supported.
- Recent Activity reuses the existing audit list with the same visibility rules and safe resource links.

## Activity Feed improvements

- Timeline-style presentation grouped into **Today**, **Yesterday**, and **Earlier**.
- Each activity shows actor name/avatar initials, action label, summary/resource name, category badge, date/time, and details when present.
- Activity categories map existing entity types and actions for Tasks, Projects, Events, Notes, and Workspace (including user and invitation entities).
- Server-side filters: activity type/category, actor/user, from date, and to date (inclusive UTC calendar dates). A **Reset Filters** action clears all filters and returns to page 1.
- Server-side pagination is preserved. Page navigation keeps active filters. Duplicate IDs in a response are ignored defensively.
- Loading, empty, filtered-empty, and error states were kept/improved.
- Resource links are created only when `resource_available` is true and the current frontend permissions allow viewing that resource type. Archived project/event records do not link for non-owners; notes do not link for Viewers or deleted notes.

## Missing audit records addressed

Using the existing audit logging infrastructure, the following genuine gaps were filled after successful operations:

- Task assigned (including initial assignment on create), reassigned, completed, and reopened. `task.status_changed` remains for other status transitions.
- Project member added and removed.
- Event participant added and removed. The existing generic `event.updated` record is kept for compatibility when participants change, alongside specific participant records.
- Workspace member invited (summary avoids exposing the email address).
- Workspace role changed (summary includes the target member name and old/new role).
- Existing task created/updated/deleted, project created/updated/archived/restored, event created/archived/restored, note created/updated/deleted, workspace member joined/removed, and ownership transfer records are preserved.

Records use the authenticated actor, active workspace, resource identifier/type, and are added after validation and successful database work. Failed operations do not add audit rows.

## Backend / API changes

### Dashboard

- `GET /api/v1/dashboard/summary` now requires the current user context for authorization-aware data.
- New optional response fields: `overview` (`members`, `active_projects`, `upcoming_events`), `my_work` (`assigned`, `created`, `recently_completed`, `overdue`, `due_soon`), `overdue_deadlines`, and `recent_activity`.
- Query parameter `range`: `today | week | month | all`; existing `range_days` is still accepted.
- Existing `counts`, `upcoming_deadlines`, `active_projects`, and `upcoming_events` fields remain compatible; active project/event task stats exclude archived tasks.

### Activity

- `GET /api/v1/audit` adds optional query parameters: `category`, `actor_id`, `from_date`, `to_date`.
- Validate category and date range (invalid values return `422`).
- Additive `resource_available` boolean on audit items.
- Pagination format remains `items`, `total`, `page`, `page_size`, `total_pages`.
- Activity queries use SQLAlchemy filtering and batched resource-availability lookups rather than N+1 per-row queries.

## Frontend changes

- Rewrote `DashboardPage` to use the extended summary in one request, with workspace-switch guards, My Work tabs, overview cards, deadline groups, enhanced project/event cards, recent activity links, and date range control.
- Rewrote `AuditHistoryPage` with timeline grouping, type/user/date filters, Reset Filters, server pagination, workspace-switch guards, deduplication, and safe links.
- Added `auditHelpers.ts` for category/action labels, date grouping, initials, and authorization-aware resource routing.
- Extended frontend API types and `dashboardApi` / `auditApi` query parameters.
- Extended `global.css` with Phase 6 styles reusing existing Zuno tokens and responsive breakpoints.
- Updated one existing Dashboard test query (`ProjectsAndEvents.test.tsx`) to target the Active Projects section heading because the new overview card also has an "Active Projects" label.

## RBAC considerations

- Existing workspace roles and capabilities were not changed.
- Owner: full dashboard/activity visibility, including Notes and archived resources, and existing management controls.
- Admin/Member: existing permissions preserved. Admin/Member do not see archived Project/Event/Task activity.
- Member: My Work shows tasks related to the member; existing task visibility remains backend-enforced.
- Viewer: read-only Dashboard and Activity access, no Notes in activity, no archived-resource activity, no task-management actions, and no create buttons on Dashboard.
- Backend enforces workspace membership and visibility; frontend checks are an additional UX guard only.
- Cross-workspace dashboard and activity access is denied.

## Database changes / migrations

No database migrations were added. The existing schema is sufficient:

- Recent completion uses the existing `Task.updated_at` value because no `completed_at` column exists and a migration was not justified.
- Audit details continue to use the existing `AuditLog` summary/details fields; no structured metadata column was added.
- No new audit logging system or progress field was added.

## Tests executed and results

Environment: Windows, backend test runner from `backend`, frontend from `frontend`.

- New backend tests: `backend/app/tests/test_phase6_dashboard_activity.py` (3 tests) — **passed**.
  - Dashboard overview/My Work/date ranges/workspace isolation/Viewer read-only.
  - Activity visibility, Viewer restrictions, filters, pagination, resource availability, cross-workspace denial.
  - Archived-task progress accuracy, archive/restore behavior, and missing audit records.
- Full backend suite: `/c/Users/amank/Documents/SmartDesk_ai/.venv/Scripts/python.exe -m pytest -q --tb=short` — **56 passed, 1 warning** (Starlette `httpx` deprecation warning).
- New frontend tests: `frontend/src/test/Phase6DashboardActivity.test.tsx` (6 tests) — **passed**.
  - Dashboard rendering, My Work tabs, deadlines/projects/events/recent activity, date range.
  - Empty/error states and Viewer read-only UI.
  - Dashboard stale-response prevention on workspace switch.
  - Activity timeline groups, filters, reset, pagination with filters, duplicate suppression.
  - Viewer Activity read-only and resource navigation permissions.
  - Activity filter reset and stale-response prevention on workspace switch.
- Full frontend suite: `npm test -- --reporter=dot --maxWorkers=2 --minWorkers=1` — **14 test files passed, 66 tests passed**.
  - Note: the existing `Phase5FinishPolish.test.tsx` logs a jsdom “Not implemented: navigation” warning to stderr during CSV/global search navigation; the test still passes.
- TypeScript check: run as part of `npm run build` (`tsc -b && vite build`) — **passed**.
- Production frontend build: `npm run build` — **passed** (Vite build completed; CSS and JS bundles produced).
- `git diff --check` — **passed** (only line-ending warnings, no whitespace errors).

## Known limitations

- “Recently completed” uses `Task.updated_at` as a proxy because the schema has no `completed_at` column. Edits after completion can refresh that proxy timestamp. A future migration would be needed for exact completion timestamps.
- Activity date filters and Dashboard range boundaries use UTC calendar dates/today as implemented on the backend; users in other time zones may see day-boundary differences.
- Non-owner archived resource activity is excluded entirely rather than shown with redacted names, to avoid leaking archived resource details.
- The UI was verified through automated component tests and the production build, not through a live browser visual review. Visual spacing/responsiveness should be checked manually in the running app.
- No Git commit, push, PR, merge, or deployment was performed; those remain for the user to handle.
