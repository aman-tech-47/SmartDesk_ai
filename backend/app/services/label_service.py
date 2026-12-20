from datetime import UTC, datetime
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.label import Label
from app.models.user import User
from app.models.workspace import WorkspaceMember, WorkspaceRole
from app.schemas.label import (
    LabelCreateRequest,
    LabelListResponse,
    LabelResponse,
    LabelUpdateRequest,
)
from app.services.audit_service import record_audit
from app.services.authorization import ensure_membership

MAX_LABELS_PER_WORKSPACE = 100


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def serialize_label(label: Label) -> LabelResponse:
    return LabelResponse(
        id=label.id,
        workspace_id=label.workspace_id,
        name=label.name,
        color=label.color,
        created_at=_ensure_utc(label.created_at),
        updated_at=_ensure_utc(label.updated_at),
    )


def _load_label_for_user_or_404(
    db: Session, label_id: UUID, current_user: User
) -> tuple[Label, WorkspaceMember]:
    row = db.execute(
        select(Label, WorkspaceMember)
        .join(
            WorkspaceMember,
            WorkspaceMember.workspace_id == Label.workspace_id,
        )
        .where(
            Label.id == label_id,
            WorkspaceMember.user_id == current_user.id,
        )
    ).first()
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Label not found.",
        )
    return row[0], row[1]


def _ensure_manage_labels(membership: WorkspaceMember) -> None:
    if membership.role not in (WorkspaceRole.OWNER, WorkspaceRole.ADMIN):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only workspace owners and admins can manage labels.",
        )


def list_labels(
    db: Session, workspace_id: UUID, current_user: User
) -> LabelListResponse:
    """List all labels in a workspace for any current member."""
    ensure_membership(db, workspace_id, current_user.id)
    labels = list(
        db.scalars(
            select(Label)
            .where(Label.workspace_id == workspace_id)
            .order_by(func.lower(Label.name).asc(), Label.id.asc())
        ).all()
    )
    return LabelListResponse(
        items=[serialize_label(label) for label in labels],
        total=len(labels),
    )


def create_label(
    db: Session, current_user: User, payload: LabelCreateRequest
) -> LabelResponse:
    """Create a workspace label (Owner/Admin only)."""
    membership = ensure_membership(db, payload.workspace_id, current_user.id)
    _ensure_manage_labels(membership)
    normalized = payload.name.lower()
    existing = db.scalar(
        select(Label.id).where(
            Label.workspace_id == payload.workspace_id,
            Label.name_normalized == normalized,
        )
    )
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A label with this name already exists in the workspace.",
        )
    total = (
        db.scalar(
            select(func.count(Label.id)).where(
                Label.workspace_id == payload.workspace_id
            )
        )
        or 0
    )
    if total >= MAX_LABELS_PER_WORKSPACE:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"A workspace can have at most {MAX_LABELS_PER_WORKSPACE} labels."
            ),
        )
    label = Label(
        workspace_id=payload.workspace_id,
        name=payload.name,
        name_normalized=normalized,
        color=payload.color,
        created_by_id=current_user.id,
    )
    db.add(label)
    db.flush()
    record_audit(
        db,
        workspace_id=payload.workspace_id,
        actor_id=current_user.id,
        action="label.created",
        entity_type="label",
        entity_id=str(label.id),
        summary=f'Created label "{label.name}"',
    )
    db.commit()
    db.refresh(label)
    return serialize_label(label)


def update_label(
    db: Session,
    label_id: UUID,
    current_user: User,
    payload: LabelUpdateRequest,
) -> LabelResponse:
    """Edit a workspace label (Owner/Admin only)."""
    label, membership = _load_label_for_user_or_404(db, label_id, current_user)
    _ensure_manage_labels(membership)
    fields = payload.model_fields_set
    changes: list[str] = []
    if "name" in fields:
        if payload.name is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Label name cannot be null.",
            )
        normalized = payload.name.lower()
        if normalized != label.name_normalized:
            duplicate = db.scalar(
                select(Label.id).where(
                    Label.workspace_id == label.workspace_id,
                    Label.name_normalized == normalized,
                    Label.id != label.id,
                )
            )
            if duplicate is not None:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="A label with this name already exists in the workspace.",
                )
        if payload.name != label.name:
            changes.append("name")
        label.name = payload.name
        label.name_normalized = normalized
    if "color" in fields:
        if payload.color != label.color:
            changes.append("color")
        label.color = payload.color
    if not changes:
        return serialize_label(label)
    record_audit(
        db,
        workspace_id=label.workspace_id,
        actor_id=current_user.id,
        action="label.updated",
        entity_type="label",
        entity_id=str(label.id),
        summary=f'Updated label "{label.name}"',
        details=", ".join(changes),
    )
    db.add(label)
    db.commit()
    db.refresh(label)
    return serialize_label(label)


def delete_label(db: Session, label_id: UUID, current_user: User) -> None:
    """Delete a workspace label and its task links (Owner/Admin only)."""
    label, membership = _load_label_for_user_or_404(db, label_id, current_user)
    _ensure_manage_labels(membership)
    label_name = label.name
    workspace_id = label.workspace_id
    db.delete(label)
    record_audit(
        db,
        workspace_id=workspace_id,
        actor_id=current_user.id,
        action="label.deleted",
        entity_type="label",
        entity_id=str(label_id),
        summary=f'Deleted label "{label_name}"',
    )
    db.commit()
