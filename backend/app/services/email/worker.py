from __future__ import annotations

import argparse
import asyncio
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
import logging
import re
from uuid import UUID

from sqlalchemy import and_, or_, select, update
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.db.session import SessionLocal
from app.models.email_log import EmailLog, EmailLogStatus
from app.services.email.provider import (
    BrevoEmailProvider,
    EmailError,
    EmailMessagePayload,
    EmailProvider,
    PermanentEmailError,
    SmtpEmailProvider,
    TransientEmailError,
    get_email_provider,
)

logger = logging.getLogger("smartdesk.email.worker")

SENSITIVE_EMAIL_TYPES = frozenset({"email_verification", "password_reset"})
STALE_LOCK_MINUTES = 5

_wake_event: asyncio.Event | None = None
_wake_loop: asyncio.AbstractEventLoop | None = None
_scheduler_tick: Callable[[Session, Settings], int] | None = None


def register_scheduler_tick(
    callback: Callable[[Session, Settings], int] | None,
) -> None:
    """Register a periodic reminder callback executed by the background worker."""
    global _scheduler_tick
    _scheduler_tick = callback


def bind_worker_wake_event(
    event: asyncio.Event | None,
    loop: asyncio.AbstractEventLoop | None,
) -> None:
    """Bind the FastAPI lifespan asyncio event for immediate outbox wakeups."""
    global _wake_event, _wake_loop
    _wake_event = event
    _wake_loop = loop


def notify_email_worker() -> None:
    """Signal the in-process background worker to drain pending outbox emails."""
    if _wake_event is None or _wake_loop is None:
        return
    try:
        running_loop = asyncio.get_running_loop()
    except RuntimeError:
        running_loop = None

    if running_loop is _wake_loop:
        _wake_event.set()
    else:
        _wake_loop.call_soon_threadsafe(_wake_event.set)


def compute_backoff_seconds(attempts: int) -> int:
    """Exponential retry delay capped at 1 hour (30s, 60s, 120s, 240s, ...)."""
    exponent = max(0, attempts - 1)
    return min(3600, 30 * (2**exponent))


def sanitize_error_message(message: str) -> str:
    """Remove any accidental token query parameters and clamp length."""
    cleaned = re.sub(r"token=[^&\s\"'<>]+", "token=[redacted]", str(message or ""))
    cleaned = " ".join(cleaned.split())
    return cleaned[:500] or "Email delivery failed."


def _redact_sensitive_payload(log_row: EmailLog) -> None:
    if log_row.email_type in SENSITIVE_EMAIL_TYPES:
        log_row.html_body = ""
        log_row.text_body = "[redacted]"


def claim_email_log(
    db: Session,
    log_id: UUID,
    *,
    now: datetime | None = None,
) -> EmailLog | None:
    """Atomically claim a pending or stale-locked outbox row for delivery."""
    current = now or datetime.now(UTC)
    stale_before = current - timedelta(minutes=STALE_LOCK_MINUTES)

    result = db.execute(
        update(EmailLog)
        .where(
            EmailLog.id == log_id,
            or_(
                and_(
                    EmailLog.status == EmailLogStatus.PENDING.value,
                    EmailLog.next_retry_at <= current,
                ),
                and_(
                    EmailLog.status == EmailLogStatus.PROCESSING.value,
                    or_(
                        EmailLog.locked_at.is_(None),
                        EmailLog.locked_at < stale_before,
                    ),
                ),
            ),
        )
        .values(
            status=EmailLogStatus.PROCESSING.value,
            locked_at=current,
            updated_at=current,
        )
        .execution_options(synchronize_session=False)
    )
    if result.rowcount != 1:
        db.rollback()
        return None
    db.commit()
    return db.get(EmailLog, log_id)


def process_email_log(
    db: Session,
    log_id: UUID,
    *,
    provider: EmailProvider | None = None,
    settings: Settings | None = None,
    now: datetime | None = None,
) -> bool:
    """Claim and attempt delivery of one outbox row, recording retry/failure state."""
    current = now or datetime.now(UTC)
    log_row = claim_email_log(db, log_id, now=current)
    if log_row is None:
        return False

    active_settings = settings or get_settings()
    active_provider = provider or get_email_provider(active_settings)

    if not active_settings.EMAIL_ENABLED and isinstance(
        active_provider, (SmtpEmailProvider, BrevoEmailProvider)
    ):
        log_row.attempts += 1
        log_row.status = EmailLogStatus.FAILED.value
        log_row.locked_at = None
        log_row.error_message = "Email delivery is disabled (EMAIL_ENABLED=false)."
        log_row.updated_at = current
        _redact_sensitive_payload(log_row)
        db.add(log_row)
        db.commit()
        return False

    payload = EmailMessagePayload(
        recipient=log_row.recipient,
        subject=log_row.subject,
        html_body=log_row.html_body,
        text_body=log_row.text_body,
        email_type=log_row.email_type,
    )

    try:
        active_provider.send(payload)
    except TransientEmailError as exc:
        attempts = log_row.attempts + 1
        log_row.attempts = attempts
        log_row.locked_at = None
        log_row.error_message = sanitize_error_message(str(exc))
        log_row.updated_at = current
        if attempts >= log_row.max_attempts:
            log_row.status = EmailLogStatus.FAILED.value
            _redact_sensitive_payload(log_row)
        else:
            log_row.status = EmailLogStatus.PENDING.value
            log_row.next_retry_at = current + timedelta(
                seconds=compute_backoff_seconds(attempts)
            )
        db.add(log_row)
        db.commit()
        logger.warning(
            "Transient email failure id=%s type=%s attempts=%s/%s reason=%s",
            log_row.id,
            log_row.email_type,
            attempts,
            log_row.max_attempts,
            log_row.error_message,
        )
        return False
    except (PermanentEmailError, EmailError, Exception) as exc:
        log_row.attempts += 1
        log_row.locked_at = None
        log_row.status = EmailLogStatus.FAILED.value
        log_row.error_message = sanitize_error_message(str(exc))
        log_row.updated_at = current
        _redact_sensitive_payload(log_row)
        db.add(log_row)
        db.commit()
        logger.warning(
            "Permanent email failure id=%s type=%s reason=%s",
            log_row.id,
            log_row.email_type,
            log_row.error_message,
        )
        return False

    log_row.attempts += 1
    log_row.status = EmailLogStatus.SENT.value
    log_row.sent_at = current
    log_row.locked_at = None
    log_row.error_message = None
    log_row.updated_at = current
    _redact_sensitive_payload(log_row)
    db.add(log_row)
    db.commit()
    logger.info("Sent email id=%s type=%s", log_row.id, log_row.email_type)
    return True


def process_pending_emails(
    db: Session,
    *,
    batch_size: int = 25,
    provider: EmailProvider | None = None,
    settings: Settings | None = None,
    now: datetime | None = None,
) -> int:
    """Process due outbox emails in FIFO retry order and return count attempted."""
    current = now or datetime.now(UTC)
    stale_before = current - timedelta(minutes=STALE_LOCK_MINUTES)

    due_ids = db.scalars(
        select(EmailLog.id)
        .where(
            or_(
                and_(
                    EmailLog.status == EmailLogStatus.PENDING.value,
                    EmailLog.next_retry_at <= current,
                ),
                and_(
                    EmailLog.status == EmailLogStatus.PROCESSING.value,
                    or_(
                        EmailLog.locked_at.is_(None),
                        EmailLog.locked_at < stale_before,
                    ),
                ),
            )
        )
        .order_by(EmailLog.next_retry_at.asc(), EmailLog.created_at.asc())
        .limit(batch_size)
    ).all()

    attempted = 0
    for log_id in due_ids:
        attempted += 1
        process_email_log(
            db,
            log_id,
            provider=provider,
            settings=settings,
            now=current,
        )
    return attempted


def run_worker_cycle(settings: Settings | None = None) -> int:
    """Run one reminder-scheduling pass plus outbox dispatch batch."""
    active_settings = settings or get_settings()
    with SessionLocal() as db:
        if _scheduler_tick is not None:
            try:
                _scheduler_tick(db, active_settings)
            except Exception as exc:
                logger.warning("Reminder scheduler tick failed: %s", exc)
        return process_pending_emails(db, settings=active_settings)


async def run_email_worker_loop(stop_event: asyncio.Event) -> None:
    """Background worker loop hosted inside FastAPI lifespan."""
    settings = get_settings()
    loop = asyncio.get_running_loop()
    wake_event = asyncio.Event()
    bind_worker_wake_event(wake_event, loop)

    try:
        while not stop_event.is_set():
            try:
                await asyncio.to_thread(run_worker_cycle, settings)
            except Exception as exc:
                logger.warning("Email worker cycle error: %s", exc)

            wake_event.clear()
            sleep_task = asyncio.create_task(
                asyncio.wait_for(
                    wake_event.wait(),
                    timeout=max(2, settings.EMAIL_WORKER_POLL_SECONDS),
                )
            )
            stop_task = asyncio.create_task(stop_event.wait())
            try:
                done, pending = await asyncio.wait(
                    {sleep_task, stop_task},
                    return_when=asyncio.FIRST_COMPLETED,
                )
                for task in pending:
                    task.cancel()
                for task in done:
                    try:
                        await task
                    except (TimeoutError, asyncio.CancelledError):
                        pass
            except asyncio.CancelledError:
                sleep_task.cancel()
                stop_task.cancel()
                break
    finally:
        bind_worker_wake_event(None, None)


def main() -> int:
    from app.services.email.scheduler import run_scheduled_reminders

    register_scheduler_tick(run_scheduled_reminders)
    parser = argparse.ArgumentParser(description="SmartDesk outbox email worker")
    parser.add_argument(
        "--once",
        action="store_true",
        help="Drain pending due emails once and exit.",
    )
    args = parser.parse_args()

    settings = get_settings()
    if args.once:
        count = run_worker_cycle(settings)
        print(f"Processed {count} queued email(s).")
        return 0

    stop_event = asyncio.Event()
    try:
        asyncio.run(run_email_worker_loop(stop_event))
    except KeyboardInterrupt:
        stop_event.set()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
