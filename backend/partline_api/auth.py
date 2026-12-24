"""Who is calling, and what they may do. Sessions use an HttpOnly cookie plus a CSRF token."""

from datetime import UTC, datetime, timedelta

from fastapi import Depends, HTTPException, Request, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from partline_api.config import get_settings
from partline_api.db import get_db
from partline_api.models import User, UserSession
from partline_api.security import hash_token, new_token

SESSION_COOKIE = "partline_session"
CSRF_HEADER = "x-csrf-token"
SAFE = {"GET", "HEAD", "OPTIONS"}


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


def start_session(db: Session, response: Response, user: User) -> UserSession:
    s = get_settings()
    token = new_token()
    sess = UserSession(
        user_id=user.id,
        token_hash=hash_token(token),
        csrf_token=new_token(),
        expires_at=datetime.now(UTC) + timedelta(days=s.session_days),
    )
    db.add(sess)
    user.last_login_at = datetime.now(UTC)
    db.commit()
    response.set_cookie(
        SESSION_COOKIE, token, httponly=True, samesite="lax", secure=s.cookie_secure,
        max_age=s.session_days * 86400, path="/",
    )
    return sess


def end_session(db: Session, request: Request, response: Response) -> None:
    token = request.cookies.get(SESSION_COOKIE)
    if token:
        sess = db.scalar(select(UserSession).where(UserSession.token_hash == hash_token(token)))
        if sess:
            db.delete(sess)
            db.commit()
    response.delete_cookie(SESSION_COOKIE, path="/")


def current_session(request: Request, db: Session = Depends(get_db)) -> UserSession | None:
    token = request.cookies.get(SESSION_COOKIE)
    if not token:
        return None
    sess = db.scalar(select(UserSession).where(UserSession.token_hash == hash_token(token)))
    if sess is None or _aware(sess.expires_at) < datetime.now(UTC) or not sess.user.is_active:
        return None
    if request.method not in SAFE and request.headers.get(CSRF_HEADER) != sess.csrf_token:
        raise HTTPException(403, "Your session check failed. Reload the page and try again.")
    return sess


def optional_user(sess: UserSession | None = Depends(current_session)) -> User | None:
    return sess.user if sess else None


def require_user(sess: UserSession | None = Depends(current_session)) -> User:
    if sess is None:
        raise HTTPException(401, "Please sign in.")
    return sess.user


def visitor(sess: UserSession | None = Depends(current_session), db: Session = Depends(get_db)) -> User:
    """Whoever is signed in. If the owner opened the catalogue, also someone without an account,
    who then sees exactly what a buyer sees."""
    if sess is not None:
        return sess.user
    from partline_api.routes.common import store_settings

    if store_settings(db).open_catalogue:
        return User(id=0, role="buyer", name="Visitor", email="")
    raise HTTPException(401, "Please sign in.")


def require(*roles: str):
    """Dependency: the caller must be signed in with one of these roles."""

    def dep(user: User = Depends(require_user)) -> User:
        if user.role not in roles:
            raise HTTPException(403, "Your account can't do that.")
        return user

    return dep


owner_only = require("owner")
staff = require("owner", "sales")
anyone = require("owner", "sales", "buyer")
