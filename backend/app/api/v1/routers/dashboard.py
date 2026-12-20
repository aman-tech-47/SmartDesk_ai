from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.core.deps import get_current_user, require_workspace_member
from app.db.session import get_db
from app.models.user import User
from app.models.workspace import WorkspaceMember
from app.schemas.dashboard import DashboardRange, DashboardSummaryResponse
from app.services.dashboard_service import get_dashboard_summary

router = APIRouter(prefix="/dashboard", tags=["dashboard"])


@router.get("/summary", response_model=DashboardSummaryResponse)
def dashboard_summary(
    workspace_id: UUID = Query(...),
    range_days: int | None = Query(default=None, ge=1, le=365),
    range_key: DashboardRange | None = Query(default=None, alias="range"),
    current_user: User = Depends(get_current_user),
    _: WorkspaceMember = Depends(require_workspace_member),
    db: Session = Depends(get_db),
) -> DashboardSummaryResponse:
    """Return workspace overview counts, personal work, deadlines, and activity."""
    return get_dashboard_summary(
        db,
        workspace_id,
        current_user,
        range_days=range_days,
        range_key=range_key,
    )
