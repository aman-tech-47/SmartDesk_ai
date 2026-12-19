from datetime import UTC, datetime
from math import ceil
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.models.audit_log import AuditLog
from app.models.user import User
from app.schemas.audit import AuditLogListResponse, AuditLogResponse
from app.schemas.task import TaskUserSummary
from app.services.authorization import ensure_membership


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def record_audit(
    db: Session,
    *,
    workspace_id: UUID,
    actor_id: UUID | None,
    action: str,
    entity_type: str,
    entity_id: str | None,
    summary: str,
    details: str | None = None,
) -> AuditLog:
    """Queue an audit entry inside the caller's transaction."""
    entry = AuditLog(
        workspace_id=workspace_id,
        actor_id=actor_id,
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        summary=summary[:500],
        details=details,
    )
    db.add(entry)
    return entry


def serialize_audit_log(entry: AuditLog) -> AuditLogResponse:
    actor = entry.actor
    return AuditLogResponse(
        id=entry.id,
        workspace_id=entry.workspace_id,
        action=entry.action,
        entity_type=entry.entity_type,
        entity_id=entry.entity_id,
        summary=entry.summary,
        details=entry.details,
        actor=(
            TaskUserSummary(
                user_id=actor.id,
                full_name=actor.full_name,
                email=actor.email,
            )
            if actor is not None
            else None
        ),
        created_at=_ensure_utc(entry.created_at),
    )


def list_audit_logs(
    db: Session,
    workspace_id: UUID,
    current_user: User,
    *,
    page: int = 1,
    page_size: int = 20,
) -> AuditLogListResponse:
    """List workspace audit entries; every workspace role may view them."""
    ensure_membership(db, workspace_id, current_user.id)
    total = db.scalar(
        select(func.count(AuditLog.id)).where(AuditLog.workspace_id == workspace_id)
    ) or 0
    total_pages = max(1, ceil(total / page_size)) if total > 0 else 1
    rows = db.scalars(
        select(AuditLog)
        .options(selectinload(AuditLog.actor))
        .where(AuditLog.workspace_id == workspace_id)
        .order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return AuditLogListResponse(
        items=[serialize_audit_log(row) for row in rows],
        total=int(total),
        page=page,
        page_size=page_size,
        total_pages=total_pages,
    )
