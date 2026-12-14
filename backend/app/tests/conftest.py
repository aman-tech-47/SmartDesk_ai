from collections.abc import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import get_settings
from app.core.rate_limit import email_rate_limiter
from app.db.base import Base
from app.db.session import get_db
from app.main import app
from app.services.email import InMemoryEmailProvider
from app.services.email.provider import set_email_provider_override


@pytest.fixture(autouse=True)
def mock_email_provider() -> Generator[InMemoryEmailProvider, None, None]:
    """Intercept all outgoing emails in tests so no real SMTP connections occur."""
    settings = get_settings()
    prev_worker_enabled = settings.EMAIL_WORKER_ENABLED
    settings.EMAIL_WORKER_ENABLED = False
    provider = InMemoryEmailProvider()
    set_email_provider_override(provider)
    email_rate_limiter.clear()
    try:
        yield provider
    finally:
        set_email_provider_override(None)
        email_rate_limiter.clear()
        settings.EMAIL_WORKER_ENABLED = prev_worker_enabled


@pytest.fixture()
def db_session() -> Generator[Session, None, None]:
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(
        bind=engine, autocommit=False, autoflush=False, class_=Session
    )
    Base.metadata.create_all(bind=engine)
    session = TestingSessionLocal()
    try:
        yield session
    finally:
        session.close()
        Base.metadata.drop_all(bind=engine)


@pytest.fixture()
def client(db_session: Session) -> Generator[TestClient, None, None]:
    def override_get_db() -> Generator[Session, None, None]:
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()
