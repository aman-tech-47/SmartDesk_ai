from uuid import UUID

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.core.deps import get_current_user, require_workspace_member
from app.db.session import get_db
from app.models.task import TaskPriority, TaskStatus
from app.models.user import User
from app.models.workspace import WorkspaceMember
from app.schemas.task import (
    TaskChecklistItemCreateRequest,
    TaskChecklistItemResponse,
    TaskChecklistItemUpdateRequest,
    TaskCommentCreateRequest,
    TaskCommentListResponse,
    TaskCommentResponse,
    TaskCommentUpdateRequest,
    TaskCreateRequest,
    TaskDependencyCreateRequest,
    TaskDependencyListResponse,
    TaskDueFilter,
    TaskListResponse,
    TaskOrder,
    TaskResponse,
    TaskSort,
    TaskUpdateRequest,
)
from app.services import task_collab_service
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
    unassigned: bool = Query(default=False),
    created_by_id: UUID | None = Query(default=None),
    created_by_me: bool = Query(default=False),
    label_id: UUID | None = Query(default=None),
    project_id: UUID | None = Query(default=None),
    event_id: UUID | None = Query(default=None),
    due_filter: TaskDueFilter | None = Query(default=None),
    timezone_offset_minutes: int | None = Query(
        default=None, ge=-840, le=840
    ),
    sort: TaskSort = Query(default="due_date"),
    order: TaskOrder | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    _: WorkspaceMember = Depends(require_workspace_member),
    db: Session = Depends(get_db),
) -> TaskListResponse:
    """List workspace tasks with search, filters, sorting, and pagination."""
    return list_tasks(
        db,
        workspace_id,
        current_user,
        search=search,
        status_filter=task_status,
        priority_filter=priority,
        assignee_id=assignee_id,
        assigned_to_me=assigned_to_me,
        unassigned=unassigned,
        created_by_id=created_by_id,
        created_by_me=created_by_me,
        label_id=label_id,
        project_id=project_id,
        event_id=event_id,
        due_filter=due_filter,
        timezone_offset_minutes=timezone_offset_minutes,
        sort=sort,
        order=order,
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
    """Update a task's fields, labels, status, priority, due date, or assignee."""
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


# ---------------------------------------------------------------------------
# Checklist endpoints
# ---------------------------------------------------------------------------


@router.get(
    "/{task_id}/checklist", response_model=list[TaskChecklistItemResponse]
)
def get_task_checklist(
    task_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[TaskChecklistItemResponse]:
    """List checklist items for a task."""
    return task_collab_service.list_checklist(db, task_id, current_user)


@router.post(
    "/{task_id}/checklist",
    response_model=TaskChecklistItemResponse,
    status_code=status.HTTP_201_CREATED,
)
def post_task_checklist_item(
    task_id: UUID,
    payload: TaskChecklistItemCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TaskChecklistItemResponse:
    """Add a checklist item to a task."""
    return task_collab_service.add_checklist_item(
        db, task_id, current_user, payload
    )


@router.patch(
    "/{task_id}/checklist/{item_id}", response_model=TaskChecklistItemResponse
)
def patch_task_checklist_item(
    task_id: UUID,
    item_id: UUID,
    payload: TaskChecklistItemUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TaskChecklistItemResponse:
    """Rename or toggle a checklist item."""
    return task_collab_service.update_checklist_item(
        db, task_id, item_id, current_user, payload
    )


@router.delete(
    "/{task_id}/checklist/{item_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_task_checklist_item(
    task_id: UUID,
    item_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> None:
    """Delete a checklist item."""
    task_collab_service.delete_checklist_item(db, task_id, item_id, current_user)


# ---------------------------------------------------------------------------
# Dependency endpoints
# ---------------------------------------------------------------------------


@router.get(
    "/{task_id}/dependencies", response_model=TaskDependencyListResponse
)
def get_task_dependencies(
    task_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TaskDependencyListResponse:
    """Return blocking and blocked-by tasks for a task."""
    return task_collab_service.list_dependencies(db, task_id, current_user)


@router.post(
    "/{task_id}/dependencies", response_model=TaskDependencyListResponse
)
def post_task_dependency(
    task_id: UUID,
    payload: TaskDependencyCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TaskDependencyListResponse:
    """Add a dependency: this task is blocked by the given task."""
    return task_collab_service.add_dependency(
        db, task_id, current_user, payload
    )


@router.delete(
    "/{task_id}/dependencies/{depends_on_task_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_task_dependency(
    task_id: UUID,
    depends_on_task_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> None:
    """Remove a dependency link from a task."""
    task_collab_service.remove_dependency(
        db, task_id, depends_on_task_id, current_user
    )


# ---------------------------------------------------------------------------
# Comment endpoints
# ---------------------------------------------------------------------------


@router.get(
    "/{task_id}/comments", response_model=TaskCommentListResponse
)
def get_task_comments(
    task_id: UUID,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TaskCommentListResponse:
    """List task comments in chronological order."""
    return task_collab_service.list_comments(
        db, task_id, current_user, page=page, page_size=page_size
    )


@router.post(
    "/{task_id}/comments",
    response_model=TaskCommentResponse,
    status_code=status.HTTP_201_CREATED,
)
def post_task_comment(
    task_id: UUID,
    payload: TaskCommentCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TaskCommentResponse:
    """Add a comment to a task."""
    return task_collab_service.add_comment(db, task_id, current_user, payload)


@router.patch(
    "/{task_id}/comments/{comment_id}", response_model=TaskCommentResponse
)
def patch_task_comment(
    task_id: UUID,
    comment_id: UUID,
    payload: TaskCommentUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TaskCommentResponse:
    """Edit your own comment."""
    return task_collab_service.update_comment(
        db, task_id, comment_id, current_user, payload
    )


@router.delete(
    "/{task_id}/comments/{comment_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_task_comment(
    task_id: UUID,
    comment_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> None:
    """Delete your own comment."""
    task_collab_service.delete_comment(db, task_id, comment_id, current_user)
