"""add reminder channel state and pending invitation uniqueness

Revision ID: e1a7c3d9b5f2
Revises: c4e7a2b9d1f3
Create Date: 2026-12-17 12:00:00.000000
"""
from typing import Sequence, Union

from alembic import context, op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'e1a7c3d9b5f2'
down_revision: Union[str, None] = 'c4e7a2b9d1f3'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    if not context.is_offline_mode():
        connection = op.get_bind()
        duplicate_invites = connection.execute(
            sa.text(
                "SELECT workspace_id, lower(email), COUNT(*) "
                "FROM workspace_invitations "
                "WHERE status = 'pending' "
                "GROUP BY workspace_id, lower(email) "
                "HAVING COUNT(*) > 1"
            )
        ).fetchall()
        if duplicate_invites:
            details = ", ".join(
                f"{row[0]} / {row[1]} ({row[2]} pending)"
                for row in duplicate_invites
            )
            raise RuntimeError(
                "Cannot create unique pending invitation index: duplicate "
                f"pending invitations exist ({details}). Revoke or delete "
                "duplicates first."
            )

    op.create_index(
        "uq_workspace_pending_invitation_email",
        "workspace_invitations",
        ["workspace_id", "email"],
        unique=True,
        postgresql_where=sa.text("status = 'pending'"),
        sqlite_where=sa.text("status = 'pending'"),
    )

    with op.batch_alter_table("reminder_dispatches") as batch_op:
        batch_op.add_column(
            sa.Column("email_completed_at", sa.DateTime(timezone=True), nullable=True)
        )
        batch_op.add_column(
            sa.Column(
                "notification_completed_at",
                sa.DateTime(timezone=True),
                nullable=True,
            )
        )
    op.execute(
        sa.text(
            "UPDATE reminder_dispatches "
            "SET email_completed_at = sent_at, "
            "notification_completed_at = sent_at "
            "WHERE email_completed_at IS NULL "
            "AND notification_completed_at IS NULL"
        )
    )


def downgrade() -> None:
    with op.batch_alter_table("reminder_dispatches") as batch_op:
        batch_op.drop_column("notification_completed_at")
        batch_op.drop_column("email_completed_at")
    op.drop_index(
        "uq_workspace_pending_invitation_email",
        table_name="workspace_invitations",
    )
