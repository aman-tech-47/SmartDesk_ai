# RBAC Backend Implementation

Branch: `feature/rbac-backend`

This document records the RBAC backend work completed on this branch. All changes are local and uncommitted.

## Scope

- Added four workspace roles: `owner`, `admin`, `member`, and `viewer`.
- Centralized permission checks in `backend/app/core/permissions.py`.
- Protected workspace, task, project, event, and note endpoints with workspace membership and capability checks.
- Added deterministic in-app notifications and preserved existing email notification behavior.
- Added concurrency-safe workspace ownership, invitation, and reminder handling.
- Added Alembic migrations with validation and reversible downgrade paths.

## Role Permission Matrix

| Capability | Owner | Admin | Member | Viewer |
|---|---|---|---|---|
| View workspace | Yes | Yes | Yes | Yes |
| Create, edit, delete workspace resources | Yes | Yes | Yes | No |
| Manage workspace settings | Yes | Yes | No | No |
| Invite and revoke invitations | Yes | Yes | No | No |
| Manage members | Yes | Yes | No | No |
| Manage member roles | Yes | Yes | No | No |
| Transfer ownership | Yes | No | No | No |
| Delete workspace | Yes | No | No | No |

Additional rules:

- Only `owner` can transfer ownership or delete a workspace.
- Admin cannot change or remove another Admin or the Owner.
- Owner can manage Admins, Members, and Viewers.
- A workspace must have exactly one Owner.
- Ownership transfer is explicit and does not use normal role updates.

## Backend Changes

- `backend/app/core/permissions.py`: centralized capability definitions and role matrix.
- Workspace endpoints: role enforcement, owner protections, ownership transfer, single-owner index validation, and workspace-first locking.
- Task, project, event, and note endpoints: require workspace membership and the correct read/write capability.
- Viewer write operations return `403`.
- Cross-workspace resource access is denied.
- Invitation creation normalizes email, prevents duplicate pending invitations, and returns `409` on collisions.
- Workspace mutation operations reload the actor membership after acquiring the workspace lock so stale roles cannot authorize requests.
- In-app notification helper supports deterministic deduplication keys and per-recipient failure isolation.
- Reminder scheduler tracks email and in-app completion separately and retries failed channels without duplicate email delivery.

## In-App Notifications

Implemented notification types:

- `task_assigned`
- `task_completed`
- `task_due_soon`
- `task_overdue`
- `workspace_invite`
- `workspace_invite_accepted`
- `workspace_member_joined`
- `workspace_member_removed`
- `workspace_role_changed`
- `workspace_ownership_transferred`
- `project_member_added`
- `project_status_changed`
- `project_completed`
- `project_due_soon`
- `event_participant_added`
- `event_updated`
- `event_cancelled`
- `event_reminder`

Notifications exclude the acting user, inactive users, and removed workspace members. Deduplication prevents repeated notifications for the same event.

## Database Migrations

- `c4e7a2b9d1f3_enforce_single_workspace_owner.py`
  - Validates zero owners, multiple owners, and `workspace.owner_id` mismatches before creating the partial unique index.
  - Aborts with actionable errors instead of silently changing ownership.
  - Downgrade removes the partial unique index.
- `e1a7c3d9b5f2_reminder_state_and_pending_invites.py`
  - Checks for duplicate pending invitations before adding the partial unique index.
  - Adds `email_completed_at` and `notification_completed_at` to reminder dispatches.
  - Backfills existing dispatch rows so old rows do not resend.
  - Downgrade removes the added columns and index.

## Verification

- Backend tests: `52 passed`
- Frontend tests: `42 passed`
- Frontend production build: passed
- Alembic `upgrade head`, `check`, `downgrade 8b2f4c1a9d7e`, re-`upgrade head`, and `check`: passed on a temporary SQLite database
- `git diff --check`: clean

## Email Compatibility

Existing email behavior is preserved:

- Existing recipients are unchanged.
- Existing email categories and templates are unchanged.
- Existing user preferences are unchanged.
- Existing idempotency keys are unchanged.
- Failed in-app delivery does not block email delivery.
- Retried in-app delivery does not enqueue duplicate emails.

## Remaining Limitations

- Concurrency tests use SQLite and the existing SQLite write-lock helper. PostgreSQL and Neon row-lock behavior still needs verification on a separate DEV branch.
- Legacy databases must repair duplicate pending invitations and invalid owner data before applying migrations.
- The owner migration validation abort path was verified by code inspection, not by a dedicated seeded-data migration test.

## PostgreSQL / Neon DEV Verification Plan

1. Create a separate Neon DEV branch or isolated DEV database. Never connect to Production.
2. Run `alembic upgrade head` against the DEV branch.
3. Run `alembic check`.
4. Confirm the owner partial unique index, pending invitation partial unique index, and reminder completion columns exist.
5. Run `alembic downgrade 8b2f4c1a9d7e`, then `alembic upgrade head`, then `alembic check`.
6. Run concurrent invitation and stale-owner/demotion checks against the DEV database before rollout.
