from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.deps import get_current_user
from app.core.rate_limit import email_rate_limiter
from app.core.security import (
    clear_refresh_cookie,
    set_refresh_cookie,
    verify_cookie_csrf_origin,
)
from app.db.session import get_db
from app.models.user import User
from app.schemas.auth import (
    AuthResponse,
    ChangePasswordRequest,
    ForgotPasswordRequest,
    GoogleAuthRequest,
    LoginRequest,
    MessageResponse,
    RegisterRequest,
    RegisterResponse,
    ResendVerificationRequest,
    ResetPasswordRequest,
    UserResponse,
    VerifyEmailRequest,
)
from app.services.auth_service import (
    authenticate_user,
    authenticate_with_google,
    change_user_password,
    link_google_identity,
    logout_device_session,
    refresh_user_session,
    register_user,
    request_password_reset,
    resend_verification_email,
    reset_password_with_token,
    verify_email_token,
)

router = APIRouter(prefix="/auth", tags=["auth"])


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        first = forwarded.split(",")[0].strip()
        if first:
            return first
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def _enforce_google_rate_limit(request: Request) -> None:
    """Limit public Google credential submissions per client IP."""
    settings = get_settings()
    if not settings.RATE_LIMIT_ENABLED:
        return
    allowed = email_rate_limiter.allow(
        f"google-auth:ip:{_client_ip(request)}",
        limit=settings.GOOGLE_AUTH_RATE_LIMIT_MAX_REQUESTS,
        window_seconds=settings.GOOGLE_AUTH_RATE_LIMIT_WINDOW_SECONDS,
    )
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many Google sign-in attempts. Please wait a few minutes and try again.",
        )


@router.post("/register", response_model=RegisterResponse, status_code=status.HTTP_201_CREATED)
def register(
    payload: RegisterRequest,
    db: Session = Depends(get_db),
) -> RegisterResponse:
    """Register a new unverified user and send an email verification link."""
    user = register_user(db, payload)
    return RegisterResponse(
        user=UserResponse.model_validate(user),
        verification_required=True,
        message="Account created. Please check your email to verify your address before logging in.",
    )


@router.post("/verify-email", response_model=MessageResponse)
def verify_email(
    payload: VerifyEmailRequest,
    db: Session = Depends(get_db),
) -> MessageResponse:
    """Verify an account using a single-use verification token."""
    verify_email_token(db, payload.token)
    return MessageResponse(message="Email verified successfully. You can now log in.")


@router.post("/resend-verification", response_model=MessageResponse)
def resend_verification(
    payload: ResendVerificationRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> MessageResponse:
    """Resend an account verification email (safe generic response)."""
    resend_verification_email(db, payload.email, client_ip=_client_ip(request))
    return MessageResponse(
        message="If an unverified account matches this email, a verification link has been sent."
    )


@router.post("/login", response_model=AuthResponse)
def login(
    payload: LoginRequest,
    response: Response,
    db: Session = Depends(get_db),
) -> AuthResponse:
    """Authenticate credentials, set HttpOnly refresh cookie, and return a 5-minute access token."""
    user, access_token, raw_refresh, refresh_exp = authenticate_user(db, payload)
    set_refresh_cookie(response, raw_refresh, refresh_exp)
    return AuthResponse(
        user=UserResponse.model_validate(user), access_token=access_token
    )


@router.post("/google", response_model=AuthResponse)
def google_login(
    payload: GoogleAuthRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> AuthResponse:
    """Verify a Google ID token, identify or create the user, and start a Zuno session."""
    _enforce_google_rate_limit(request)
    user, access_token, raw_refresh, refresh_exp = authenticate_with_google(
        db, payload.credential
    )
    set_refresh_cookie(response, raw_refresh, refresh_exp)
    return AuthResponse(
        user=UserResponse.model_validate(user), access_token=access_token
    )


@router.post("/google/link", response_model=MessageResponse)
def google_link(
    payload: GoogleAuthRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    """Link a verified Google identity to the signed-in Zuno account."""
    _enforce_google_rate_limit(request)
    link_google_identity(db, current_user, payload.credential)
    return MessageResponse(message="Google sign-in linked to your account.")


@router.post("/refresh", response_model=AuthResponse)
def refresh(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> AuthResponse | JSONResponse:
    """Rotate HttpOnly refresh token and return a fresh 5-minute access token."""
    verify_cookie_csrf_origin(request)
    settings = get_settings()
    raw_refresh = request.cookies.get(settings.REFRESH_COOKIE_NAME)
    try:
        user, access_token, new_raw_refresh, new_refresh_exp = refresh_user_session(
            db, raw_refresh
        )
    except HTTPException as exc:
        err_res = JSONResponse(
            status_code=exc.status_code,
            content={"detail": exc.detail},
        )
        clear_refresh_cookie(err_res)
        return err_res

    set_refresh_cookie(response, new_raw_refresh, new_refresh_exp)
    return AuthResponse(
        user=UserResponse.model_validate(user), access_token=access_token
    )


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(
    request: Request,
    db: Session = Depends(get_db),
) -> Response:
    """Revoke the current device refresh session and clear its HttpOnly cookie."""
    verify_cookie_csrf_origin(request)
    settings = get_settings()
    raw_refresh = request.cookies.get(settings.REFRESH_COOKIE_NAME)
    logout_device_session(db, raw_refresh)
    res = Response(status_code=status.HTTP_204_NO_CONTENT)
    clear_refresh_cookie(res)
    return res


@router.post("/change-password", status_code=status.HTTP_204_NO_CONTENT)
def change_password(
    payload: ChangePasswordRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    """Update password, revoke all active refresh sessions, and clear cookie."""
    change_user_password(db, current_user, payload)
    res = Response(status_code=status.HTTP_204_NO_CONTENT)
    clear_refresh_cookie(res)
    return res


@router.post("/forgot-password", response_model=MessageResponse)
def forgot_password(
    payload: ForgotPasswordRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> MessageResponse:
    """Issue a password reset link without disclosing account existence."""
    request_password_reset(db, payload.email, client_ip=_client_ip(request))
    return MessageResponse(
        message="If an active account matches this email, a password reset link has been sent."
    )


@router.post("/reset-password", response_model=MessageResponse)
def reset_password(
    payload: ResetPasswordRequest,
    db: Session = Depends(get_db),
) -> MessageResponse:
    """Reset account password with a valid single-use reset token."""
    reset_password_with_token(db, payload)
    return MessageResponse(
        message="Your password has been reset. You can now log in with your new password."
    )
