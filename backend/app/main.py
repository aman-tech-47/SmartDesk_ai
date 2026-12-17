import asyncio
from contextlib import asynccontextmanager, suppress
import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1.router import api_router
from app.core.config import get_settings
from app.services.email.scheduler import run_scheduled_reminders
from app.services.email.worker import register_scheduler_tick, run_email_worker_loop

settings = get_settings()

logging.basicConfig(
    level=getattr(logging, settings.LOG_LEVEL.upper(), logging.INFO),
    format="%(asctime)s %(levelname)s %(name)s - %(message)s",
)
logger = logging.getLogger("smartdesk")


@asynccontextmanager
async def lifespan(_: FastAPI):
    logger.info("Starting SmartDesk API in %s environment", settings.APP_ENV)
    stop_event = asyncio.Event()
    worker_task: asyncio.Task[None] | None = None
    register_scheduler_tick(run_scheduled_reminders)
    if settings.EMAIL_WORKER_ENABLED and settings.APP_ENV.lower() != "test":
        worker_task = asyncio.create_task(run_email_worker_loop(stop_event))
    try:
        yield
    finally:
        stop_event.set()
        if worker_task is not None:
            worker_task.cancel()
            with suppress(asyncio.CancelledError):
                await worker_task
        logger.info("Shutting down SmartDesk API")


app = FastAPI(
    title=settings.APP_NAME,
    version="0.1.0",
    lifespan=lifespan,
    docs_url=None if settings.is_production else "/docs",
    redoc_url=None if settings.is_production else "/redoc",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(api_router)


@app.get("/health", tags=["health"])
def root_health_check() -> dict[str, str]:
    """Root health endpoint convenience alias."""
    return {"status": "ok"}
