from __future__ import annotations

from datetime import UTC, datetime
import logging
from urllib.parse import quote
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.models.email_log import EmailLog, EmailLogStatus
from app.services.email.preferences import is_email_category_enabled
from app.services.email.provider import (
    BrevoEmailProvider,
    EmailError,
    EmailMessagePayload,
    EmailProvider,
    InMemoryEmailProvider,
    SmtpEmailProvider,
    get_email_provider,
)
from app.services.email.worker import notify_email_worker, process_email_log
from app.services.email.templates import (
    RenderedEmail,
    render_event_cancelled_email,
    render_event_invitation_email,
    render_event_reminder_email,
    render_event_updated_email,
    render_invitation_accepted_email,
    render_password_changed_email,
    render_password_reset_email,
    render_project_assigned_email,
    render_project_completed_email,
    render_project_reminder_email,
    render_project_update_email,
    render_smtp_test_email,
    render_task_assigned_email,
    render_task_completed_email,
    render_task_overdue_email,
    render_task_reassigned_email,
    render_task_reminder_email,
    render_verification_email,
    render_welcome_email,
    render_workspace_invitation_email,
    render_workspace_member_added_email,
    render_workspace_member_removed_email,
)

logger = logging.getLogger("smartdesk.email")


class EmailService:
    """Centralized application email service built over a replaceable provider."""

    def __init__(
        self,
        *,
        provider: EmailProvider | None = None,
        settings: Settings | None = None,
    ) -> None:
        self._settings = settings or get_settings()
        self._provider = provider or get_email_provider(self._settings)

    @property
    def sender_label(self) -> str:
        return (self._settings.SMTP_FROM_NAME or "").strip() or "Workspace Notifications"

    def _frontend_link(self, path: str) -> str:
        base = self._settings.FRONTEND_URL.rstrip("/")
        normalized_path = path if path.startswith("/") else f"/{path}"
        return f"{base}{normalized_path}"

    def deliver(self, *, recipient: str, rendered: RenderedEmail) -> bool:
        """Deliver a rendered email via the configured provider without leaking secrets."""
        payload = EmailMessagePayload(
            recipient=recipient,
            subject=rendered.subject,
            html_body=rendered.html_body,
            text_body=rendered.text_body,
            email_type=rendered.email_type,
        )
        if (
            not self._settings.EMAIL_ENABLED
            and isinstance(self._provider, (SmtpEmailProvider, BrevoEmailProvider))
        ):
            logger.info("Email delivery skipped because EMAIL_ENABLED=false (%s).", rendered.email_type)
            return False

        try:
            self._provider.send(payload)
            logger.info("Delivered email type=%s", rendered.email_type)
            return True
        except EmailError as exc:
            logger.warning("Email delivery failed type=%s reason=%s", rendered.email_type, str(exc))
            return False

    def enqueue_email(
        self,
        db: Session,
        *,
        recipient: str,
        rendered: RenderedEmail,
        category: str | None = None,
        user_id: UUID | None = None,
        idempotency_key: str | None = None,
        dispatch_now: bool | None = None,
    ) -> EmailLog | None:
        """Persist an outbox EmailLog record (respecting preferences) and trigger dispatch."""
        if not is_email_category_enabled(db, user_id, category):
            return None

        cleaned_recipient = recipient.strip().lower()
        if not cleaned_recipient:
            return None

        if idempotency_key:
            existing_id = db.scalar(
                select(EmailLog.id).where(EmailLog.idempotency_key == idempotency_key)
            )
            if existing_id is not None:
                return None

        now = datetime.now(UTC)
        log_row = EmailLog(
            recipient=cleaned_recipient,
            subject=rendered.subject[:255],
            email_type=rendered.email_type[:64],
            html_body=rendered.html_body,
            text_body=rendered.text_body,
            status=EmailLogStatus.PENDING.value,
            attempts=0,
            max_attempts=self._settings.EMAIL_MAX_ATTEMPTS,
            next_retry_at=now,
            idempotency_key=idempotency_key,
            created_at=now,
            updated_at=now,
        )
        db.add(log_row)
        try:
            db.commit()
            db.refresh(log_row)
        except IntegrityError:
            db.rollback()
            return None

        should_dispatch_sync = (
            dispatch_now
            if dispatch_now is not None
            else isinstance(self._provider, InMemoryEmailProvider)
        )
        if should_dispatch_sync:
            process_email_log(
                db,
                log_row.id,
                provider=self._provider,
                settings=self._settings,
            )
            db.refresh(log_row)
        else:
            notify_email_worker()

        return log_row

    def send_smtp_test_email(self, *, recipient: str, recipient_name: str | None = None) -> None:
        """Send an immediate SMTP verification email and raise on delivery failure."""
        rendered = render_smtp_test_email(
            recipient_name=recipient_name,
            sender_label=self.sender_label,
        )
        payload = EmailMessagePayload(
            recipient=recipient,
            subject=rendered.subject,
            html_body=rendered.html_body,
            text_body=rendered.text_body,
            email_type=rendered.email_type,
        )
        self._provider.send(payload)

    def build_verification_email(
        self,
        *,
        recipient_name: str | None,
        raw_token: str,
    ) -> RenderedEmail:
        verification_url = self._frontend_link(f"/verify-email?token={quote(raw_token, safe='')}")
        return render_verification_email(
            recipient_name=recipient_name,
            verification_url=verification_url,
            expires_minutes=self._settings.EMAIL_VERIFICATION_EXPIRE_MINUTES,
            sender_label=self.sender_label,
        )

    def build_welcome_email(self, *, recipient_name: str | None) -> RenderedEmail:
        return render_welcome_email(
            recipient_name=recipient_name,
            login_url=self._frontend_link("/login"),
            sender_label=self.sender_label,
        )

    def build_password_reset_email(
        self,
        *,
        recipient_name: str | None,
        raw_token: str,
    ) -> RenderedEmail:
        reset_url = self._frontend_link(f"/reset-password?token={quote(raw_token, safe='')}")
        return render_password_reset_email(
            recipient_name=recipient_name,
            reset_url=reset_url,
            expires_minutes=self._settings.PASSWORD_RESET_EXPIRE_MINUTES,
            sender_label=self.sender_label,
        )

    def build_password_changed_email(self, *, recipient_name: str | None) -> RenderedEmail:
        return render_password_changed_email(
            recipient_name=recipient_name,
            login_url=self._frontend_link("/login"),
            sender_label=self.sender_label,
        )

    def build_workspace_invitation_email(
        self,
        *,
        recipient_name: str | None,
        workspace_name: str,
        inviter_name: str,
        role: str,
        invitation_token: str,
    ) -> RenderedEmail:
        return render_workspace_invitation_email(
            recipient_name=recipient_name,
            workspace_name=workspace_name,
            inviter_name=inviter_name,
            role=role,
            invitation_url=self._frontend_link(f"/invite/{quote(invitation_token, safe='')}"),
            sender_label=self.sender_label,
        )

    def build_invitation_accepted_email(
        self,
        *,
        recipient_name: str | None,
        workspace_name: str,
        accepted_by_name: str,
        role: str,
    ) -> RenderedEmail:
        return render_invitation_accepted_email(
            recipient_name=recipient_name,
            workspace_name=workspace_name,
            accepted_by_name=accepted_by_name,
            role=role,
            team_url=self._frontend_link("/app/team"),
            sender_label=self.sender_label,
        )

    def build_workspace_member_added_email(
        self,
        *,
        recipient_name: str | None,
        workspace_name: str,
        member_name: str,
        role: str,
    ) -> RenderedEmail:
        return render_workspace_member_added_email(
            recipient_name=recipient_name,
            workspace_name=workspace_name,
            member_name=member_name,
            role=role,
            team_url=self._frontend_link("/app/team"),
            sender_label=self.sender_label,
        )

    def build_workspace_member_removed_email(
        self,
        *,
        recipient_name: str | None,
        workspace_name: str,
        removed_by_name: str,
    ) -> RenderedEmail:
        return render_workspace_member_removed_email(
            recipient_name=recipient_name,
            workspace_name=workspace_name,
            removed_by_name=removed_by_name,
            workspaces_url=self._frontend_link("/app/dashboard"),
            sender_label=self.sender_label,
        )

    def build_task_assigned_email(
        self,
        *,
        recipient_name: str | None,
        task_id: str,
        task_title: str,
        task_description: str | None,
        assigned_by_name: str,
        due_date_label: str | None,
        workspace_name: str,
    ) -> RenderedEmail:
        return render_task_assigned_email(
            recipient_name=recipient_name,
            task_title=task_title,
            task_description=task_description,
            assigned_by_name=assigned_by_name,
            due_date_label=due_date_label,
            workspace_name=workspace_name,
            task_url=self._frontend_link(f"/app/tasks/{task_id}"),
            sender_label=self.sender_label,
        )

    def build_task_reassigned_email(
        self,
        *,
        recipient_name: str | None,
        task_id: str,
        task_title: str,
        task_description: str | None,
        assigned_by_name: str,
        due_date_label: str | None,
        workspace_name: str,
    ) -> RenderedEmail:
        return render_task_reassigned_email(
            recipient_name=recipient_name,
            task_title=task_title,
            task_description=task_description,
            assigned_by_name=assigned_by_name,
            due_date_label=due_date_label,
            workspace_name=workspace_name,
            task_url=self._frontend_link(f"/app/tasks/{task_id}"),
            sender_label=self.sender_label,
        )

    def build_task_reminder_email(
        self,
        *,
        recipient_name: str | None,
        task_id: str,
        task_title: str,
        due_date_label: str,
        workspace_name: str,
    ) -> RenderedEmail:
        return render_task_reminder_email(
            recipient_name=recipient_name,
            task_title=task_title,
            due_date_label=due_date_label,
            workspace_name=workspace_name,
            task_url=self._frontend_link(f"/app/tasks/{task_id}"),
            sender_label=self.sender_label,
        )

    def build_task_overdue_email(
        self,
        *,
        recipient_name: str | None,
        task_id: str,
        task_title: str,
        due_date_label: str,
        workspace_name: str,
    ) -> RenderedEmail:
        return render_task_overdue_email(
            recipient_name=recipient_name,
            task_title=task_title,
            due_date_label=due_date_label,
            workspace_name=workspace_name,
            task_url=self._frontend_link(f"/app/tasks/{task_id}"),
            sender_label=self.sender_label,
        )

    def build_task_completed_email(
        self,
        *,
        recipient_name: str | None,
        task_id: str,
        task_title: str,
        completed_by_name: str,
        workspace_name: str,
    ) -> RenderedEmail:
        return render_task_completed_email(
            recipient_name=recipient_name,
            task_title=task_title,
            completed_by_name=completed_by_name,
            workspace_name=workspace_name,
            task_url=self._frontend_link(f"/app/tasks/{task_id}"),
            sender_label=self.sender_label,
        )

    def build_project_assigned_email(
        self,
        *,
        recipient_name: str | None,
        project_id: str,
        project_name: str,
        project_description: str | None,
        added_by_name: str,
        due_date_label: str | None,
        workspace_name: str,
    ) -> RenderedEmail:
        return render_project_assigned_email(
            recipient_name=recipient_name,
            project_name=project_name,
            project_description=project_description,
            added_by_name=added_by_name,
            due_date_label=due_date_label,
            workspace_name=workspace_name,
            project_url=self._frontend_link(f"/app/projects/{project_id}"),
            sender_label=self.sender_label,
        )

    def build_project_update_email(
        self,
        *,
        recipient_name: str | None,
        project_id: str,
        project_name: str,
        updated_by_name: str,
        changes_summary: str,
        workspace_name: str,
    ) -> RenderedEmail:
        return render_project_update_email(
            recipient_name=recipient_name,
            project_name=project_name,
            updated_by_name=updated_by_name,
            changes_summary=changes_summary,
            workspace_name=workspace_name,
            project_url=self._frontend_link(f"/app/projects/{project_id}"),
            sender_label=self.sender_label,
        )

    def build_project_reminder_email(
        self,
        *,
        recipient_name: str | None,
        project_id: str,
        project_name: str,
        due_date_label: str,
        workspace_name: str,
    ) -> RenderedEmail:
        return render_project_reminder_email(
            recipient_name=recipient_name,
            project_name=project_name,
            due_date_label=due_date_label,
            workspace_name=workspace_name,
            project_url=self._frontend_link(f"/app/projects/{project_id}"),
            sender_label=self.sender_label,
        )

    def build_project_completed_email(
        self,
        *,
        recipient_name: str | None,
        project_id: str,
        project_name: str,
        completed_by_name: str,
        workspace_name: str,
    ) -> RenderedEmail:
        return render_project_completed_email(
            recipient_name=recipient_name,
            project_name=project_name,
            completed_by_name=completed_by_name,
            workspace_name=workspace_name,
            project_url=self._frontend_link(f"/app/projects/{project_id}"),
            sender_label=self.sender_label,
        )

    def build_event_invitation_email(
        self,
        *,
        recipient_name: str | None,
        event_id: str,
        event_title: str,
        event_date: str,
        event_time: str,
        location_or_url: str | None,
        organizer_name: str,
        workspace_name: str,
    ) -> RenderedEmail:
        return render_event_invitation_email(
            recipient_name=recipient_name,
            event_title=event_title,
            event_date=event_date,
            event_time=event_time,
            location_or_url=location_or_url,
            organizer_name=organizer_name,
            workspace_name=workspace_name,
            event_url=self._frontend_link(f"/app/events/{event_id}"),
            sender_label=self.sender_label,
        )

    def build_event_reminder_email(
        self,
        *,
        recipient_name: str | None,
        event_id: str,
        event_title: str,
        event_date: str,
        event_time: str,
        location_or_url: str | None,
        workspace_name: str,
    ) -> RenderedEmail:
        return render_event_reminder_email(
            recipient_name=recipient_name,
            event_title=event_title,
            event_date=event_date,
            event_time=event_time,
            location_or_url=location_or_url,
            workspace_name=workspace_name,
            event_url=self._frontend_link(f"/app/events/{event_id}"),
            sender_label=self.sender_label,
        )

    def build_event_updated_email(
        self,
        *,
        recipient_name: str | None,
        event_id: str,
        event_title: str,
        event_date: str,
        event_time: str,
        location_or_url: str | None,
        updated_by_name: str,
        workspace_name: str,
    ) -> RenderedEmail:
        return render_event_updated_email(
            recipient_name=recipient_name,
            event_title=event_title,
            event_date=event_date,
            event_time=event_time,
            location_or_url=location_or_url,
            updated_by_name=updated_by_name,
            workspace_name=workspace_name,
            event_url=self._frontend_link(f"/app/events/{event_id}"),
            sender_label=self.sender_label,
        )

    def build_event_cancelled_email(
        self,
        *,
        recipient_name: str | None,
        event_title: str,
        event_date: str,
        event_time: str,
        cancelled_by_name: str,
        workspace_name: str,
    ) -> RenderedEmail:
        return render_event_cancelled_email(
            recipient_name=recipient_name,
            event_title=event_title,
            event_date=event_date,
            event_time=event_time,
            cancelled_by_name=cancelled_by_name,
            workspace_name=workspace_name,
            calendar_url=self._frontend_link("/app/calendar"),
            sender_label=self.sender_label,
        )
