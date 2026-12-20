from fastapi import APIRouter

from app.api.v1.routers import (
    audit,
    auth,
    calendar,
    dashboard,
    events,
    health,
    labels,
    notes,
    notifications,
    projects,
    reports,
    search,
    tasks,
    users,
    workspaces,
)

api_router = APIRouter(prefix="/api/v1")
api_router.include_router(health.router)
api_router.include_router(auth.router)
api_router.include_router(audit.router)
api_router.include_router(users.router)
api_router.include_router(workspaces.router)
api_router.include_router(tasks.router)
api_router.include_router(labels.router)
api_router.include_router(projects.router)
api_router.include_router(events.router)
api_router.include_router(calendar.router)
api_router.include_router(notes.router)
api_router.include_router(notifications.router)
api_router.include_router(dashboard.router)
api_router.include_router(reports.router)
api_router.include_router(search.router)
