from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from fastapi import HTTPException, status
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.security import (
    create_access_token,
    generate_refresh_token,
    hash_password,
    hash_refresh_token,
    verify_password,
)
from app.models.refresh_session import RefreshSession
from app.models.user import User
from app.schemas.auth import (
    ChangePasswordRequest,
    LoginRequest,
    RegisterRequest,
    UserUpdateRequest,
)


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def _create_refresh_session(
    db: Session,
    user_id: UUID,
    *,
    family_id: UUID | None = None,
    absolute_expires_at: datetime | None = None,
) -> tuple[str, datetime]:
    settings = get_settings()
    now = datetime.now(UTC)
    abs_exp = (
        _ensure_utc(absolute_expires_at)
        if absolute_expires_at is not None
        else now + timedelta(days=settings.ABSOLUTE_SESSION_EXPIRE_DAYS)
    )
    sliding_exp = now + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)
    expires_at = min(sliding_exp, abs_exp)

    raw_token = generate_refresh_token()
    session_row = RefreshSession(
        user_id=user_id,
        family_id=family_id or uuid4(),
        token_hash=hash_refresh_token(raw_token),
        expires_at=expires_at,
        absolute_expires_at=abs_exp,
    )
    db.add(session_row)
    return raw_token, expires_at


def revoke_all_user_sessions(
    db: Session, user_id: UUID, *, reason: str
) -> None:
    """Revoke every active refresh session belonging to a user."""
    now = datetime.now(UTC)
    db.execute(
        update(RefreshSession)
        .where(
            RefreshSession.user_id == user_id,
            RefreshSession.revoked_at.is_(None),
        )
        .values(revoked_at=now, revoked_reason=reason)
        .execution_options(synchronize_session=False)
    )


def revoke_family_sessions(
    db: Session, family_id: UUID, *, reason: str
) -> None:
    """Revoke every active refresh session in a single device family."""
    now = datetime.now(UTC)
    db.execute(
        update(RefreshSession)
        .where(
            RefreshSession.family_id == family_id,
            RefreshSession.revoked_at.is_(None),
        )
        .values(revoked_at=now, revoked_reason=reason)
        .execution_options(synchronize_session=False)
    )


def register_user(
    db: Session, payload: RegisterRequest
) -> tuple[User, str, str, datetime]:
    """Create a user account and start a new device refresh session."""
    existing = db.scalar(select(User).where(User.email == payload.email))
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )

    user = User(
        full_name=payload.full_name,
        email=payload.email,
        password_hash=hash_password(payload.password),
    )
    db.add(user)
    db.flush()

    raw_refresh, refresh_exp = _create_refresh_session(db, user.id)
    db.commit()
    db.refresh(user)

    access_token = create_access_token(user.id)
    return user, access_token, raw_refresh, refresh_exp


def authenticate_user(
    db: Session, payload: LoginRequest
) -> tuple[User, str, str, datetime]:
    """Authenticate credentials and start a new device refresh session."""
    user = db.scalar(select(User).where(User.email == payload.email))
    if user is None or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account has been deactivated.",
        )

    raw_refresh, refresh_exp = _create_refresh_session(db, user.id)
    db.commit()

    access_token = create_access_token(user.id)
    return user, access_token, raw_refresh, refresh_exp


def refresh_user_session(
    db: Session, raw_refresh_token: str | None
) -> tuple[User, str, str, datetime]:
    """Atomically rotate a valid refresh token and issue a fresh 5-min access token."""
    if not raw_refresh_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh session missing.",
        )

    token_hash = hash_refresh_token(raw_refresh_token)
    session_row = db.scalar(
        select(RefreshSession).where(RefreshSession.token_hash == token_hash)
    )
    if session_row is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid refresh session.",
        )

    user = db.get(User, session_row.user_id)
    if user is None or not user.is_active:
        revoke_all_user_sessions(db, session_row.user_id, reason="account_inactive")
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User account is inactive or no longer exists.",
        )

    now = datetime.now(UTC)
    consume_result = db.execute(
        update(RefreshSession)
        .where(
            RefreshSession.id == session_row.id,
            RefreshSession.revoked_at.is_(None),
            RefreshSession.expires_at > now,
            RefreshSession.absolute_expires_at > now,
        )
        .values(revoked_at=now, revoked_reason="rotated")
        .execution_options(synchronize_session=False)
    )

    if consume_result.rowcount != 1:
        db.expire(session_row)
        latest = db.get(RefreshSession, session_row.id)
        if latest is not None and latest.revoked_at is not None:
            # Token replay/reuse detected: revoke the whole device family.
            revoke_family_sessions(
                db, latest.family_id, reason="reuse_detected"
            )
            db.commit()
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Refresh token reuse detected. Session revoked.",
            )
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh session has expired.",
        )

    new_raw_refresh, new_refresh_exp = _create_refresh_session(
        db,
        user.id,
        family_id=session_row.family_id,
        absolute_expires_at=session_row.absolute_expires_at,
    )
    db.commit()

    access_token = create_access_token(user.id)
    return user, access_token, new_raw_refresh, new_refresh_exp


def logout_device_session(db: Session, raw_refresh_token: str | None) -> None:
    """Revoke only the device session family associated with the given refresh token."""
    if not raw_refresh_token:
        return
    token_hash = hash_refresh_token(raw_refresh_token)
    session_row = db.scalar(
        select(RefreshSession).where(RefreshSession.token_hash == token_hash)
    )
    if session_row is None:
        return
    revoke_family_sessions(db, session_row.family_id, reason="logout")
    db.commit()


def update_user_profile(db: Session, user: User, payload: UserUpdateRequest) -> User:
    """Update allowed profile fields for the current user."""
    user.full_name = payload.full_name
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def change_user_password(
    db: Session, user: User, payload: ChangePasswordRequest
) -> None:
    """Verify current password, store new hash, and revoke all active sessions."""
    if not verify_password(payload.current_password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current password is incorrect.",
        )
    if payload.current_password == payload.new_password:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="New password must be different from your current password.",
        )
    user.password_hash = hash_password(payload.new_password)
    db.add(user)
    revoke_all_user_sessions(db, user.id, reason="password_changed")
    db.commit()
