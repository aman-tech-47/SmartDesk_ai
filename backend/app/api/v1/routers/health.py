from fastapi import APIRouter

router = APIRouter(tags=["health"])


@router.get("/health")
def health_check() -> dict[str, str]:
    """Simple readiness endpoint for local checks and deployment health probes."""
    return {"status": "ok"}
