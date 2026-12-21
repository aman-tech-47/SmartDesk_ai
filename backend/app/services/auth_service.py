from datetime import UTC, datetime, timedelta
import secrets
from uuid import UUID, uuid4

from fastapi import HTTPException, status
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.rate_limit import email_rate_limiter
from app.core.security import (
    create_access_token,
    generate_action_token,
    generate_refresh_token,
    hash_action_token,
    hash_password,
    hash_refresh_token,
    verify_password,
)
from app.models.auth_action_token import AuthActionToken, AuthTokenPurpose
from app.models.refresh_session import RefreshSession
from app.models.user import User
from app.models.user_identity import GOOGLE_PROVIDER, UserIdentity
from app.schemas.auth import (
    ChangePasswordRequest,
    LoginRequest,
    RegisterRequest,
    UserUpdateRequest,
)
from app.services import google_auth
from app.services.email import EmailService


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


def _issue_action_token(
    db: Session,
    *,
    user_id: UUID,
    purpose: str,
    expires_minutes: int,
) -> str:
    """Invalidate existing active tokens of this purpose and store a newly hashed token."""
    now = datetime.now(UTC)
    db.execute(
        update(AuthActionToken)
        .where(
            AuthActionToken.user_id == user_id,
            AuthActionToken.purpose == purpose,
            AuthActionToken.used_at.is_(None),
            AuthActionToken.invalidated_at.is_(None),
        )
        .values(invalidated_at=now)
        .execution_options(synchronize_session=False)
    )
    raw_token = generate_action_token()
    db.add(
        AuthActionToken(
            user_id=user_id,
            purpose=purpose,
            token_hash=hash_action_token(raw_token),
            expires_at=now + timedelta(minutes=expires_minutes),
            created_at=now,
        )
    )
    return raw_token


def register_user(db: Session, payload: RegisterRequest) -> User:
    """Create an unverified user account and send a verification email without logging in."""
    existing = db.scalar(select(User).where(User.email == payload.email))
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )

    settings = get_settings()
    user = User(
        full_name=payload.full_name,
        email=payload.email,
        password_hash=hash_password(payload.password),
        is_email_verified=False,
    )
    db.add(user)
    db.flush()

    raw_token = _issue_action_token(
        db,
        user_id=user.id,
        purpose=AuthTokenPurpose.EMAIL_VERIFICATION.value,
        expires_minutes=settings.EMAIL_VERIFICATION_EXPIRE_MINUTES,
    )
    db.commit()
    db.refresh(user)

    email_service = EmailService(settings=settings)
    rendered = email_service.build_verification_email(
        recipient_name=user.full_name,
        raw_token=raw_token,
    )
    email_service.enqueue_email(db, recipient=user.email, rendered=rendered)
    return user


def _enforce_email_rate_limit(
    *,
    scope: str,
    email: str,
    client_ip: str | None,
    detail: str,
) -> None:
    """Enforce per-IP and per-email sliding-window limits for public email endpoints."""
    settings = get_settings()
    if not settings.RATE_LIMIT_ENABLED:
        return
    limit = settings.EMAIL_RATE_LIMIT_MAX_REQUESTS
    window = settings.EMAIL_RATE_LIMIT_WINDOW_SECONDS
    ip_key = f"{scope}:ip:{client_ip or 'unknown'}"
    email_key = f"{scope}:email:{email}"
    if not email_rate_limiter.allow(ip_key, limit=limit, window_seconds=window) or not email_rate_limiter.allow(
        email_key, limit=limit, window_seconds=window
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=detail,
        )


def _consume_action_token(
    db: Session,
    *,
    raw_token: str,
    purpose: str,
    label: str,
) -> tuple[User, datetime]:
    """Validate, atomically consume, and invalidate siblings for a single-use token."""
    cleaned_token = raw_token.strip()
    if not cleaned_token:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid or expired {label} link.",
        )

    token_hash = hash_action_token(cleaned_token)
    token_row = db.scalar(
        select(AuthActionToken).where(
            AuthActionToken.token_hash == token_hash,
            AuthActionToken.purpose == purpose,
        )
    )
    if token_row is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid or expired {label} link.",
        )
    if token_row.used_at is not None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"This {label} link has already been used.",
        )
    if token_row.invalidated_at is not None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"This {label} link is no longer valid. Please request a new one.",
        )

    now = datetime.now(UTC)
    if _ensure_utc(token_row.expires_at) <= now:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"This {label} link has expired. Please request a new one.",
        )

    consume_res = db.execute(
        update(AuthActionToken)
        .where(
            AuthActionToken.id == token_row.id,
            AuthActionToken.used_at.is_(None),
            AuthActionToken.invalidated_at.is_(None),
            AuthActionToken.expires_at > now,
        )
        .values(used_at=now)
        .execution_options(synchronize_session=False)
    )
    if consume_res.rowcount != 1:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"This {label} link is no longer valid.",
        )

    user = db.get(User, token_row.user_id)
    if user is None or not user.is_active:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="User account is inactive or no longer exists.",
        )

    db.execute(
        update(AuthActionToken)
        .where(
            AuthActionToken.user_id == user.id,
            AuthActionToken.purpose == purpose,
            AuthActionToken.id != token_row.id,
            AuthActionToken.used_at.is_(None),
            AuthActionToken.invalidated_at.is_(None),
        )
        .values(invalidated_at=now)
        .execution_options(synchronize_session=False)
    )
    return user, now


def verify_email_token(db: Session, raw_token: str) -> User:
    """Validate and consume a single-use verification token, verify the user, and send welcome mail."""
    user, now = _consume_action_token(
        db,
        raw_token=raw_token,
        purpose=AuthTokenPurpose.EMAIL_VERIFICATION.value,
        label="verification",
    )
    was_unverified = not user.is_email_verified
    user.is_email_verified = True
    if user.email_verified_at is None:
        user.email_verified_at = now
    db.add(user)
    db.commit()
    db.refresh(user)

    if was_unverified:
        email_service = EmailService()
        rendered = email_service.build_welcome_email(recipient_name=user.full_name)
        email_service.enqueue_email(
            db,
            recipient=user.email,
            rendered=rendered,
            idempotency_key=f"welcome:{user.id}",
        )

    return user


def resend_verification_email(
    db: Session, email: str, *, client_ip: str | None = None
) -> None:
    """Rate-limit and issue a replacement verification token without leaking account existence."""
    settings = get_settings()
    normalized_email = email.strip().lower()
    _enforce_email_rate_limit(
        scope="verify-resend",
        email=normalized_email,
        client_ip=client_ip,
        detail="Too many verification requests. Please wait a few minutes before trying again.",
    )

    user = db.scalar(select(User).where(User.email == normalized_email))
    if user is None or not user.is_active or user.is_email_verified:
        return

    raw_token = _issue_action_token(
        db,
        user_id=user.id,
        purpose=AuthTokenPurpose.EMAIL_VERIFICATION.value,
        expires_minutes=settings.EMAIL_VERIFICATION_EXPIRE_MINUTES,
    )
    db.commit()

    email_service = EmailService(settings=settings)
    rendered = email_service.build_verification_email(
        recipient_name=user.full_name,
        raw_token=raw_token,
    )
    email_service.enqueue_email(db, recipient=user.email, rendered=rendered)


def request_password_reset(
    db: Session, email: str, *, client_ip: str | None = None
) -> None:
    """Rate-limit and send a single-use password reset link without leaking account existence."""
    settings = get_settings()
    normalized_email = email.strip().lower()
    _enforce_email_rate_limit(
        scope="password-reset",
        email=normalized_email,
        client_ip=client_ip,
        detail="Too many password reset requests. Please wait a few minutes before trying again.",
    )

    user = db.scalar(select(User).where(User.email == normalized_email))
    if user is None or not user.is_active:
        return

    raw_token = _issue_action_token(
        db,
        user_id=user.id,
        purpose=AuthTokenPurpose.PASSWORD_RESET.value,
        expires_minutes=settings.PASSWORD_RESET_EXPIRE_MINUTES,
    )
    db.commit()

    email_service = EmailService(settings=settings)
    rendered = email_service.build_password_reset_email(
        recipient_name=user.full_name,
        raw_token=raw_token,
    )
    email_service.enqueue_email(db, recipient=user.email, rendered=rendered)


def reset_password_with_token(db: Session, payload) -> None:
    """Validate reset token, update password, revoke sessions, and notify by email."""
    user, _ = _consume_action_token(
        db,
        raw_token=payload.token,
        purpose=AuthTokenPurpose.PASSWORD_RESET.value,
        label="password reset",
    )
    user.password_hash = hash_password(payload.new_password)
    db.add(user)
    revoke_all_user_sessions(db, user.id, reason="password_reset")
    db.commit()

    email_service = EmailService()
    rendered = email_service.build_password_changed_email(recipient_name=user.full_name)
    email_service.enqueue_email(db, recipient=user.email, rendered=rendered)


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
    if not user.is_email_verified:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Email verification required.",
        )

    raw_refresh, refresh_exp = _create_refresh_session(db, user.id)
    db.commit()

    access_token = create_access_token(user.id)
    return user, access_token, raw_refresh, refresh_exp


def _start_session_for_user(
    db: Session, user: User
) -> tuple[User, str, str, datetime]:
    """Issue a normal Zuno access token and device refresh session."""
    raw_refresh, refresh_exp = _create_refresh_session(db, user.id)
    db.commit()
    db.refresh(user)
    return user, create_access_token(user.id), raw_refresh, refresh_exp


def authenticate_with_google(
    db: Session, credential: str
) -> tuple[User, str, str, datetime]:
    """Verify a Google ID token and start a normal Zuno session."""
    claims = google_auth.verify_google_id_token(credential)

    identity = db.scalar(
        select(UserIdentity).where(
            UserIdentity.provider == GOOGLE_PROVIDER,
            UserIdentity.provider_subject == claims.subject,
        )
    )
    if identity is not None:
        user = db.get(User, identity.user_id)
        if user is None or not user.is_active:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="This account has been deactivated.",
            )
        identity.provider_email = claims.email
        identity.provider_name = claims.full_name
        identity.avatar_url = claims.avatar_url
        identity.updated_at = datetime.now(UTC)
        db.add(identity)
        return _start_session_for_user(db, user)

    existing_user = db.scalar(select(User).where(User.email == claims.email))
    if existing_user is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "An account with this email already exists. Sign in with your "
                "password, then link Google sign-in from your profile."
            ),
        )

    now = datetime.now(UTC)
    full_name = (claims.full_name or claims.email.split("@", 1)[0])[:120]
    try:
        user = User(
            full_name=full_name,
            email=claims.email,
            password_hash=hash_password(secrets.token_urlsafe(48)),
            is_email_verified=True,
            email_verified_at=now,
        )
        db.add(user)
        db.flush()
        db.add(
            UserIdentity(
                user_id=user.id,
                provider=GOOGLE_PROVIDER,
                provider_subject=claims.subject,
                provider_email=claims.email,
                provider_name=claims.full_name,
                avatar_url=claims.avatar_url,
            )
        )
        db.flush()
        return _start_session_for_user(db, user)
    except IntegrityError as exc:
        db.rollback()
        identity = db.scalar(
            select(UserIdentity).where(
                UserIdentity.provider == GOOGLE_PROVIDER,
                UserIdentity.provider_subject == claims.subject,
            )
        )
        if identity is not None:
            user = db.get(User, identity.user_id)
            if user is not None and user.is_active:
                return _start_session_for_user(db, user)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "An account with this email already exists. Sign in with your "
                "password, then link Google sign-in from your profile."
            ),
        ) from exc


def link_google_identity(
    db: Session, user: User, credential: str
) -> None:
    """Link a verified Google account to an authenticated Zuno user."""
    try:
        claims = google_auth.verify_google_id_token(credential)
    except HTTPException as exc:
        if exc.status_code == status.HTTP_401_UNAUTHORIZED:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=exc.detail,
            ) from exc
        raise

    if claims.email != user.email.strip().lower():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Google account email must match your Zuno account email.",
        )

    now = datetime.now(UTC)
    identity = db.scalar(
        select(UserIdentity).where(
            UserIdentity.provider == GOOGLE_PROVIDER,
            UserIdentity.provider_subject == claims.subject,
        )
    )
    if identity is not None:
        if identity.user_id != user.id:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This Google account is already linked to another Zuno account.",
            )
        identity.provider_email = claims.email
        identity.provider_name = claims.full_name
        identity.avatar_url = claims.avatar_url
        identity.updated_at = now
        db.add(identity)
        db.commit()
        return

    linked_google = db.scalar(
        select(UserIdentity).where(
            UserIdentity.user_id == user.id,
            UserIdentity.provider == GOOGLE_PROVIDER,
        )
    )
    if linked_google is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Your account already has a Google sign-in linked.",
        )

    db.add(
        UserIdentity(
            user_id=user.id,
            provider=GOOGLE_PROVIDER,
            provider_subject=claims.subject,
            provider_email=claims.email,
            provider_name=claims.full_name,
            avatar_url=claims.avatar_url,
        )
    )
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This Google account could not be linked. Please try again.",
        ) from exc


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
    if not user.is_email_verified:
        revoke_all_user_sessions(db, session_row.user_id, reason="email_unverified")
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Email verification required.",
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

    email_service = EmailService()
    rendered = email_service.build_password_changed_email(recipient_name=user.full_name)
    email_service.enqueue_email(db, recipient=user.email, rendered=rendered)
