from datetime import datetime
from uuid import UUID

from pydantic import BaseModel

from app.schemas.task import TaskUserSummary


class AuditLogResponse(BaseModel):
    """Single workspace audit history entry."""

    id: UUID
    workspace_id: UUID
    action: str
    entity_type: str
    entity_id: str | None
    summary: str
    details: str | None
    actor: TaskUserSummary | None
    created_at: datetime
    resource_available: bool = False


class AuditLogListResponse(BaseModel):
    """Paginated audit history list."""

    items: list[AuditLogResponse]
    total: int
    page: int
    page_size: int
    total_pages: int
