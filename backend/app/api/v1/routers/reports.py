from datetime import date
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.core.deps import require_workspace_member
from app.db.session import get_db
from app.models.workspace import WorkspaceMember
from app.schemas.report import ReportSummaryResponse
from app.services.report_service import export_report_csv, get_report_summary

router = APIRouter(prefix="/reports", tags=["reports"])


@router.get("/summary", response_model=ReportSummaryResponse)
def report_summary(
    workspace_id: UUID = Query(...),
    member_id: UUID | None = Query(default=None),
    from_date: date | None = Query(default=None),
    to_date: date | None = Query(default=None),
    _: WorkspaceMember = Depends(require_workspace_member),
    db: Session = Depends(get_db),
) -> ReportSummaryResponse:
    """Return task completion, project progress, and upcoming event summaries."""
    return get_report_summary(
        db,
        workspace_id,
        member_id=member_id,
        from_date=from_date,
        to_date=to_date,
    )


@router.get("/export")
def report_export_csv(
    workspace_id: UUID = Query(...),
    member_id: UUID | None = Query(default=None),
    from_date: date | None = Query(default=None),
    to_date: date | None = Query(default=None),
    _: WorkspaceMember = Depends(require_workspace_member),
    db: Session = Depends(get_db),
) -> Response:
    """Export filtered workspace tasks as a downloadable CSV file."""
    csv_text = export_report_csv(
        db,
        workspace_id,
        member_id=member_id,
        from_date=from_date,
        to_date=to_date,
    )
    return Response(
        content=csv_text,
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": 'attachment; filename="smartdesk-report.csv"'
        },
    )
