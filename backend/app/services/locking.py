from uuid import UUID

from sqlalchemy import bindparam, text
from sqlalchemy.orm import Session

from app.db.session import Base


def acquire_sqlite_write_lock(db: Session, model: type[Base], row_id: UUID) -> None:
    """Serialize row-critical work on SQLite, which ignores SELECT FOR UPDATE."""
    bind = db.get_bind()
    if bind is None or bind.dialect.name != "sqlite":
        return
    column = model.__table__.c.id
    statement = text(
        f'UPDATE "{model.__tablename__}" SET id = id WHERE id = :row_id'
    ).bindparams(bindparam("row_id", value=row_id, type_=column.type))
    db.execute(statement)
