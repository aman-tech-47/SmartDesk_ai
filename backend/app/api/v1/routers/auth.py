from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.deps import get_current_user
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
    LoginRequest,
    RegisterRequest,
    UserResponse,
)
from app.services.auth_service import (
    authenticate_user,
    change_user_password,
    logout_device_session,
    refresh_user_session,
    register_user,
)

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
def register(
    payload: RegisterRequest,
    response: Response,
    db: Session = Depends(get_db),
) -> AuthResponse:
    """Register a new user, set HttpOnly refresh cookie, and return a 5-minute access token."""
    user, access_token, raw_refresh, refresh_exp = register_user(db, payload)
    set_refresh_cookie(response, raw_refresh, refresh_exp)
    return AuthResponse(
        user=UserResponse.model_validate(user), access_token=access_token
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
