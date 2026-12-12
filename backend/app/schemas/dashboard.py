from uuid import UUID

from pydantic import BaseModel

from app.schemas.task import TaskResponse


class DashboardTaskCounts(BaseModel):
    """Task status summary counts for a workspace."""

    total: int
    todo: int
    in_progress: int
    blocked: int
    completed: int
    overdue: int


class DashboardSummaryResponse(BaseModel):
    """Workspace dashboard overview payload."""

    workspace_id: UUID
    counts: DashboardTaskCounts
    upcoming_deadlines: list[TaskResponse]
