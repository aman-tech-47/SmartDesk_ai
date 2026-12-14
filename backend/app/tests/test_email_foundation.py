from __future__ import annotations

import smtplib
import socket
from unittest.mock import MagicMock, patch

import pytest

from app.core.config import Settings
from app.services.email import (
    EmailConfigurationError,
    EmailMessagePayload,
    EmailService,
    InMemoryEmailProvider,
    PermanentEmailError,
    SmtpEmailProvider,
    TransientEmailError,
)


def _smtp_settings(**overrides) -> Settings:
    defaults = {
        "EMAIL_ENABLED": True,
        "SMTP_HOST": "smtp.gmail.com",
        "SMTP_PORT": 587,
        "SMTP_USERNAME": "sender@example.com",
        "SMTP_PASSWORD": "app-password-secret",
        "SMTP_FROM_EMAIL": "sender@example.com",
        "SMTP_FROM_NAME": "Workspace Notifications",
        "SMTP_USE_TLS": True,
        "SMTP_TIMEOUT_SECONDS": 10,
        "FRONTEND_URL": "https://app.example.com/",
    }
    defaults.update(overrides)
    return Settings(**defaults)


def test_smtp_provider_valid_send_uses_starttls() -> None:
    settings = _smtp_settings()
    provider = SmtpEmailProvider(settings=settings)
    assert settings.FRONTEND_URL == "https://app.example.com"
    assert settings.is_smtp_configured is True

    mock_smtp_instance = MagicMock()
    mock_smtp_instance.send_message.return_value = {}
    mock_smtp_ctx = MagicMock()
    mock_smtp_ctx.__enter__.return_value = mock_smtp_instance

    with patch("app.services.email.provider.smtplib.SMTP", return_value=mock_smtp_ctx) as smtp_cls:
        provider.send(
            EmailMessagePayload(
                recipient="user@example.com",
                subject="Hello",
                html_body="<p>Body</p>",
                text_body="Body",
                email_type="test",
            )
        )

    smtp_cls.assert_called_once_with(host="smtp.gmail.com", port=587, timeout=10)
    mock_smtp_instance.starttls.assert_called_once()
    mock_smtp_instance.login.assert_called_once_with("sender@example.com", "app-password-secret")
    mock_smtp_instance.send_message.assert_called_once()


def test_smtp_provider_missing_or_disabled_configuration() -> None:
    disabled_provider = SmtpEmailProvider(settings=_smtp_settings(EMAIL_ENABLED=False))
    payload = EmailMessagePayload(
        recipient="user@example.com",
        subject="Hello",
        html_body="<p>Hi</p>",
        text_body="Hi",
        email_type="test",
    )
    with pytest.raises(EmailConfigurationError):
        disabled_provider.send(payload)

    missing_creds_provider = SmtpEmailProvider(settings=_smtp_settings(SMTP_PASSWORD=""))
    with pytest.raises(EmailConfigurationError):
        missing_creds_provider.send(payload)


def test_smtp_provider_error_classification_and_no_secret_leak() -> None:
    provider = SmtpEmailProvider(settings=_smtp_settings())
    payload = EmailMessagePayload(
        recipient="user@example.com",
        subject="Subject",
        html_body="<p>Hi</p>",
        text_body="Hi",
        email_type="test",
    )

    mock_smtp_instance = MagicMock()
    mock_smtp_instance.login.side_effect = smtplib.SMTPAuthenticationError(535, b"Bad credentials")
    mock_smtp_ctx = MagicMock()
    mock_smtp_ctx.__enter__.return_value = mock_smtp_instance

    with patch("app.services.email.provider.smtplib.SMTP", return_value=mock_smtp_ctx):
        with pytest.raises(PermanentEmailError) as exc_info:
            provider.send(payload)
        assert "app-password-secret" not in str(exc_info.value)

    with patch("app.services.email.provider.smtplib.SMTP", side_effect=socket.timeout("timed out")):
        with pytest.raises(TransientEmailError):
            provider.send(payload)

    with patch("app.services.email.provider.smtplib.SMTP", side_effect=OSError("connection refused")):
        with pytest.raises(TransientEmailError):
            provider.send(payload)


def test_smtp_provider_blocks_header_injection() -> None:
    provider = SmtpEmailProvider(settings=_smtp_settings())
    mock_smtp_ctx = MagicMock()
    mock_smtp_ctx.__enter__.return_value = MagicMock()

    with patch("app.services.email.provider.smtplib.SMTP", return_value=mock_smtp_ctx):
        with pytest.raises(PermanentEmailError):
            provider.send(
                EmailMessagePayload(
                    recipient="user@example.com",
                    subject="Hello\r\nBcc: evil@example.com",
                    html_body="<p>Body</p>",
                    text_body="Body",
                    email_type="test",
                )
            )


def test_email_templates_render_html_text_escape_xss_and_avoid_hardcoded_branding() -> None:
    provider = InMemoryEmailProvider()
    service = EmailService(provider=provider, settings=_smtp_settings())

    rendered_verify = service.build_verification_email(
        recipient_name='<script>alert("x")</script>',
        raw_token="secret_tok_123",
    )
    assert "Verify Email Address" in rendered_verify.html_body
    assert "https://app.example.com/verify-email?token=secret_tok_123" in rendered_verify.text_body
    assert "<script>" not in rendered_verify.html_body
    assert "&lt;script&gt;" in rendered_verify.html_body
    assert "smartdesk" not in rendered_verify.html_body.lower()
    assert "smartdesk" not in rendered_verify.text_body.lower()

    all_templates = [
        rendered_verify,
        service.build_welcome_email(recipient_name="Alice"),
        service.build_password_reset_email(recipient_name="Alice", raw_token="reset_tok"),
        service.build_password_changed_email(recipient_name="Alice"),
        service.build_workspace_invitation_email(
            recipient_name="Bob",
            workspace_name="Alpha Team",
            inviter_name="Alice",
            role="member",
            invitation_token="inv_tok",
        ),
        service.build_invitation_accepted_email(
            recipient_name="Alice",
            workspace_name="Alpha Team",
            accepted_by_name="Bob",
            role="member",
        ),
        service.build_workspace_member_added_email(
            recipient_name="Alice",
            workspace_name="Alpha Team",
            member_name="Bob",
            role="member",
        ),
        service.build_workspace_member_removed_email(
            recipient_name="Bob",
            workspace_name="Alpha Team",
            removed_by_name="Alice",
        ),
        service.build_task_assigned_email(
            recipient_name="Bob",
            task_id="task-1",
            task_title="Review spec",
            task_description="Check details",
            assigned_by_name="Alice",
            due_date_label="2026-12-20 10:00 UTC",
            workspace_name="Alpha Team",
        ),
        service.build_task_reassigned_email(
            recipient_name="Bob",
            task_id="task-1",
            task_title="Review spec",
            task_description=None,
            assigned_by_name="Alice",
            due_date_label=None,
            workspace_name="Alpha Team",
        ),
        service.build_task_reminder_email(
            recipient_name="Bob",
            task_id="task-1",
            task_title="Review spec",
            due_date_label="2026-12-20 10:00 UTC",
            workspace_name="Alpha Team",
        ),
        service.build_task_overdue_email(
            recipient_name="Bob",
            task_id="task-1",
            task_title="Review spec",
            due_date_label="2026-12-20 10:00 UTC",
            workspace_name="Alpha Team",
        ),
        service.build_task_completed_email(
            recipient_name="Alice",
            task_id="task-1",
            task_title="Review spec",
            completed_by_name="Bob",
            workspace_name="Alpha Team",
        ),
        service.build_project_assigned_email(
            recipient_name="Bob",
            project_id="proj-1",
            project_name="Q1 Launch",
            project_description="Launch plan",
            added_by_name="Alice",
            due_date_label="2026-12-30",
            workspace_name="Alpha Team",
        ),
        service.build_project_update_email(
            recipient_name="Bob",
            project_id="proj-1",
            project_name="Q1 Launch",
            updated_by_name="Alice",
            changes_summary="Target date updated",
            workspace_name="Alpha Team",
        ),
        service.build_project_reminder_email(
            recipient_name="Bob",
            project_id="proj-1",
            project_name="Q1 Launch",
            due_date_label="2026-12-30",
            workspace_name="Alpha Team",
        ),
        service.build_project_completed_email(
            recipient_name="Alice",
            project_id="proj-1",
            project_name="Q1 Launch",
            completed_by_name="Bob",
            workspace_name="Alpha Team",
        ),
        service.build_event_invitation_email(
            recipient_name="Bob",
            event_id="evt-1",
            event_title="Kickoff",
            event_date="2026-12-20",
            event_time="10:00 - 11:00 UTC",
            location_or_url="https://meet.example.com/123",
            organizer_name="Alice",
            workspace_name="Alpha Team",
        ),
        service.build_event_reminder_email(
            recipient_name="Bob",
            event_id="evt-1",
            event_title="Kickoff",
            event_date="2026-12-20",
            event_time="10:00 - 11:00 UTC",
            location_or_url="Room A",
            workspace_name="Alpha Team",
        ),
        service.build_event_updated_email(
            recipient_name="Bob",
            event_id="evt-1",
            event_title="Kickoff",
            event_date="2026-12-20",
            event_time="11:00 - 12:00 UTC",
            location_or_url="Room B",
            updated_by_name="Alice",
            workspace_name="Alpha Team",
        ),
        service.build_event_cancelled_email(
            recipient_name="Bob",
            event_title="Kickoff",
            event_date="2026-12-20",
            event_time="11:00 - 12:00 UTC",
            cancelled_by_name="Alice",
            workspace_name="Alpha Team",
        ),
    ]
    assert len(all_templates) == 21
    for item in all_templates:
        assert item.subject
        assert "<!DOCTYPE html>" in item.html_body
        assert len(item.text_body) > 20
        assert service.deliver(recipient="user@example.com", rendered=item) is True

    assert len(provider.sent_messages) == 21
