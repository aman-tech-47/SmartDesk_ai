"""add notification dedupe key

Revision ID: 8b2f4c1a9d7e
Revises: 14d52d832f2a
Create Date: 2026-12-17 10:00:00.000000
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '8b2f4c1a9d7e'
down_revision: Union[str, None] = '14d52d832f2a'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table('notifications', schema=None) as batch_op:
        batch_op.add_column(sa.Column('dedupe_key', sa.String(length=160), nullable=True))
        batch_op.create_unique_constraint('uq_notifications_dedupe_key', ['dedupe_key'])


def downgrade() -> None:
    with op.batch_alter_table('notifications', schema=None) as batch_op:
        batch_op.drop_constraint('uq_notifications_dedupe_key', type_='unique')
        batch_op.drop_column('dedupe_key')
