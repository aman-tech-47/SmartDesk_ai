from uuid import UUID

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.core.deps import get_current_user, require_workspace_member
from app.db.session import get_db
from app.models.user import User
from app.models.workspace import WorkspaceMember
from app.schemas.note import (
    NoteCreateRequest,
    NoteListResponse,
    NoteResponse,
    NoteUpdateRequest,
)
from app.services.note_service import (
    create_note,
    delete_note,
    get_note,
    list_notes,
    update_note,
)

router = APIRouter(prefix="/notes", tags=["notes"])


@router.get("", response_model=NoteListResponse)
def get_notes(
    workspace_id: UUID = Query(...),
    search: str | None = Query(default=None),
    project_id: UUID | None = Query(default=None),
    event_id: UUID | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    _: WorkspaceMember = Depends(require_workspace_member),
    db: Session = Depends(get_db),
) -> NoteListResponse:
    """List paginated workspace notes with search and project/event filters."""
    return list_notes(
        db,
        workspace_id,
        current_user,
        search=search,
        project_id=project_id,
        event_id=event_id,
        page=page,
        page_size=page_size,
    )


@router.post("", response_model=NoteResponse, status_code=status.HTTP_201_CREATED)
def post_note(
    payload: NoteCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> NoteResponse:
    """Create a note inside an authorized workspace."""
    return create_note(db, current_user, payload)


@router.get("/{note_id}", response_model=NoteResponse)
def get_note_detail(
    note_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> NoteResponse:
    """Return details for a single note."""
    return get_note(db, note_id, current_user)


@router.patch("/{note_id}", response_model=NoteResponse)
def patch_note(
    note_id: UUID,
    payload: NoteUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> NoteResponse:
    """Update a note's title, content, or linked project/event."""
    return update_note(db, note_id, current_user, payload)


@router.delete("/{note_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_note(
    note_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> None:
    """Delete a note from its workspace."""
    delete_note(db, note_id, current_user)
    return None
