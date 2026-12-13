from uuid import UUID

from pydantic import BaseModel

from app.schemas.event import EventResponse
from app.schemas.project import ProjectResponse


class ReportTaskSummary(BaseModel):
    """Task completion metrics for the filtered report scope."""

    total: int
    todo: int
    in_progress: int
    blocked: int
    completed: int
    overdue: int
    completion_rate: int


class ReportSummaryResponse(BaseModel):
    """Simple MVP report summary for a workspace."""

    workspace_id: UUID
    task_summary: ReportTaskSummary
    projects: list[ProjectResponse]
    upcoming_events: list[EventResponse]
