from uuid import UUID

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.core.deps import get_current_user, require_workspace_member
from app.db.session import get_db
from app.models.task import TaskPriority, TaskStatus
from app.models.user import User
from app.models.workspace import WorkspaceMember
from app.schemas.task import (
    TaskCreateRequest,
    TaskDueFilter,
    TaskListResponse,
    TaskResponse,
    TaskUpdateRequest,
)
from app.services.task_service import (
    create_task,
    delete_task,
    get_task,
    list_tasks,
    update_task,
)

router = APIRouter(prefix="/tasks", tags=["tasks"])


@router.get("", response_model=TaskListResponse)
def get_tasks(
    workspace_id: UUID = Query(...),
    search: str | None = Query(default=None),
    task_status: TaskStatus | None = Query(default=None, alias="status"),
    priority: TaskPriority | None = Query(default=None),
    assignee_id: UUID | None = Query(default=None),
    assigned_to_me: bool = Query(default=False),
    project_id: UUID | None = Query(default=None),
    event_id: UUID | None = Query(default=None),
    due_filter: TaskDueFilter | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    _: WorkspaceMember = Depends(require_workspace_member),
    db: Session = Depends(get_db),
) -> TaskListResponse:
    """List workspace tasks with search, filters, and pagination."""
    return list_tasks(
        db,
        workspace_id,
        current_user,
        search=search,
        status_filter=task_status,
        priority_filter=priority,
        assignee_id=assignee_id,
        assigned_to_me=assigned_to_me,
        project_id=project_id,
        event_id=event_id,
        due_filter=due_filter,
        page=page,
        page_size=page_size,
    )


@router.post("", response_model=TaskResponse, status_code=status.HTTP_201_CREATED)
def post_task(
    payload: TaskCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TaskResponse:
    """Create a task inside an authorized workspace."""
    return create_task(db, current_user, payload)


@router.get("/{task_id}", response_model=TaskResponse)
def get_task_detail(
    task_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TaskResponse:
    """Return details for a single task."""
    return get_task(db, task_id, current_user)


@router.patch("/{task_id}", response_model=TaskResponse)
def patch_task(
    task_id: UUID,
    payload: TaskUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TaskResponse:
    """Update a task's fields, status, priority, due date, or assignee."""
    return update_task(db, task_id, current_user, payload)


@router.delete("/{task_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_task(
    task_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> None:
    """Delete a task from its workspace."""
    delete_task(db, task_id, current_user)
    return None
