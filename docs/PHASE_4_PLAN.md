# SmartDesk — Phase 4 Development Plan (Time & Context: Calendar, Notes, Team Basics, Notifications)

This document defines the implementation plan, agreed policy rules, API contract, backend scope, frontend scope, and verification checklist for **Phase 4 (Time & Context)** of SmartDesk, building on [PHASE_1_SUMMARY.md](./PHASE_1_SUMMARY.md), [PHASE_2_PLAN.md](./PHASE_2_PLAN.md), and [PHASE_3_PLAN.md](./PHASE_3_PLAN.md).

---

## 1. Phase 4 Goal & Scope Boundaries

### Included in Phase 4
* **Calendar (`/app/calendar` + `GET /api/v1/calendar`)**:
  * Combines dated tasks (`due_date` in range) and events (overlapping `[from, to]`) in one endpoint.
  * Month / Week / List view toggles, Previous / Next / Today navigation, date-cell selection with day items + quick-create (`New Task` / `New Event` with date prefilled), and `Open Calendar` link from Event Details.
* **Notes (`/app/notes`, `/app/notes/:noteId` + `/api/v1/notes`)**:
  * `Note` model with optional `project_id` and `event_id` associations (plain-text content for MVP per UI Spec §10).
  * CRUD, search title/content, filter by Project/Event, `+ Create → New Note` in `AppShell`, and `Add Note` button on Event Details.
* **Team Basics (`/app/team`, `/invite/:token`, `/onboarding/workspace` + `/api/v1/workspaces/...`)**:
  * `WorkspaceInvitation` model supporting link-based / email-targeted workspace invitations (`pending`, `accepted`, `revoked`) without requiring external SMTP.
  * Invite member (with pending list & **Copy Invite Link**), accept invitation (via link or onboarding), change member role (owners/admins; protects workspace owner), and remove member (retains past activity/records).
* **In-App Notifications (`/app/notifications` + Topbar Bell + `/api/v1/notifications`)**:
  * `Notification` model (`task_assigned`, `workspace_invite`, etc.).
  * Automatic in-app notifications when a task is assigned to another member or an invitation is created for a registered user.
  * Unread badge and recent list in `AppShell` notification bell, `Mark as Read`, `Mark All as Read`, and `/app/notifications` page.

### Deferred to Phase 5 (Following the "No Dead Controls" Rule)
* **Reports (`/app/reports`)** and optional CSV export → **Phase 5**.
* **Global search results** (`AppShell` search bar) → **Phase 5**.
* **Email / push / WebSocket real-time delivery** → Deferred outside MVP per Backend Guide §10I.
* **Recurring tasks/events** → Deferred outside MVP per UI Spec §10.

---

## 2. Agreed Business & Policy Rules

1. **Calendar Date Range & Timezone Rules**:
   * `GET /api/v1/calendar?workspace_id=...&from=...&to=...` requires `from < to` (`422` otherwise).
   * Tasks are included when `due_date` falls in `[from, to]`; events are included when `starts_at <= to` AND `ends_at >= from`.
   * Both tasks and events are distinguished in the UI using **icons/labels** as well as color.
2. **Notes Policy**:
   * Plain-text `content` with optional `project_id` and/or `event_id` belonging to the same `workspace_id` (`400` otherwise).
   * Deleting a linked Project or Event retains and unlinks its notes (`SET NULL`).
3. **Team Invitation & Membership Policy**:
   * Only workspace `owner` or `admin` can create/revoke invitations, change roles, or remove members (`403` for regular members).
   * Inviting an email that already belongs to the workspace returns `409 Conflict`; creating a second pending invite for the same email/workspace returns `409 Conflict` (or revoking allows re-inviting).
   * Accepting an invitation checks that the signed-in user's normalized email matches `invitation.email` (`403` otherwise) and adds the user to `workspace_members`.
   * Workspace `owner` cannot be removed or demoted via member management. Removing a member deletes only their `workspace_members` row (and clears their `assignee_id` on workspace tasks? No — keep past activity/data intact or unassign cleanly? Retaining tasks/notes created by them satisfies UI Spec §4.15 *"past activity/data remains according to policy"*).
4. **Notification Policy**:
   * Notifications are private to `notification.user_id` (`403` if another user attempts to mark read).
   * Generated synchronously in-app for task assignment (`assignee_id != actor.id`) and workspace invitation when the invited email already has a SmartDesk `User` account.

---

## 3. Agreed API Contract (`/api/v1`)

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/v1/calendar` | Fetch dated tasks and overlapping events for `workspace_id`, `from`, `to` |
| `GET` | `/api/v1/notes` | List paginated notes (`workspace_id`, `search`, `project_id`, `event_id`, `page`, `page_size`) |
| `POST` | `/api/v1/notes` | Create a note (`201 Created`) |
| `GET` | `/api/v1/notes/{note_id}` | Get note details |
| `PATCH` | `/api/v1/notes/{note_id}` | Update note title, content, or linked project/event |
| `DELETE` | `/api/v1/notes/{note_id}` | Delete note (`204 No Content`) |
| `GET` | `/api/v1/workspaces/{workspace_id}/invitations` | List pending invitations (owner/admin) |
| `POST` | `/api/v1/workspaces/{workspace_id}/invitations` | Create workspace invitation (`201 Created`, owner/admin) |
| `DELETE` | `/api/v1/workspaces/{workspace_id}/invitations/{invitation_id}` | Revoke invitation (`204 No Content`, owner/admin) |
| `GET` | `/api/v1/workspaces/invitations/{token}` | Preview invitation workspace name & status (`auth` optional or authenticated) |
| `POST` | `/api/v1/workspaces/invitations/accept` | Accept invitation by `token` for the authenticated user |
| `PATCH` | `/api/v1/workspaces/{workspace_id}/members/{user_id}` | Update member role (`admin` \| `member`, owner/admin) |
| `DELETE` | `/api/v1/workspaces/{workspace_id}/members/{user_id}` | Remove member (`204 No Content`, owner/admin) |
| `GET` | `/api/v1/notifications` | List notifications + `unread_count` (`workspace_id` optional, `unread_only`, `page`, `page_size`) |
| `PATCH` | `/api/v1/notifications/{notification_id}/read` | Mark single notification read |
| `POST` | `/api/v1/notifications/read-all` | Mark all unread notifications read (optional `workspace_id`) |

---

## 4. Verification Checklist Before PR
1. `alembic upgrade head` & `alembic downgrade -1` & `alembic upgrade head`.
2. Backend `pytest -v` (all Phase 1–4 tests passing).
3. Frontend `npm test` and `npm run build` (`tsc -b && vite build`).
4. Merge PR into `DEV` and confirm Render (`alembic upgrade head`) + Vercel deploy.
