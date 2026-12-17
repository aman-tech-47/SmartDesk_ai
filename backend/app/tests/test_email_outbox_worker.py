from __future__ import annotations

from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.models.email_log import EmailLog, EmailLogStatus
from app.services.email import (
    EmailMessagePayload,
    EmailService,
    InMemoryEmailProvider,
    PermanentEmailError,
    TransientEmailError,
)
from app.services.email.provider import set_email_provider_override
from app.services.email.templates import RenderedEmail
from app.services.email.worker import claim_email_log, process_pending_emails


class _FailingTransientProvider:
    def send(self, payload: EmailMessagePayload) -> None:
        raise TransientEmailError("Simulated temporary Gmail outage (token=secret_should_not_leak)")


class _FailingPermanentProvider:
    def send(self, payload: EmailMessagePayload) -> None:
        raise PermanentEmailError("Permanent bounce 550")


def _worker_settings() -> Settings:
    return Settings(
        _env_file=None,
        EMAIL_ENABLED=True,
        EMAIL_MAX_ATTEMPTS=3,
    )


def test_outbox_retries_exponential_backoff_recovery_and_redaction(
    db_session: Session,
) -> None:
    settings = _worker_settings()
    transient_provider = _FailingTransientProvider()
    service = EmailService(provider=transient_provider, settings=settings)

    rendered = service.build_verification_email(
        recipient_name="Queue Tester",
        raw_token="raw_secret_token_999",
    )
    log_row = service.enqueue_email(
        db_session,
        recipient="queue@example.com",
        rendered=rendered,
        idempotency_key="verify:user-1:1",
    )
    assert log_row is not None
    assert log_row.status == EmailLogStatus.PENDING.value
    assert log_row.attempts == 0

    # Simulate worker cycle 1 during SMTP outage -> transient error schedules retry
    t0 = datetime.now(UTC)
    assert (
        process_pending_emails(
            db_session,
            provider=transient_provider,
            settings=settings,
            now=t0,
        )
        == 1
    )
    db_session.refresh(log_row)
    assert log_row.status == EmailLogStatus.PENDING.value
    assert log_row.attempts == 1
    assert log_row.error_message is not None
    assert "secret_should_not_leak" not in log_row.error_message
    retry_1 = (
        log_row.next_retry_at
        if log_row.next_retry_at.tzinfo
        else log_row.next_retry_at.replace(tzinfo=UTC)
    )
    assert retry_1 >= t0 + timedelta(seconds=29)

    # Immediate rerun before backoff expires does not re-attempt
    assert (
        process_pending_emails(
            db_session,
            provider=transient_provider,
            settings=settings,
            now=t0 + timedelta(seconds=5),
        )
        == 0
    )

    # Worker restarts / recovers after backoff with a working provider -> sends & redacts token
    ok_provider = InMemoryEmailProvider()
    assert (
        process_pending_emails(
            db_session,
            provider=ok_provider,
            settings=settings,
            now=t0 + timedelta(seconds=35),
        )
        == 1
    )
    db_session.refresh(log_row)
    assert log_row.status == EmailLogStatus.SENT.value
    assert log_row.attempts == 2
    assert log_row.sent_at is not None
    assert log_row.error_message is None
    assert "raw_secret_token_999" not in log_row.text_body
    assert "raw_secret_token_999" not in log_row.html_body
    assert len(ok_provider.sent_messages) == 1


def test_outbox_duplicate_idempotency_max_attempts_and_atomic_claim(
    db_session: Session,
) -> None:
    settings = _worker_settings()
    ok_provider = InMemoryEmailProvider()
    service = EmailService(provider=ok_provider, settings=settings)

    rendered = RenderedEmail(
        email_type="task_assigned",
        subject="Task assigned",
        html_body="<p>Task</p>",
        text_body="Task",
    )
    first = service.enqueue_email(
        db_session,
        recipient="dup@example.com",
        rendered=rendered,
        idempotency_key="task-assigned:123",
    )
    second = service.enqueue_email(
        db_session,
        recipient="dup@example.com",
        rendered=rendered,
        idempotency_key="task-assigned:123",
    )
    assert first is not None
    assert second is None
    assert len(ok_provider.sent_messages) == 1

    # Atomic claim blocks concurrent claim of same pending row
    manual = service.enqueue_email(
        db_session,
        recipient="claim@example.com",
        rendered=rendered,
        dispatch_now=False,
    )
    assert manual is not None
    now = datetime.now(UTC)
    assert claim_email_log(db_session, manual.id, now=now) is not None
    assert claim_email_log(db_session, manual.id, now=now) is None

    # Exhaust max_attempts (3) on transient failures -> failed
    transient_provider = _FailingTransientProvider()
    retry_row = service.enqueue_email(
        db_session,
        recipient="exhaust@example.com",
        rendered=rendered,
        dispatch_now=False,
    )
    assert retry_row is not None
    for idx in range(3):
        process_pending_emails(
            db_session,
            provider=transient_provider,
            settings=settings,
            now=now + timedelta(hours=idx + 1),
        )
    db_session.refresh(retry_row)
    assert retry_row.status == EmailLogStatus.FAILED.value
    assert retry_row.attempts == 3

    # Permanent error fails immediately in 1 attempt
    perm_row = service.enqueue_email(
        db_session,
        recipient="perm@example.com",
        rendered=rendered,
        dispatch_now=False,
    )
    assert perm_row is not None
    process_pending_emails(
        db_session,
        provider=_FailingPermanentProvider(),
        settings=settings,
        now=now + timedelta(hours=5),
    )
    db_session.refresh(perm_row)
    assert perm_row.status == EmailLogStatus.FAILED.value
    assert perm_row.attempts == 1


def test_registration_succeeds_even_when_smtp_is_down_and_outbox_recovers(
    client: TestClient, db_session: Session
) -> None:
    # Override provider with temporary outage during registration
    set_email_provider_override(_FailingTransientProvider())
    reg_res = client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Resilient User",
            "email": "resilient@example.com",
            "password": "StrongPass123!",
        },
    )
    assert reg_res.status_code == 201

    pending = db_session.scalar(
        select(EmailLog).where(EmailLog.recipient == "resilient@example.com")
    )
    assert pending is not None
    assert pending.status == EmailLogStatus.PENDING.value
    assert "Verify your email" in pending.subject

    # Recover SMTP and run background worker cycle -> email delivers cleanly
    recovered = InMemoryEmailProvider()
    processed = process_pending_emails(
        db_session,
        provider=recovered,
        settings=_worker_settings(),
        now=datetime.now(UTC) + timedelta(minutes=1),
    )
    assert processed == 1
    db_session.refresh(pending)
    assert pending.status == EmailLogStatus.SENT.value
    assert len(recovered.sent_messages) == 1
