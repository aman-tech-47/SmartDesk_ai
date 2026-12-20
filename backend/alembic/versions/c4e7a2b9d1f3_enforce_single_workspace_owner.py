"""enforce single workspace owner

Revision ID: c4e7a2b9d1f3
Revises: 8b2f4c1a9d7e
Create Date: 2026-12-17 11:00:00.000000
"""
from typing import Sequence, Union

from alembic import context, op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'c4e7a2b9d1f3'
down_revision: Union[str, None] = '8b2f4c1a9d7e'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    if not context.is_offline_mode():
        connection = op.get_bind()
        duplicate_workspaces = connection.execute(
            sa.text(
                "SELECT workspace_id, COUNT(*) AS owner_count "
                "FROM workspace_members "
                "WHERE role = 'owner' "
                "GROUP BY workspace_id "
                "HAVING COUNT(*) > 1"
            )
        ).fetchall()
        missing_owner_workspaces = connection.execute(
            sa.text(
                "SELECT w.id FROM workspaces w "
                "LEFT JOIN workspace_members wm "
                "ON wm.workspace_id = w.id AND wm.role = 'owner' "
                "GROUP BY w.id "
                "HAVING COUNT(wm.id) = 0"
            )
        ).fetchall()
        mismatched_owner_workspaces = connection.execute(
            sa.text(
                "SELECT w.id, w.owner_id FROM workspaces w "
                "LEFT JOIN workspace_members wm "
                "ON wm.workspace_id = w.id "
                "AND wm.user_id = w.owner_id "
                "AND wm.role = 'owner' "
                "WHERE wm.id IS NULL"
            )
        ).fetchall()
        problems: list[str] = []
        if duplicate_workspaces:
            workspace_ids = ", ".join(
                str(row[0]) for row in duplicate_workspaces
            )
            problems.append(
                f"multiple owner memberships ({workspace_ids})"
            )
        if missing_owner_workspaces:
            workspace_ids = ", ".join(
                str(row[0]) for row in missing_owner_workspaces
            )
            problems.append(f"zero owner memberships ({workspace_ids})")
        if mismatched_owner_workspaces:
            workspace_ids = ", ".join(
                str(row[0]) for row in mismatched_owner_workspaces
            )
            problems.append(
                f"workspace.owner_id does not match owner membership ({workspace_ids})"
            )
        if problems:
            raise RuntimeError(
                "Cannot enforce one workspace owner: "
                + "; ".join(problems)
                + ". Repair owner memberships and owner_id values first."
            )

    op.create_index(
        "uq_workspace_members_single_owner",
        "workspace_members",
        ["workspace_id"],
        unique=True,
        postgresql_where=sa.text("role = 'owner'"),
        sqlite_where=sa.text("role = 'owner'"),
    )


def downgrade() -> None:
    op.drop_index(
        "uq_workspace_members_single_owner",
        table_name="workspace_members",
    )
