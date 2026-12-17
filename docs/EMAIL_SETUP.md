# SmartDesk — Complete Email System Plan (`feature/email-system` & `feature/brevo-email-provider`)

This document defines the architecture, database migrations, security rules, notification triggers, frontend flows, and provider support for the centralized email notification system (originally built on `feature/email-system` from `DEV` at `6204bd0`, extended with Brevo HTTPS support on `feature/brevo-email-provider`).

---

## 1. Confirmed Architectural Decisions

1. **Unverified User Registration & Login (Option A)**:
   * `POST /api/v1/auth/register` creates the user with `is_email_verified = False`, generates a single-use cryptographically random verification token (SHA-256 hashed in DB, 30-minute expiry), queues the verification email, and returns registration status **without issuing access or refresh tokens**.
   * `POST /api/v1/auth/login` rejects unverified users with `403 Forbidden` (`"Email verification required"`).
   * Frontend displays a verification-required view with **Resend Verification Email** support.
   * All protected backend endpoints enforce `is_email_verified = True` so unverified users cannot bypass restrictions via direct API calls.
2. **Existing Users Migration**:
   * Existing `users` rows created before the migration are backfilled as `is_email_verified = True`.
   * Newly registered users start with `is_email_verified = False`.
3. **Email Log Access**:
   * Email delivery logs (`email_logs`) remain strictly internal for application operations, retries, and debugging — **no public or user-facing API endpoint** is exposed.
4. **Event Cancellation on Hard Delete**:
   * Preserve existing `DELETE /api/v1/events/{event_id}` behavior (no new event status column).
   * Before deleting the event, capture event metadata and relevant participants' info into the transactional email outbox so `send_event_cancelled_email` delivers reliably after deletion without duplicates.
5. **Notification Recipients & Reminder Windows**:
   * **Reminder lead times (configurable via settings)**:
     * Task deadline reminder: **1 hour** before `due_date`.
     * Project deadline reminder: **24 hours** before target/due date.
     * Event reminder: **1 hour** before `starts_at`.
     * Overdue task notification: sent **once** when a task first passes `due_date` (no repeated overdue alerts for the same task).
   * **Recipient rules (deduplicated per user/event)**:
     * *Invitation accepted*: notify the inviter (`invited_by_id`).
     * *Member added*: notify workspace owners and admins, excluding the inviter and avoiding duplicate emails.
     * *Task completed*: notify task creator (`created_by_id`) and assignee (`assignee_id`), excluding the actor who completed the task, deduplicated.
     * *Project completed*: notify project creator (`created_by_id`) and workspace owners/admins, excluding the actor who completed the project, deduplicated.
6. **Gmail SMTP Verification & Test Safety**:
   * Initial provider uses **Gmail SMTP** (`smtp.gmail.com:587`, STARTTLS) behind a provider-independent `EmailProvider` abstraction.
   * Automated pytest & Vitest suites always mock SMTP and never send real emails.
   * Local `backend/.env` (untracked/gitignored) is used for one manual real Gmail SMTP test in Phase 3; never commit secrets.

---

## 2. Environment Variables (`backend/.env.example` & `config.py`)

```env
EMAIL_ENABLED=false
EMAIL_PROVIDER=smtp
BREVO_API_KEY=

SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USERNAME=
SMTP_PASSWORD=
SMTP_FROM_EMAIL=
SMTP_FROM_NAME=Workspace Notifications
SMTP_USE_TLS=true
SMTP_TIMEOUT_SECONDS=10
FRONTEND_URL=http://localhost:5173

EMAIL_VERIFICATION_EXPIRE_MINUTES=30
PASSWORD_RESET_EXPIRE_MINUTES=30
TASK_REMINDER_MINUTES=60
PROJECT_REMINDER_HOURS=24
EVENT_REMINDER_MINUTES=60
EMAIL_WORKER_POLL_SECONDS=15
EMAIL_MAX_ATTEMPTS=5
```

---

## 3. Centralized Architecture

* **Provider Abstraction** (`backend/app/services/email/provider.py`):
  * `EmailMessagePayload` dataclass + `EmailProvider` interface (`send(payload)`).
  * `SmtpEmailProvider` (`EMAIL_PROVIDER=smtp`, default): stdlib `smtplib.SMTP` with `starttls()`, timeout, header-injection validation, clean error classification (`TransientEmailError` vs `PermanentEmailError`).
  * `BrevoEmailProvider` (`EMAIL_PROVIDER=brevo`): HTTPS API provider using `POST https://api.brevo.com/v3/smtp/email` via `httpx` (port `443`, bypassing Render Free tier blocks on outbound SMTP ports `25`/`465`/`587`), reusing `SMTP_FROM_EMAIL` (or `SMTP_USERNAME` fallback), `SMTP_FROM_NAME`, and `SMTP_TIMEOUT_SECONDS`, with safe diagnostic logging and retry classification (`429`/`5xx`/network timeouts -> `TransientEmailError`; `401`/`403`/other `4xx` -> `PermanentEmailError`).
  * `InMemoryEmailProvider` / test double for automated tests.
* **Templates** (`backend/app/services/email/templates.py`):
  * Shared responsive HTML base layout + plain-text wrapper; HTML-escaped dynamic fields; zero hardcoded app branding (`from_name` / neutral wording).
  * Separate render functions for all 21 supported notifications (excluding New-login alerts, Email-address-changed, Ownership-transfer, Task-comment mentions, Daily/Weekly summaries, Report-ready, Workspace announcements).
* **Centralized Email Service** (`backend/app/services/email/service.py`):
  * Single entry point for all modules (`send_verification_email`, `send_welcome_email`, `send_password_reset_email`, `send_password_changed_email`, workspace/task/project/calendar emails).
  * Checks `user_email_preferences` for non-security categories; security emails always bypass opt-out.
  * Writes to PostgreSQL/SQLite `email_logs` outbox so business transactions never fail or roll back on transient SMTP issues.
* **Outbox Worker & Reminder Scheduler** (`backend/app/services/email/worker.py`, `scheduler.py`):
  * Integrated safely with FastAPI `lifespan` (and callable standalone CLI `python -m app.services.email.worker`) with atomic claiming, exponential backoff retry, max attempts, and duplicate prevention via `idempotency_key` + `reminder_dispatches`.

---

## 4. Database Schema & Migrations

1. **`users` update**: `is_email_verified` (`Boolean`, existing rows backfilled to `True`, server/model default `False` for new registrations), `email_verified_at` (`DateTime(timezone=True)`, nullable).
2. **`auth_action_tokens`**: single-use hashed tokens (`token_hash` SHA-256, `purpose` [`email_verification` | `password_reset`], `user_id`, `expires_at`, `used_at`, `invalidated_at`, `created_at`).
3. **`email_logs`**: outbox queue + delivery audit (`id`, `recipient`, `subject`, `email_type`, `html_body`, `text_body`, `status` [`pending` | `processing` | `sent` | `failed`], `attempts`, `max_attempts`, `next_retry_at`, `locked_at`, `error_message`, `idempotency_key` unique nullable, `created_at`, `sent_at`). Note: verification/reset emails never log raw tokens in `error_message` or metadata logs, and old bodies can be scrubbed or safely kept internal with zero public API exposure.
4. **`user_email_preferences`**: `user_id` (unique FK), `workspace_emails`, `task_emails`, `project_emails`, `calendar_emails` (all `True` by default), `updated_at`.
5. **`reminder_dispatches`**: `entity_type`, `entity_id`, `reminder_kind` (`task_due_soon`, `task_overdue`, `project_due_soon`, `event_starting_soon`), `target_timestamp`, `sent_at` — unique constraint per `(entity_type, entity_id, reminder_kind, target_timestamp)` so rescheduled deadlines send a fresh reminder once while unchanged deadlines never re-fire.

---

## 5. 20-Phase Execution Roadmap

| Phase | Scope | Key Verification |
|---|---|---|
| 1 | Inspect & branch (`feature/email-system`), create `docs/EMAIL_SETUP.md` | Clean branch & plan committed |
| 2 | Gmail SMTP config (`config.py`, `.env.example`, startup safe defaults) | Config unit tests pass |
| 3 | Standalone Gmail SMTP smoke test with local `backend/.env` | 1 real test email verified (no secrets committed) |
| 4 | Centralized email provider (`EmailProvider`, `SmtpEmailProvider`) & service | Mocked SMTP unit tests (valid, missing config, timeout, failure) |
| 5 | Shared responsive HTML base layout + plain-text templates | Template rendering & escaping tests |
| 6 | Email verification backend (migration, register, verify, resend, rate limit) | Token hash, 30m TTL, single-use, reuse/invalidation tests |
| 7 | Email verification frontend (`/verify-email`, register confirmation, unverified login screen) | Frontend Vitest flow tests |
| 8 | Unverified account restrictions in backend (`get_current_user` / verified guard) & existing test fixtures updated cleanly | Protected API rejection tests + all existing tests pass |
| 9 | Welcome email triggered upon verification | Triggered once on verification test |
| 10 | Password reset backend + frontend (`/forgot-password`, `/reset-password`) & password-changed security email | Reset flow, token expiry/reuse, session revocation tests |
| 11 | Database-backed `email_logs` outbox model & internal audit tracking | Log creation & status transitions tested |
| 12 & 19 | Background email outbox worker, retry with exponential backoff, duplicate guard | Worker recovery, retry, backoff, outage resilience tests |
| 13 | Workspace email triggers (invitation, accepted, member added, removed) | Recipient deduplication & trigger tests |
| 14 | Task email triggers (assigned, reassigned, completed) | Actor exclusion & deduplication tests |
| 15 | Project email triggers (member added, important update, completed) | Diff check, actor exclusion & admin recipient tests |
| 16 | Calendar/event email triggers (invited, updated, cancelled-before-delete) | Outbox preservation on hard delete tests |
| 17 | User email preferences backend API + Settings UI (`SettingsPage.tsx`) | Opt-out skips optional mail; security mail stays enabled |
| 18 | Scheduled reminders (task 1h, task overdue once, project 24h, event 1h) | Time-window, reschedule, deleted-item & duplicate prevention tests |
| 20 | Full regression run (`pytest -v`, `npm test`, `npm run build`), secret audit, PR to `DEV` | Zero test failures, clean diff |
