from datetime import datetime
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.core.deps import require_workspace_member
from app.db.session import get_db
from app.models.workspace import WorkspaceMember
from app.schemas.calendar import CalendarResponse
from app.services.calendar_service import get_calendar_items

router = APIRouter(prefix="/calendar", tags=["calendar"])


@router.get("", response_model=CalendarResponse)
def get_calendar(
    workspace_id: UUID = Query(...),
    from_at: datetime = Query(..., alias="from"),
    to_at: datetime = Query(..., alias="to"),
    _: WorkspaceMember = Depends(require_workspace_member),
    db: Session = Depends(get_db),
) -> CalendarResponse:
    """Return dated tasks and overlapping events for the requested window."""
    return get_calendar_items(db, workspace_id, from_at, to_at)
