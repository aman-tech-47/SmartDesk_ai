from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.core.deps import require_workspace_member
from app.db.session import get_db
from app.models.workspace import WorkspaceMember
from app.schemas.dashboard import DashboardSummaryResponse
from app.services.dashboard_service import get_dashboard_summary

router = APIRouter(prefix="/dashboard", tags=["dashboard"])


@router.get("/summary", response_model=DashboardSummaryResponse)
def dashboard_summary(
    workspace_id: UUID = Query(...),
    range_days: int | None = Query(default=None, ge=1, le=365),
    _: WorkspaceMember = Depends(require_workspace_member),
    db: Session = Depends(get_db),
) -> DashboardSummaryResponse:
    """Return live task counts and upcoming deadlines for a workspace."""
    return get_dashboard_summary(db, workspace_id, range_days=range_days)
