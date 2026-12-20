"""phase 7 remove labels

Revision ID: c8f3a1d6e4b2
Revises: 9c4e7f1a2b3d
Create Date: 2026-12-20 00:00:00.000000

Why required:
- Labels were removed from Zuno because projects, tasks, priorities and due
  dates already cover the organization needs.
- This migration removes only the label tables, their indexes and constraints
  created by revision 9c4e7f1a2b3d. All task rows and unrelated tables remain
  unchanged.

Downgrade recreates the empty label tables for schema compatibility only.
It cannot restore label data removed by upgrade.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "c8f3a1d6e4b2"
down_revision: Union[str, None] = "9c4e7f1a2b3d"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("task_labels", schema=None) as batch_op:
        batch_op.drop_index("ix_task_labels_label_id")
        batch_op.drop_index(batch_op.f("ix_task_labels_task_id"))
    op.drop_table("task_labels")

    with op.batch_alter_table("labels", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_labels_created_by_id"))
        batch_op.drop_index(batch_op.f("ix_labels_workspace_id"))
    op.drop_table("labels")


def downgrade() -> None:
    op.create_table(
        "labels",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=60), nullable=False),
        sa.Column("name_normalized", sa.String(length=60), nullable=False),
        sa.Column("color", sa.String(length=20), nullable=True),
        sa.Column("created_by_id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["workspace_id"], ["workspaces.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["created_by_id"], ["users.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "workspace_id", "name_normalized", name="uq_labels_workspace_name"
        ),
    )
    with op.batch_alter_table("labels", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_labels_workspace_id"), ["workspace_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_labels_created_by_id"), ["created_by_id"], unique=False)

    op.create_table(
        "task_labels",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("task_id", sa.Uuid(), nullable=False),
        sa.Column("label_id", sa.Uuid(), nullable=False),
        sa.Column("created_by_id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["task_id"], ["tasks.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["label_id"], ["labels.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["created_by_id"], ["users.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("task_id", "label_id", name="uq_task_labels_pair"),
    )
    with op.batch_alter_table("task_labels", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_task_labels_task_id"), ["task_id"], unique=False)
        batch_op.create_index("ix_task_labels_label_id", ["label_id"], unique=False)
