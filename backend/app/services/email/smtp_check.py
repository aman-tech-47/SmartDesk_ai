"""One-off local CLI check to send a single SMTP test email using backend/.env."""

from __future__ import annotations

import argparse
import sys

from app.core.config import get_settings
from app.services.email.provider import EmailError
from app.services.email.service import EmailService


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify configured Gmail SMTP delivery.")
    parser.add_argument(
        "--to",
        dest="recipient",
        default=None,
        help="Recipient email address (defaults to configured SMTP_FROM_EMAIL or SMTP_USERNAME).",
    )
    args = parser.parse_args()

    settings = get_settings()
    recipient = args.recipient or settings.effective_smtp_from_email
    if not recipient:
        print("Error: No recipient specified and SMTP_FROM_EMAIL/SMTP_USERNAME is empty.", file=sys.stderr)
        return 1

    service = EmailService(settings=settings)
    try:
        service.send_smtp_test_email(recipient=recipient)
    except EmailError as exc:
        print(f"SMTP check failed: {exc}", file=sys.stderr)
        return 1

    print(f"SMTP check succeeded: test email sent to {recipient}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
