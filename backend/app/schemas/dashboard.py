from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

from app.schemas.audit import AuditLogResponse
from app.schemas.event import EventResponse
from app.schemas.project import ProjectResponse
from app.schemas.task import TaskResponse

DashboardRange = Literal["today", "week", "month", "all"]


class DashboardTaskCounts(BaseModel):
    """Task status summary counts for a workspace."""

    total: int
    todo: int
    in_progress: int
    blocked: int
    completed: int
    overdue: int


class DashboardOverviewCounts(BaseModel):
    """Workspace-level counts shown on the Dashboard overview cards."""

    members: int
    active_projects: int
    upcoming_events: int


class DashboardMyWorkResponse(BaseModel):
    """Personal task groups for the logged-in workspace member."""

    assigned: list[TaskResponse]
    created: list[TaskResponse]
    recently_completed: list[TaskResponse]
    overdue: list[TaskResponse]
    due_soon: list[TaskResponse]


class DashboardSummaryResponse(BaseModel):
    """Workspace dashboard overview payload."""

    workspace_id: UUID
    counts: DashboardTaskCounts
    overview: DashboardOverviewCounts
    my_work: DashboardMyWorkResponse
    upcoming_deadlines: list[TaskResponse]
    overdue_deadlines: list[TaskResponse] = Field(default_factory=list)
    active_projects: list[ProjectResponse]
    upcoming_events: list[EventResponse]
    recent_activity: list[AuditLogResponse] = Field(default_factory=list)
