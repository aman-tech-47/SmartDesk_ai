# Phase 5 – Notification Reliability and RBAC Improvements

Branch: `feature/phase-5-notification-improvements`

## Problems Identified

The notification audit confirmed these issues:

- Scheduled and direct notification emails could reach removed workspace members because recipient checks only looked at `User.is_active`.
- A Member assigned to a task could be demoted to Viewer and still receive task reminder or task completion emails.
- Several direct email triggers had no idempotency key, so the outbox could not reliably deduplicate the same logical event.
- The app shell polled notifications while the browser tab was hidden.
- An in-flight notification request could overwrite state after an account switch or block the new user's first fetch.
- Repeated notification polling failures were silently ignored.

## Changes Implemented

### Shared Email Recipient Authorization

Added `authorized_email_recipient_ids()` in `backend/app/services/notification_service.py`.

For normal workspace emails, the helper requires:

1. The user exists and is active.
2. The user is currently a member of the workspace.
3. For task notification emails, the current role is not Viewer.

`allow_non_member=True` is used only for membership-removal notifications so the removed user still gets the removal email.

Applied the helper to:

- Direct task assignment, reassignment, and completion emails.
- Direct project assignment, update, and completion emails.
- Direct event invitation, update, and cancellation emails.
- Workspace invitation accepted and member added emails.
- Scheduled task, project, and event reminder emails.

Invitation emails sent to non-members are unchanged. Membership-removal emails still go to the removed active user. Existing SMTP, Brevo, outbox, worker, retry, preference, template, and event-archive cancellation behavior were not replaced.

### Viewer Task Email Restriction

Task emails require the recipient to be an active workspace member whose current role is not Viewer. This applies to:

- Task assignment and reassignment emails.
- Task completion emails.
- Task due-soon and overdue reminder emails.

This check also covers old task assignments where the user was later demoted to Viewer. Existing task assignments are not deleted, and the role policy is unchanged.

Viewers still receive event emails and workspace-related notifications allowed by Phase 4.5.

### Email Idempotency

Added stable idempotency keys to direct triggers that had none:

- Task assigned: `task-assigned:{task_id}:{user_id}`
- Task reassigned or reassigned on an update: `task-assigned:{task_id}:{state_key}:{user_id}`
- Task completed: `task-completed:{task_id}:{state_key}:{user_id}`
- Project assigned: `project-assigned:{project_id}:{user_id}`
- Project member added on update: `project-assigned:{project_id}:{state_key}:{user_id}`
- Project updated: `project-updated:{project_id}:{state_key}:{user_id}`
- Project completed: `project-completed:{project_id}:{state_key}:{user_id}`
- Event invitation: `event-invitation:{event_id}:{user_id}`
- Event participant added on update: `event-invitation:{event_id}:{state_key}:{user_id}`
- Event updated: `event-updated:{event_id}:{state_key}:{user_id}`
- Workspace member removed: `workspace-member-removed:{membership_id}:{user_id}`

Existing keys for reminders, invitations, membership removal in-app dedupe, and event cancellation were preserved. Keys are deterministic and use the logical entity plus the prior state timestamp where repeated updates can occur. The existing outbox unique constraint and retry behavior remain unchanged.

### Frontend Polling Improvements

In `frontend/src/components/layout/AppShell.tsx`:

- Periodic polling skips fetches while `document.visibilityState` is `"hidden"`.
- Focus and visibility changes refresh notifications only when the tab is visible.
- The 20-second visible polling interval is preserved.
- A request generation counter resets notification state when the authenticated user changes.
- Responses from a previous user generation are ignored.
- A new user's first fetch is not blocked by an older in-flight request.
- Logout clears notification state and stops polling.
- Repeated polling failures (two or more) show a small retry message in the notification dropdown.
- A successful poll clears the error state and failure count.
- Unread badge and toast behavior are preserved.
- The full Notifications page was not changed.

### Regression Tests

Backend: `backend/app/tests/test_phase5_notifications.py`

- Active members get permitted emails.
- Removed members do not get project, event, or scheduled task emails.
- Inactive users do not get workspace-related emails.
- Membership-removal email still works.
- Workspace invitation emails to non-members still work.
- A Viewer with an old task assignment gets no task reminder or completion emails.
- A Viewer still gets event invitation, event reminder, and workspace notification behavior.
- Direct email triggers have stable idempotency keys; duplicate enqueue with the same key is rejected.
- Different legitimate updates create distinct keys and emails.

Frontend: `frontend/src/test/Phase5NotificationPolling.test.tsx`

- Polling pauses while hidden and skips hidden focus events.
- Visibility change refreshes and resumes 20-second polling.
- Focus refresh still works while visible.
- Account switching ignores stale previous-user responses and does not block the new user's first fetch.
- Logout stops polling and clears old notification state.
- One transient failure stays quiet; repeated failures show a retry state; retry clears it on success.
- Badge and notification list refresh remain functional.

## Database and Migration Details

No database schema change or migration was made. Existing `email_logs.idempotency_key` is reused.

## Tests Performed

- Backend new Phase 5 tests: `3 passed`.
- Full backend suite (`pytest -q` from `backend`): `56 passed, 1 warning`.
- Frontend new polling tests: `4 passed`.
- Full frontend suite (`npm test -- --reporter=dot --maxWorkers=2 --minWorkers=1`): `14 passed` files, `64 passed` tests. The default parallel worker run hit environment timeouts; the same failing files passed alone and with 2 workers.
- Frontend production build (`npm run build`): passed (`tsc -b && vite build`).
- No live SMTP/Brevo delivery, running background worker, PostgreSQL/Neon database, or browser end-to-end session was tested. Tests use SQLite, the in-memory email provider, and mocked frontend APIs.

## Remaining Limitations

- Frontend polling tests use mocked notification APIs and simulated document visibility.
- The backend authorization helper runs per trigger or reminder batch during email selection. It assumes the workspace membership state at enqueue time; if a user is removed after an email is queued but before the worker sends it, the message already in the outbox is not cancelled.
- There is no in-app notification category filter or in-app notification preference UI. This was intentionally not added in this phase.
- WebSockets and push notifications remain out of scope.
- Existing event archive still triggers the existing cancellation notification and email, as required.

## Git and Deployment

- Branch: `feature/phase-5-notification-improvements`
- No commit, push, pull request, merge, or deployment was performed.
- No change was made to `main`.
- Local and remote `DEV` do not contain the Phase 4.5 commit (`docs/PHASE_4_5_RBAC_LIFECYCLE.md` is only on `feature/workspace-rbac-lifecycle` / current head). The new branch was created from the current Phase 4.5 head so the Phase 5 work builds on the audited code. The user can rebase onto updated `DEV` if Phase 4.5 is merged first.
