from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.models.event import Event
from app.models.note import Note
from app.models.project import Project
from app.models.task import Task
from app.models.workspace import WorkspaceRole
from app.schemas.search import GlobalSearchResponse, SearchResultItem


def search_workspace(
    db: Session,
    workspace_id: UUID,
    query: str,
    *,
    role: WorkspaceRole,
    limit: int = 5,
) -> GlobalSearchResponse:
    """Search tasks, projects, events, and notes within a workspace."""
    cleaned = query.strip()
    pattern = f"%{cleaned}%"
    results: list[SearchResultItem] = []

    tasks = db.scalars(
        select(Task)
        .where(
            Task.workspace_id == workspace_id,
            Task.archived_at.is_(None),
            or_(Task.title.ilike(pattern), Task.description.ilike(pattern)),
        )
        .order_by(Task.updated_at.desc())
        .limit(limit)
    ).all()
    for task in tasks:
        results.append(
            SearchResultItem(
                entity_type="task",
                id=task.id,
                title=task.title,
                subtitle=f"Task · {task.status.value.replace('_', ' ')}",
            )
        )

    projects = db.scalars(
        select(Project)
        .where(
            Project.workspace_id == workspace_id,
            Project.archived_at.is_(None),
            or_(Project.name.ilike(pattern), Project.description.ilike(pattern)),
        )
        .order_by(Project.updated_at.desc())
        .limit(limit)
    ).all()
    for project in projects:
        results.append(
            SearchResultItem(
                entity_type="project",
                id=project.id,
                title=project.name,
                subtitle=f"Project · {project.status.value}",
            )
        )

    events = db.scalars(
        select(Event)
        .where(
            Event.workspace_id == workspace_id,
            Event.archived_at.is_(None),
            or_(
                Event.title.ilike(pattern),
                Event.description.ilike(pattern),
                Event.location_or_url.ilike(pattern),
            ),
        )
        .order_by(Event.starts_at.asc())
        .limit(limit)
    ).all()
    for ev in events:
        results.append(
            SearchResultItem(
                entity_type="event",
                id=ev.id,
                title=ev.title,
                subtitle=f"Event · {ev.timezone}",
            )
        )

    if role != WorkspaceRole.VIEWER:
        notes = db.scalars(
            select(Note)
            .where(
                Note.workspace_id == workspace_id,
                or_(Note.title.ilike(pattern), Note.content.ilike(pattern)),
            )
            .order_by(Note.updated_at.desc())
            .limit(limit)
        ).all()
        for note in notes:
            results.append(
                SearchResultItem(
                    entity_type="note",
                    id=note.id,
                    title=note.title,
                    subtitle="Note",
                )
            )

    return GlobalSearchResponse(query=cleaned, results=results)
