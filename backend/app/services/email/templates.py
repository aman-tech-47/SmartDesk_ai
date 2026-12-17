from __future__ import annotations

from dataclasses import dataclass
from html import escape
from typing import Iterable
from urllib.parse import urlparse


@dataclass(slots=True)
class RenderedEmail:
    """Rendered email content containing both HTML and plain-text alternatives."""

    email_type: str
    subject: str
    html_body: str
    text_body: str


def _safe_text(value: str | None, fallback: str = "") -> str:
    if value is None:
        return fallback
    cleaned = str(value).strip()
    return cleaned if cleaned else fallback


def _safe_http_url(url: str | None) -> str | None:
    if not url:
        return None
    cleaned = url.strip()
    parsed = urlparse(cleaned)
    if parsed.scheme in {"http", "https"} and parsed.netloc:
        return cleaned
    return None


def _greeting(recipient_name: str | None) -> str:
    cleaned = _safe_text(recipient_name)
    return f"Hello {cleaned}," if cleaned else "Hello,"


def render_email_layout(
    *,
    email_type: str,
    subject: str,
    heading: str,
    greeting: str,
    paragraphs: Iterable[str],
    details: list[tuple[str, str]] | None = None,
    cta_label: str | None = None,
    cta_url: str | None = None,
    footer_note: str | None = None,
    sender_label: str = "Workspace Notifications",
) -> RenderedEmail:
    """Build consistent responsive HTML and plain-text email variants with escaping."""
    safe_cta_url = _safe_http_url(cta_url)
    paragraph_list = [p.strip() for p in paragraphs if p and p.strip()]
    detail_rows = [(k.strip(), v.strip()) for k, v in (details or []) if k.strip() and v and v.strip()]

    html_paragraphs = "".join(
        f'<p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#334155;">{escape(p)}</p>'
        for p in paragraph_list
    )

    html_details = ""
    if detail_rows:
        rows_markup = "".join(
            '<tr>'
            f'<td style="padding:8px 12px;font-size:13px;font-weight:600;color:#475569;border-bottom:1px solid #e2e8f0;width:36%;vertical-align:top;">{escape(label)}</td>'
            f'<td style="padding:8px 12px;font-size:14px;color:#0f172a;border-bottom:1px solid #e2e8f0;vertical-align:top;">{escape(val)}</td>'
            "</tr>"
            for label, val in detail_rows
        )
        html_details = (
            '<table role="presentation" cellpadding="0" cellspacing="0" width="100%" '
            'style="margin:18px 0;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;border-collapse:collapse;">'
            f"{rows_markup}</table>"
        )

    html_cta = ""
    if cta_label and safe_cta_url:
        escaped_url = escape(safe_cta_url, quote=True)
        escaped_label = escape(cta_label)
        html_cta = (
            '<div style="margin:24px 0 18px 0;">'
            f'<a href="{escaped_url}" style="display:inline-block;padding:12px 22px;background-color:#2563eb;'
            'color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;border-radius:6px;">'
            f"{escaped_label}</a></div>"
            '<p style="margin:0 0 14px 0;font-size:12px;line-height:1.5;color:#64748b;word-break:break-all;">'
            f'If the button does not work, copy and open this link:<br/><a href="{escaped_url}" style="color:#2563eb;">{escaped_url}</a></p>'
        )

    note_text = _safe_text(
        footer_note,
        "You received this automated notification regarding your workspace activity.",
    )
    html_body = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{escape(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background-color:#f1f5f9;padding:28px 14px;">
    <tr>
      <td align="center">
        <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:600px;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;">
          <tr>
            <td style="padding:20px 28px;background-color:#0f172a;color:#ffffff;">
              <div style="font-size:12px;letter-spacing:0.06em;text-transform:uppercase;color:#94a3b8;margin-bottom:4px;">{escape(sender_label)}</div>
              <h1 style="margin:0;font-size:20px;line-height:1.3;font-weight:600;color:#ffffff;">{escape(heading)}</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:26px 28px;">
              <p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;font-weight:600;color:#0f172a;">{escape(greeting)}</p>
              {html_paragraphs}
              {html_details}
              {html_cta}
            </td>
          </tr>
          <tr>
            <td style="padding:16px 28px;background-color:#f8fafc;border-top:1px solid #e2e8f0;">
              <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;">{escape(note_text)}</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>"""

    text_lines = [heading, "", greeting, ""]
    text_lines.extend(paragraph_list)
    if detail_rows:
        text_lines.append("")
        for label, val in detail_rows:
            text_lines.append(f"- {label}: {val}")
    if cta_label and safe_cta_url:
        text_lines.extend(["", f"{cta_label}: {safe_cta_url}"])
    text_lines.extend(["", "---", note_text])

    return RenderedEmail(
        email_type=email_type,
        subject=subject,
        html_body=html_body,
        text_body="\n".join(text_lines),
    )


def render_smtp_test_email(*, recipient_name: str | None, sender_label: str) -> RenderedEmail:
    return render_email_layout(
        email_type="smtp_test",
        subject="SMTP configuration test message",
        heading="SMTP Connection Verified",
        greeting=_greeting(recipient_name),
        paragraphs=[
            "This is a test email confirming that SMTP delivery is configured and working correctly.",
        ],
        footer_note="Automated SMTP connectivity test message.",
        sender_label=sender_label,
    )


# --- A. Authentication & Account Security ---

def render_verification_email(
    *,
    recipient_name: str | None,
    verification_url: str,
    expires_minutes: int,
    sender_label: str = "Workspace Notifications",
) -> RenderedEmail:
    return render_email_layout(
        email_type="email_verification",
        subject="Verify your email address",
        heading="Verify your email address",
        greeting=_greeting(recipient_name),
        paragraphs=[
            "Thank you for registering. Email verification is required before you can sign in and access your account.",
            "Please verify your email address using the button below.",
            f"This verification link expires in {expires_minutes} minutes.",
            "If you did not create this account, you can safely ignore this email.",
        ],
        cta_label="Verify Email Address",
        cta_url=verification_url,
        footer_note="Security notification: this link can only be used once.",
        sender_label=sender_label,
    )


def render_welcome_email(
    *,
    recipient_name: str | None,
    login_url: str,
    sender_label: str = "Workspace Notifications",
) -> RenderedEmail:
    return render_email_layout(
        email_type="welcome",
        subject="Your email is verified — welcome",
        heading="Email Verified",
        greeting=_greeting(recipient_name),
        paragraphs=[
            "Your email address has been verified and your account is now active.",
            "You can sign in anytime to manage workspaces, tasks, projects, notes, and events.",
        ],
        cta_label="Sign In",
        cta_url=login_url,
        sender_label=sender_label,
    )


def render_password_reset_email(
    *,
    recipient_name: str | None,
    reset_url: str,
    expires_minutes: int,
    sender_label: str = "Workspace Notifications",
) -> RenderedEmail:
    return render_email_layout(
        email_type="password_reset",
        subject="Reset your password",
        heading="Password Reset Request",
        greeting=_greeting(recipient_name),
        paragraphs=[
            "We received a request to reset the password for your account.",
            f"Use the button below to choose a new password. This link expires in {expires_minutes} minutes and can only be used once.",
            "If you did not request a password reset, you can ignore this email and your password will remain unchanged.",
        ],
        cta_label="Reset Password",
        cta_url=reset_url,
        footer_note="Security notification: do not share your reset link with anyone.",
        sender_label=sender_label,
    )


def render_password_changed_email(
    *,
    recipient_name: str | None,
    login_url: str,
    sender_label: str = "Workspace Notifications",
) -> RenderedEmail:
    return render_email_layout(
        email_type="password_changed",
        subject="Your password was changed",
        heading="Password Changed",
        greeting=_greeting(recipient_name),
        paragraphs=[
            "Your account password was recently changed.",
            "All active sessions have been signed out for your security. If you made this change, you can sign back in with your new password.",
            "If you did not authorize this change, please reset your password immediately.",
        ],
        cta_label="Sign In",
        cta_url=login_url,
        footer_note="Security alert: sent whenever an account password is updated.",
        sender_label=sender_label,
    )


# --- B. Workspace Notifications ---

def render_workspace_invitation_email(
    *,
    recipient_name: str | None,
    workspace_name: str,
    inviter_name: str,
    role: str,
    invitation_url: str,
    expires_note: str = "Accept using the invitation link below.",
    sender_label: str = "Workspace Notifications",
) -> RenderedEmail:
    return render_email_layout(
        email_type="workspace_invitation",
        subject=f"Invitation to join workspace: {workspace_name}",
        heading="Workspace Invitation",
        greeting=_greeting(recipient_name),
        paragraphs=[
            f"{inviter_name} invited you to join the workspace \"{workspace_name}\".",
            expires_note,
        ],
        details=[
            ("Workspace", workspace_name),
            ("Invited By", inviter_name),
            ("Role", role.capitalize()),
        ],
        cta_label="Accept Invitation",
        cta_url=invitation_url,
        sender_label=sender_label,
    )


def render_invitation_accepted_email(
    *,
    recipient_name: str | None,
    workspace_name: str,
    accepted_by_name: str,
    role: str,
    team_url: str,
    sender_label: str = "Workspace Notifications",
) -> RenderedEmail:
    return render_email_layout(
        email_type="workspace_invitation_accepted",
        subject=f"Invitation accepted in {workspace_name}",
        heading="Invitation Accepted",
        greeting=_greeting(recipient_name),
        paragraphs=[
            f"{accepted_by_name} accepted your invitation to join \"{workspace_name}\".",
        ],
        details=[
            ("Workspace", workspace_name),
            ("Member", accepted_by_name),
            ("Role", role.capitalize()),
        ],
        cta_label="View Team",
        cta_url=team_url,
        sender_label=sender_label,
    )


def render_workspace_member_added_email(
    *,
    recipient_name: str | None,
    workspace_name: str,
    member_name: str,
    role: str,
    team_url: str,
    sender_label: str = "Workspace Notifications",
) -> RenderedEmail:
    return render_email_layout(
        email_type="workspace_member_added",
        subject=f"New member joined {workspace_name}",
        heading="Member Joined Workspace",
        greeting=_greeting(recipient_name),
        paragraphs=[
            f"{member_name} joined the workspace \"{workspace_name}\".",
        ],
        details=[
            ("Workspace", workspace_name),
            ("Member", member_name),
            ("Role", role.capitalize()),
        ],
        cta_label="Open Team Settings",
        cta_url=team_url,
        sender_label=sender_label,
    )


def render_workspace_member_removed_email(
    *,
    recipient_name: str | None,
    workspace_name: str,
    removed_by_name: str,
    workspaces_url: str,
    sender_label: str = "Workspace Notifications",
) -> RenderedEmail:
    return render_email_layout(
        email_type="workspace_member_removed",
        subject=f"You were removed from {workspace_name}",
        heading="Workspace Access Removed",
        greeting=_greeting(recipient_name),
        paragraphs=[
            f"Your membership in \"{workspace_name}\" was removed by {removed_by_name}.",
            "If you believe this was unexpected, please contact your workspace administrator.",
        ],
        details=[
            ("Workspace", workspace_name),
            ("Updated By", removed_by_name),
        ],
        cta_label="View Workspaces",
        cta_url=workspaces_url,
        sender_label=sender_label,
    )


# --- C. Task Notifications ---

def render_task_assigned_email(
    *,
    recipient_name: str | None,
    task_title: str,
    task_description: str | None,
    assigned_by_name: str,
    due_date_label: str | None,
    workspace_name: str,
    task_url: str,
    sender_label: str = "Workspace Notifications",
) -> RenderedEmail:
    details = [
        ("Workspace", workspace_name),
        ("Task", task_title),
        ("Assigned By", assigned_by_name),
    ]
    if due_date_label:
        details.append(("Due Date", due_date_label))
    if task_description:
        details.append(("Description", task_description[:300]))

    return render_email_layout(
        email_type="task_assigned",
        subject=f"Task assigned: {task_title}",
        heading="New Task Assignment",
        greeting=_greeting(recipient_name),
        paragraphs=[
            f"{assigned_by_name} assigned a task to you.",
        ],
        details=details,
        cta_label="Open Task",
        cta_url=task_url,
        sender_label=sender_label,
    )


def render_task_reassigned_email(
    *,
    recipient_name: str | None,
    task_title: str,
    task_description: str | None,
    assigned_by_name: str,
    due_date_label: str | None,
    workspace_name: str,
    task_url: str,
    sender_label: str = "Workspace Notifications",
) -> RenderedEmail:
    details = [
        ("Workspace", workspace_name),
        ("Task", task_title),
        ("Reassigned By", assigned_by_name),
    ]
    if due_date_label:
        details.append(("Due Date", due_date_label))
    if task_description:
        details.append(("Description", task_description[:300]))

    return render_email_layout(
        email_type="task_reassigned",
        subject=f"Task reassigned to you: {task_title}",
        heading="Task Reassigned",
        greeting=_greeting(recipient_name),
        paragraphs=[
            f"The task \"{task_title}\" was reassigned to you by {assigned_by_name}.",
        ],
        details=details,
        cta_label="Open Task",
        cta_url=task_url,
        sender_label=sender_label,
    )


def render_task_reminder_email(
    *,
    recipient_name: str | None,
    task_title: str,
    due_date_label: str,
    workspace_name: str,
    task_url: str,
    sender_label: str = "Workspace Notifications",
) -> RenderedEmail:
    return render_email_layout(
        email_type="task_reminder",
        subject=f"Task deadline approaching: {task_title}",
        heading="Task Deadline Reminder",
        greeting=_greeting(recipient_name),
        paragraphs=[
            f"Your task \"{task_title}\" is approaching its due date.",
        ],
        details=[
            ("Workspace", workspace_name),
            ("Task", task_title),
            ("Due Date", due_date_label),
        ],
        cta_label="Review Task",
        cta_url=task_url,
        sender_label=sender_label,
    )


def render_task_overdue_email(
    *,
    recipient_name: str | None,
    task_title: str,
    due_date_label: str,
    workspace_name: str,
    task_url: str,
    sender_label: str = "Workspace Notifications",
) -> RenderedEmail:
    return render_email_layout(
        email_type="task_overdue",
        subject=f"Task overdue: {task_title}",
        heading="Task Overdue",
        greeting=_greeting(recipient_name),
        paragraphs=[
            f"The task \"{task_title}\" has passed its due date and is not marked completed.",
        ],
        details=[
            ("Workspace", workspace_name),
            ("Task", task_title),
            ("Due Date", due_date_label),
        ],
        cta_label="Update Task",
        cta_url=task_url,
        sender_label=sender_label,
    )


def render_task_completed_email(
    *,
    recipient_name: str | None,
    task_title: str,
    completed_by_name: str,
    workspace_name: str,
    task_url: str,
    sender_label: str = "Workspace Notifications",
) -> RenderedEmail:
    return render_email_layout(
        email_type="task_completed",
        subject=f"Task completed: {task_title}",
        heading="Task Completed",
        greeting=_greeting(recipient_name),
        paragraphs=[
            f"{completed_by_name} marked the task \"{task_title}\" as completed.",
        ],
        details=[
            ("Workspace", workspace_name),
            ("Task", task_title),
            ("Completed By", completed_by_name),
        ],
        cta_label="View Task",
        cta_url=task_url,
        sender_label=sender_label,
    )


# --- D. Project Notifications ---

def render_project_assigned_email(
    *,
    recipient_name: str | None,
    project_name: str,
    project_description: str | None,
    added_by_name: str,
    due_date_label: str | None,
    workspace_name: str,
    project_url: str,
    sender_label: str = "Workspace Notifications",
) -> RenderedEmail:
    details = [
        ("Workspace", workspace_name),
        ("Project", project_name),
        ("Added By", added_by_name),
    ]
    if due_date_label:
        details.append(("Target Date", due_date_label))
    if project_description:
        details.append(("Description", project_description[:300]))

    return render_email_layout(
        email_type="project_assigned",
        subject=f"Added to project: {project_name}",
        heading="Project Assignment",
        greeting=_greeting(recipient_name),
        paragraphs=[
            f"{added_by_name} added you to the project \"{project_name}\".",
        ],
        details=details,
        cta_label="Open Project",
        cta_url=project_url,
        sender_label=sender_label,
    )


def render_project_update_email(
    *,
    recipient_name: str | None,
    project_name: str,
    updated_by_name: str,
    changes_summary: str,
    workspace_name: str,
    project_url: str,
    sender_label: str = "Workspace Notifications",
) -> RenderedEmail:
    return render_email_layout(
        email_type="project_updated",
        subject=f"Project updated: {project_name}",
        heading="Project Updated",
        greeting=_greeting(recipient_name),
        paragraphs=[
            f"{updated_by_name} updated important details on \"{project_name}\".",
        ],
        details=[
            ("Workspace", workspace_name),
            ("Project", project_name),
            ("Updated By", updated_by_name),
            ("Changes", changes_summary),
        ],
        cta_label="View Project",
        cta_url=project_url,
        sender_label=sender_label,
    )


def render_project_reminder_email(
    *,
    recipient_name: str | None,
    project_name: str,
    due_date_label: str,
    workspace_name: str,
    project_url: str,
    sender_label: str = "Workspace Notifications",
) -> RenderedEmail:
    return render_email_layout(
        email_type="project_reminder",
        subject=f"Project deadline approaching: {project_name}",
        heading="Project Deadline Reminder",
        greeting=_greeting(recipient_name),
        paragraphs=[
            f"The project \"{project_name}\" has an upcoming target date.",
        ],
        details=[
            ("Workspace", workspace_name),
            ("Project", project_name),
            ("Target Date", due_date_label),
        ],
        cta_label="Open Project",
        cta_url=project_url,
        sender_label=sender_label,
    )


def render_project_completed_email(
    *,
    recipient_name: str | None,
    project_name: str,
    completed_by_name: str,
    workspace_name: str,
    project_url: str,
    sender_label: str = "Workspace Notifications",
) -> RenderedEmail:
    return render_email_layout(
        email_type="project_completed",
        subject=f"Project completed: {project_name}",
        heading="Project Completed",
        greeting=_greeting(recipient_name),
        paragraphs=[
            f"{completed_by_name} marked the project \"{project_name}\" as completed.",
        ],
        details=[
            ("Workspace", workspace_name),
            ("Project", project_name),
            ("Completed By", completed_by_name),
        ],
        cta_label="View Project",
        cta_url=project_url,
        sender_label=sender_label,
    )


# --- E. Calendar & Event Notifications ---

def render_event_invitation_email(
    *,
    recipient_name: str | None,
    event_title: str,
    event_date: str,
    event_time: str,
    location_or_url: str | None,
    organizer_name: str,
    workspace_name: str,
    event_url: str,
    sender_label: str = "Workspace Notifications",
) -> RenderedEmail:
    details = [
        ("Workspace", workspace_name),
        ("Event", event_title),
        ("Date", event_date),
        ("Time", event_time),
        ("Organizer", organizer_name),
    ]
    if location_or_url:
        details.append(("Location / Link", location_or_url))

    return render_email_layout(
        email_type="event_invitation",
        subject=f"Event invitation: {event_title}",
        heading="Event Invitation",
        greeting=_greeting(recipient_name),
        paragraphs=[
            f"{organizer_name} invited you to the event \"{event_title}\".",
        ],
        details=details,
        cta_label="View Event",
        cta_url=event_url,
        sender_label=sender_label,
    )


def render_event_reminder_email(
    *,
    recipient_name: str | None,
    event_title: str,
    event_date: str,
    event_time: str,
    location_or_url: str | None,
    workspace_name: str,
    event_url: str,
    sender_label: str = "Workspace Notifications",
) -> RenderedEmail:
    details = [
        ("Workspace", workspace_name),
        ("Event", event_title),
        ("Date", event_date),
        ("Time", event_time),
    ]
    if location_or_url:
        details.append(("Location / Link", location_or_url))

    return render_email_layout(
        email_type="event_reminder",
        subject=f"Upcoming event reminder: {event_title}",
        heading="Event Reminder",
        greeting=_greeting(recipient_name),
        paragraphs=[
            f"Reminder: \"{event_title}\" is scheduled to start soon.",
        ],
        details=details,
        cta_label="Open Event",
        cta_url=event_url,
        sender_label=sender_label,
    )


def render_event_updated_email(
    *,
    recipient_name: str | None,
    event_title: str,
    event_date: str,
    event_time: str,
    location_or_url: str | None,
    updated_by_name: str,
    workspace_name: str,
    event_url: str,
    sender_label: str = "Workspace Notifications",
) -> RenderedEmail:
    details = [
        ("Workspace", workspace_name),
        ("Event", event_title),
        ("Date", event_date),
        ("Time", event_time),
        ("Updated By", updated_by_name),
    ]
    if location_or_url:
        details.append(("Location / Link", location_or_url))

    return render_email_layout(
        email_type="event_updated",
        subject=f"Event updated: {event_title}",
        heading="Event Details Updated",
        greeting=_greeting(recipient_name),
        paragraphs=[
            f"{updated_by_name} updated the details for \"{event_title}\".",
        ],
        details=details,
        cta_label="View Event",
        cta_url=event_url,
        sender_label=sender_label,
    )


def render_event_cancelled_email(
    *,
    recipient_name: str | None,
    event_title: str,
    event_date: str,
    event_time: str,
    cancelled_by_name: str,
    workspace_name: str,
    calendar_url: str,
    sender_label: str = "Workspace Notifications",
) -> RenderedEmail:
    return render_email_layout(
        email_type="event_cancelled",
        subject=f"Event cancelled: {event_title}",
        heading="Event Cancelled",
        greeting=_greeting(recipient_name),
        paragraphs=[
            f"The event \"{event_title}\" has been cancelled by {cancelled_by_name}.",
        ],
        details=[
            ("Workspace", workspace_name),
            ("Event", event_title),
            ("Scheduled Date", event_date),
            ("Scheduled Time", event_time),
            ("Cancelled By", cancelled_by_name),
        ],
        cta_label="Open Calendar",
        cta_url=calendar_url,
        sender_label=sender_label,
    )
