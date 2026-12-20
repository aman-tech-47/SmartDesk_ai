from datetime import UTC, datetime
from math import ceil
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, selectinload

from app.core.permissions import Capability
from app.models.note import Note
from app.models.user import User
from app.models.workspace import WorkspaceMember
from app.schemas.note import (
    NoteCreateRequest,
    NoteListResponse,
    NoteResponse,
    NoteUpdateRequest,
)
from app.schemas.task import TaskEventSummary, TaskProjectSummary
from app.services.audit_service import record_audit
from app.services.authorization import ensure_workspace_capability
from app.services.task_service import (
    ensure_utc,
    user_summary,
    validate_project_and_event,
)


def serialize_note(note: Note) -> NoteResponse:
    """Convert an ORM Note instance into a NoteResponse."""
    now = datetime.now(UTC)
    return NoteResponse(
        id=note.id,
        workspace_id=note.workspace_id,
        title=note.title,
        content=note.content,
        project=(
            TaskProjectSummary(id=note.project.id, name=note.project.name)
            if note.project is not None
            else None
        ),
        event=(
            TaskEventSummary(id=note.event.id, title=note.event.title)
            if note.event is not None
            else None
        ),
        created_by=user_summary(note.created_by),
        created_at=ensure_utc(note.created_at) or now,
        updated_at=ensure_utc(note.updated_at) or now,
    )


def _note_load_options():
    return (
        selectinload(Note.created_by),
        selectinload(Note.project),
        selectinload(Note.event),
    )


def _load_note_for_user_or_404(
    db: Session, note_id: UUID, current_user: User
) -> Note:
    """Load a note only when the user belongs to its workspace (else 404)."""
    note = db.scalar(
        select(Note)
        .join(
            WorkspaceMember,
            WorkspaceMember.workspace_id == Note.workspace_id,
        )
        .options(*_note_load_options())
        .where(
            Note.id == note_id,
            WorkspaceMember.user_id == current_user.id,
        )
    )
    if note is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Note not found.",
        )
    return note


def list_notes(
    db: Session,
    workspace_id: UUID,
    current_user: User,
    *,
    search: str | None = None,
    project_id: UUID | None = None,
    event_id: UUID | None = None,
    page: int = 1,
    page_size: int = 20,
) -> NoteListResponse:
    """List paginated notes in a workspace with search and link filters."""
    ensure_workspace_capability(
        db, workspace_id, current_user.id, Capability.NOTE_VIEW
    )
    conditions = [Note.workspace_id == workspace_id]
    if search and search.strip():
        pattern = f"%{search.strip()}%"
        conditions.append(
            or_(Note.title.ilike(pattern), Note.content.ilike(pattern))
        )
    if project_id is not None:
        conditions.append(Note.project_id == project_id)
    if event_id is not None:
        conditions.append(Note.event_id == event_id)

    total = db.scalar(select(func.count(Note.id)).where(*conditions)) or 0
    total_pages = max(1, ceil(total / page_size)) if total > 0 else 1

    rows = db.scalars(
        select(Note)
        .options(*_note_load_options())
        .where(*conditions)
        .order_by(Note.updated_at.desc(), Note.created_at.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()

    return NoteListResponse(
        items=[serialize_note(note) for note in rows],
        total=int(total),
        page=page,
        page_size=page_size,
        total_pages=total_pages,
    )


def create_note(
    db: Session, current_user: User, payload: NoteCreateRequest
) -> NoteResponse:
    """Create a note inside an authorized workspace."""
    ensure_workspace_capability(
        db, payload.workspace_id, current_user.id, Capability.NOTE_CREATE
    )
    validate_project_and_event(
        db, payload.workspace_id, payload.project_id, payload.event_id
    )

    note = Note(
        workspace_id=payload.workspace_id,
        project_id=payload.project_id,
        event_id=payload.event_id,
        title=payload.title,
        content=payload.content,
        created_by_id=current_user.id,
    )
    db.add(note)
    db.flush()
    record_audit(
        db,
        workspace_id=payload.workspace_id,
        actor_id=current_user.id,
        action="note.created",
        entity_type="note",
        entity_id=str(note.id),
        summary=f'Created note "{note.title}"',
    )
    db.commit()

    loaded = _load_note_for_user_or_404(db, note.id, current_user)
    return serialize_note(loaded)


def get_note(db: Session, note_id: UUID, current_user: User) -> NoteResponse:
    """Fetch a single note after verifying workspace membership and access."""
    note = _load_note_for_user_or_404(db, note_id, current_user)
    ensure_workspace_capability(
        db, note.workspace_id, current_user.id, Capability.NOTE_VIEW
    )
    return serialize_note(note)


def _ensure_note_creator(note: Note, current_user: User) -> None:
    if note.created_by_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the note creator can modify this note.",
        )


def update_note(
    db: Session, note_id: UUID, current_user: User, payload: NoteUpdateRequest
) -> NoteResponse:
    """Partially update a note; only its creator may edit it."""
    note = _load_note_for_user_or_404(db, note_id, current_user)
    ensure_workspace_capability(
        db, note.workspace_id, current_user.id, Capability.NOTE_VIEW
    )
    _ensure_note_creator(note, current_user)

    fields = payload.model_fields_set
    changed: list[str] = []

    if "title" in fields:
        if payload.title is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Note title cannot be empty.",
            )
        if payload.title != note.title:
            changed.append("title")
        note.title = payload.title

    if "content" in fields:
        new_content = payload.content or ""
        if new_content != note.content:
            changed.append("content")
        note.content = new_content

    if "project_id" in fields:
        if payload.project_id != note.project_id:
            validate_project_and_event(db, note.workspace_id, payload.project_id, None)
            changed.append("project")
        note.project_id = payload.project_id

    if "event_id" in fields:
        if payload.event_id != note.event_id:
            validate_project_and_event(db, note.workspace_id, None, payload.event_id)
            changed.append("event")
        note.event_id = payload.event_id

    if changed:
        record_audit(
            db,
            workspace_id=note.workspace_id,
            actor_id=current_user.id,
            action="note.updated",
            entity_type="note",
            entity_id=str(note.id),
            summary=f'Updated note "{note.title}"',
            details=", ".join(changed),
        )

    db.add(note)
    db.commit()

    refreshed = _load_note_for_user_or_404(db, note.id, current_user)
    return serialize_note(refreshed)


def delete_note(db: Session, note_id: UUID, current_user: User) -> None:
    """Delete a note; only its creator may delete it."""
    note = _load_note_for_user_or_404(db, note_id, current_user)
    ensure_workspace_capability(
        db, note.workspace_id, current_user.id, Capability.NOTE_VIEW
    )
    _ensure_note_creator(note, current_user)
    record_audit(
        db,
        workspace_id=note.workspace_id,
        actor_id=current_user.id,
        action="note.deleted",
        entity_type="note",
        entity_id=str(note.id),
        summary=f'Deleted note "{note.title}"',
    )
    db.delete(note)
    db.commit()
