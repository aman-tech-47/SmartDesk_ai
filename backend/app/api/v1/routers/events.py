from datetime import datetime
from uuid import UUID

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.core.deps import get_current_user, require_workspace_member
from app.db.session import get_db
from app.models.user import User
from app.models.workspace import WorkspaceMember
from app.schemas.event import (
    EventCreateRequest,
    EventDetailResponse,
    EventListResponse,
    EventResponse,
    EventTimeFilter,
    EventUpdateRequest,
)
from app.services.event_service import (
    archive_event,
    create_event,
    delete_event,
    get_event_detail,
    list_events,
    restore_event,
    update_event,
)

router = APIRouter(prefix="/events", tags=["events"])


@router.get("", response_model=EventListResponse)
def get_events(
    workspace_id: UUID = Query(...),
    search: str | None = Query(default=None),
    time_filter: EventTimeFilter = Query(default="all"),
    from_date: datetime | None = Query(default=None),
    to_date: datetime | None = Query(default=None),
    archived: bool = Query(default=False),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    _: WorkspaceMember = Depends(require_workspace_member),
    db: Session = Depends(get_db),
) -> EventListResponse:
    """List paginated workspace events with search and date/time filters."""
    return list_events(
        db,
        workspace_id,
        current_user,
        search=search,
        time_filter=time_filter,
        from_date=from_date,
        to_date=to_date,
        archived=archived,
        page=page,
        page_size=page_size,
    )


@router.post("", response_model=EventResponse, status_code=status.HTTP_201_CREATED)
def post_event(
    payload: EventCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> EventResponse:
    """Create a scheduled event inside an authorized workspace."""
    return create_event(db, current_user, payload)


@router.get("/{event_id}", response_model=EventDetailResponse)
def get_event(
    event_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> EventDetailResponse:
    """Return event details, participants, and preparation tasks."""
    return get_event_detail(db, event_id, current_user)


@router.patch("/{event_id}", response_model=EventResponse)
def patch_event(
    event_id: UUID,
    payload: EventUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> EventResponse:
    """Update an event's schedule, timezone, location, or participants."""
    return update_event(db, event_id, current_user, payload)


@router.post("/{event_id}/archive", response_model=EventResponse)
def post_archive_event(
    event_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> EventResponse:
    """Archive an event and its linked preparation tasks (owner only)."""
    return archive_event(db, event_id, current_user)


@router.post("/{event_id}/restore", response_model=EventResponse)
def post_restore_event(
    event_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> EventResponse:
    """Restore an archived event and eligible tasks (owner only)."""
    return restore_event(db, event_id, current_user)


@router.delete("/{event_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_event(
    event_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> None:
    """Events cannot be deleted."""
    delete_event(db, event_id, current_user)
    return None
