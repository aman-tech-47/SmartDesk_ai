from __future__ import annotations

from dataclasses import dataclass
from email.message import EmailMessage
from email.utils import formataddr
import logging
import smtplib
import socket
import ssl
from typing import Any, Protocol

from email_validator import EmailNotValidError, validate_email
import httpx

from app.core.config import Settings, get_settings

logger = logging.getLogger("smartdesk.email.provider")

BREVO_API_URL = "https://api.brevo.com/v3/smtp/email"


class EmailError(Exception):
    """Base error raised by email providers."""


class TransientEmailError(EmailError):
    """Temporary delivery failure safe to retry."""


class PermanentEmailError(EmailError):
    """Permanent delivery or payload failure that should not be retried."""


class EmailConfigurationError(PermanentEmailError):
    """Email provider configuration is incomplete or invalid."""


@dataclass(slots=True)
class EmailMessagePayload:
    """Provider-agnostic outgoing email payload."""

    recipient: str
    subject: str
    html_body: str
    text_body: str
    email_type: str
    reply_to: str | None = None


def reject_header_injection(value: str, field_name: str) -> str:
    """Reject CR, LF, and NUL characters to prevent header injection."""
    if "\r" in value or "\n" in value or "\x00" in value:
        raise PermanentEmailError(f"Invalid control characters in {field_name}.")
    return value.strip()


def validate_recipient_email(recipient: str) -> str:
    """Normalize and syntactically validate an email address."""
    cleaned = reject_header_injection(recipient, "recipient")
    try:
        validated = validate_email(cleaned, check_deliverability=False)
    except EmailNotValidError as exc:
        raise PermanentEmailError("Invalid recipient email address.") from exc
    return validated.normalized.casefold()


def _validate_sender_and_payload(
    settings: Settings, payload: EmailMessagePayload
) -> tuple[str, str, str, str, str | None]:
    """Validate and normalize sender, recipient, subject, and reply-to fields."""
    recipient = validate_recipient_email(payload.recipient)
    subject = reject_header_injection(payload.subject, "subject")
    if not subject:
        raise PermanentEmailError("Email subject cannot be empty.")

    from_email = validate_recipient_email(settings.effective_smtp_from_email)
    from_name = reject_header_injection(
        settings.SMTP_FROM_NAME or "Workspace Notifications",
        "SMTP_FROM_NAME",
    )
    reply_to = validate_recipient_email(payload.reply_to) if payload.reply_to else None
    return from_name, from_email, recipient, subject, reply_to


def _extract_brevo_error_detail(response: httpx.Response) -> str:
    """Build a concise, sanitized error detail string from a Brevo API response."""
    detail = ""
    try:
        data = response.json()
        if isinstance(data, dict):
            code = str(data.get("code") or "").strip()
            msg = str(data.get("message") or "").strip()
            parts = [part for part in (code, msg) if part]
            detail = ": ".join(parts)
    except ValueError:
        detail = response.text.strip()

    if not detail:
        detail = response.reason_phrase or f"HTTP {response.status_code}"
    return " ".join(detail.split())[:250]


class EmailProvider(Protocol):
    """Provider interface allowing delivery backends to swap without changing callers."""

    def send(self, payload: EmailMessagePayload) -> None:
        """Deliver a single email payload."""


class SmtpEmailProvider:
    """SMTP email provider supporting STARTTLS (e.g., Gmail SMTP)."""

    def __init__(self, settings: Settings | None = None) -> None:
        self._settings = settings or get_settings()

    def _validate_configuration(self) -> None:
        if not self._settings.EMAIL_ENABLED:
            raise EmailConfigurationError("Email delivery is disabled (EMAIL_ENABLED=false).")
        if not self._settings.is_smtp_configured:
            raise EmailConfigurationError("SMTP configuration is incomplete.")
        reject_header_injection(self._settings.SMTP_HOST, "SMTP_HOST")
        reject_header_injection(self._settings.effective_smtp_from_email, "SMTP_FROM_EMAIL")
        reject_header_injection(self._settings.SMTP_FROM_NAME, "SMTP_FROM_NAME")

    def build_mime_message(self, payload: EmailMessagePayload) -> EmailMessage:
        """Validate headers and construct a multipart/alternative MIME message."""
        from_name, from_email, recipient, subject, reply_to = _validate_sender_and_payload(
            self._settings, payload
        )

        message = EmailMessage()
        message["From"] = formataddr((from_name, from_email))
        message["To"] = recipient
        message["Subject"] = subject
        if reply_to:
            message["Reply-To"] = reply_to

        message.set_content(payload.text_body or "", subtype="plain", charset="utf-8")
        if payload.html_body:
            message.add_alternative(payload.html_body, subtype="html", charset="utf-8")
        return message

    def send(self, payload: EmailMessagePayload) -> None:
        """Send an email over SMTP with STARTTLS and classify transient vs permanent errors."""
        self._validate_configuration()
        message = self.build_mime_message(payload)

        try:
            with smtplib.SMTP(
                host=self._settings.SMTP_HOST.strip(),
                port=self._settings.SMTP_PORT,
                timeout=self._settings.SMTP_TIMEOUT_SECONDS,
            ) as server:
                server.ehlo()
                if self._settings.SMTP_USE_TLS:
                    context = ssl.create_default_context()
                    server.starttls(context=context)
                    server.ehlo()
                server.login(
                    self._settings.SMTP_USERNAME.strip(),
                    self._settings.SMTP_PASSWORD,
                )
                refused = server.send_message(message)
                if refused:
                    raise PermanentEmailError("Recipient address was rejected by the SMTP server.")
        except EmailError:
            raise
        except smtplib.SMTPAuthenticationError as exc:
            raise PermanentEmailError("SMTP authentication failed.") from exc
        except smtplib.SMTPRecipientsRefused as exc:
            codes = [info[0] for info in exc.recipients.values() if info]
            if codes and all(400 <= code < 500 for code in codes):
                raise TransientEmailError("Recipient temporarily deferred by SMTP server.") from exc
            raise PermanentEmailError("Recipient refused by SMTP server.") from exc
        except smtplib.SMTPResponseException as exc:
            if 400 <= exc.smtp_code < 500:
                raise TransientEmailError(f"Temporary SMTP error ({exc.smtp_code}).") from exc
            raise PermanentEmailError(f"SMTP error ({exc.smtp_code}).") from exc
        except (
            TimeoutError,
            socket.timeout,
            OSError,
            smtplib.SMTPConnectError,
            smtplib.SMTPServerDisconnected,
            smtplib.SMTPHeloError,
        ) as exc:
            raise TransientEmailError(f"SMTP connection failure: {type(exc).__name__}.") from exc
        except smtplib.SMTPException as exc:
            raise TransientEmailError(f"SMTP delivery failure: {type(exc).__name__}.") from exc


class BrevoEmailProvider:
    """Brevo transactional HTTPS API provider (POST /v3/smtp/email)."""

    def __init__(
        self,
        settings: Settings | None = None,
        *,
        http_client: httpx.Client | None = None,
    ) -> None:
        self._settings = settings or get_settings()
        self._http_client = http_client

    def _validate_configuration(self) -> None:
        if not self._settings.EMAIL_ENABLED:
            raise EmailConfigurationError("Email delivery is disabled (EMAIL_ENABLED=false).")
        if not self._settings.BREVO_API_KEY.strip():
            raise EmailConfigurationError("Brevo API key is missing (BREVO_API_KEY).")
        if not self._settings.effective_smtp_from_email:
            raise EmailConfigurationError(
                "Sender email is incomplete (configure SMTP_FROM_EMAIL or SMTP_USERNAME)."
            )
        reject_header_injection(self._settings.BREVO_API_KEY, "BREVO_API_KEY")
        reject_header_injection(self._settings.effective_smtp_from_email, "SMTP_FROM_EMAIL")
        reject_header_injection(self._settings.SMTP_FROM_NAME, "SMTP_FROM_NAME")

    def build_api_payload(self, payload: EmailMessagePayload) -> dict[str, Any]:
        """Validate sender/recipient headers and format a Brevo API JSON body."""
        from_name, from_email, recipient, subject, reply_to = _validate_sender_and_payload(
            self._settings, payload
        )
        body: dict[str, Any] = {
            "sender": {"name": from_name, "email": from_email},
            "to": [{"email": recipient}],
            "subject": subject,
        }
        if payload.html_body:
            body["htmlContent"] = payload.html_body
        if payload.text_body:
            body["textContent"] = payload.text_body
        if not body.get("htmlContent") and not body.get("textContent"):
            body["textContent"] = ""
        if reply_to:
            body["replyTo"] = {"email": reply_to}
        return body

    def send(self, payload: EmailMessagePayload) -> None:
        """Send an email over HTTPS to Brevo API with safe diagnostic error mapping."""
        self._validate_configuration()
        api_body = self.build_api_payload(payload)
        headers = {
            "api-key": self._settings.BREVO_API_KEY.strip(),
            "accept": "application/json",
            "content-type": "application/json",
        }

        try:
            if self._http_client is not None:
                response = self._http_client.post(
                    BREVO_API_URL, json=api_body, headers=headers
                )
            else:
                with httpx.Client(timeout=self._settings.SMTP_TIMEOUT_SECONDS) as client:
                    response = client.post(BREVO_API_URL, json=api_body, headers=headers)
        except httpx.TimeoutException as exc:
            logger.warning(
                "Brevo API request timed out type=%s timeout=%ss",
                payload.email_type,
                self._settings.SMTP_TIMEOUT_SECONDS,
            )
            raise TransientEmailError("Brevo API request timed out.") from exc
        except httpx.RequestError as exc:
            logger.warning(
                "Brevo API connection failure type=%s error=%s",
                payload.email_type,
                type(exc).__name__,
            )
            raise TransientEmailError(
                f"Brevo API connection failure: {type(exc).__name__}."
            ) from exc

        if 200 <= response.status_code < 300:
            return

        detail = _extract_brevo_error_detail(response)
        logger.warning(
            "Brevo API delivery failed status=%s type=%s detail=%s",
            response.status_code,
            payload.email_type,
            detail,
        )
        if response.status_code in {401, 403}:
            raise PermanentEmailError(
                f"Brevo API authentication failed ({response.status_code})."
            )
        if response.status_code == 429 or response.status_code >= 500:
            raise TransientEmailError(
                f"Temporary Brevo API error ({response.status_code}): {detail}"
            )
        raise PermanentEmailError(
            f"Brevo API error ({response.status_code}): {detail}"
        )


class InMemoryEmailProvider:
    """In-memory provider useful for testing without external SMTP or HTTP calls."""

    def __init__(self) -> None:
        self.sent_messages: list[EmailMessagePayload] = []

    def send(self, payload: EmailMessagePayload) -> None:
        validate_recipient_email(payload.recipient)
        reject_header_injection(payload.subject, "subject")
        self.sent_messages.append(payload)


_provider_override: EmailProvider | None = None


def set_email_provider_override(provider: EmailProvider | None) -> None:
    """Register or clear a global email provider override (used for automated tests)."""
    global _provider_override
    _provider_override = provider


def get_email_provider(settings: Settings | None = None) -> EmailProvider:
    """Return the configured active email provider instance."""
    if _provider_override is not None:
        return _provider_override
    active_settings = settings or get_settings()
    provider_name = (active_settings.EMAIL_PROVIDER or "smtp").strip().lower()
    if provider_name == "brevo":
        return BrevoEmailProvider(settings=active_settings)
    if provider_name == "smtp":
        return SmtpEmailProvider(settings=active_settings)
    raise EmailConfigurationError(f"Unsupported EMAIL_PROVIDER: {provider_name}")
