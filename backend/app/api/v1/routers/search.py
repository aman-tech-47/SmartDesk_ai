from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.core.deps import require_workspace_member
from app.db.session import get_db
from app.models.workspace import WorkspaceMember
from app.schemas.search import GlobalSearchResponse
from app.services.search_service import search_workspace

router = APIRouter(prefix="/search", tags=["search"])


@router.get("", response_model=GlobalSearchResponse)
def global_search(
    workspace_id: UUID = Query(...),
    q: str = Query(..., min_length=1, max_length=120),
    limit: int = Query(default=5, ge=1, le=20),
    membership: WorkspaceMember = Depends(require_workspace_member),
    db: Session = Depends(get_db),
) -> GlobalSearchResponse:
    """Search tasks, projects, events, and notes within an authorized workspace."""
    return search_workspace(db, workspace_id, q, role=membership.role, limit=limit)
