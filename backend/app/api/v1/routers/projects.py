from uuid import UUID

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.core.deps import get_current_user, require_workspace_member
from app.db.session import get_db
from app.models.project import ProjectStatus
from app.models.user import User
from app.models.workspace import WorkspaceMember
from app.schemas.project import (
    ProjectCreateRequest,
    ProjectDetailResponse,
    ProjectListResponse,
    ProjectResponse,
    ProjectUpdateRequest,
)
from app.services.project_service import (
    archive_project,
    create_project,
    delete_project,
    get_project_detail,
    list_projects,
    restore_project,
    update_project,
)

router = APIRouter(prefix="/projects", tags=["projects"])


@router.get("", response_model=ProjectListResponse)
def get_projects(
    workspace_id: UUID = Query(...),
    search: str | None = Query(default=None),
    project_status: ProjectStatus | None = Query(default=None, alias="status"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    _: WorkspaceMember = Depends(require_workspace_member),
    db: Session = Depends(get_db),
) -> ProjectListResponse:
    """List paginated workspace projects with search and status filters."""
    return list_projects(
        db,
        workspace_id,
        current_user,
        search=search,
        status_filter=project_status,
        page=page,
        page_size=page_size,
    )


@router.post("", response_model=ProjectResponse, status_code=status.HTTP_201_CREATED)
def post_project(
    payload: ProjectCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ProjectResponse:
    """Create a project inside an authorized workspace."""
    return create_project(db, current_user, payload)


@router.get("/{project_id}", response_model=ProjectDetailResponse)
def get_project(
    project_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ProjectDetailResponse:
    """Return project details, members, and linked tasks."""
    return get_project_detail(db, project_id, current_user)


@router.patch("/{project_id}", response_model=ProjectResponse)
def patch_project(
    project_id: UUID,
    payload: ProjectUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ProjectResponse:
    """Update a project's metadata, status, dates, or members."""
    return update_project(db, project_id, current_user, payload)


@router.post("/{project_id}/archive", response_model=ProjectResponse)
def post_archive_project(
    project_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ProjectResponse:
    """Archive a project and its linked tasks (owner only)."""
    return archive_project(db, project_id, current_user)


@router.post("/{project_id}/restore", response_model=ProjectResponse)
def post_restore_project(
    project_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ProjectResponse:
    """Restore an archived project and eligible tasks (owner only)."""
    return restore_project(db, project_id, current_user)


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_project(
    project_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> None:
    """Projects cannot be deleted."""
    delete_project(db, project_id, current_user)
    return None
