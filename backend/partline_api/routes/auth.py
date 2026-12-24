from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, Response
from pydantic import BaseModel
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from partline_api.auth import current_session, end_session, require_user, start_session
from partline_api.config import get_settings
from partline_api.db import SessionLocal, get_db
from partline_api.mail import send
from partline_api.models import Invite, PasswordReset, User, UserSession
from partline_api.routes.common import (
    account_throttle, address_throttle, clean_email, clean_text, login_throttle, public_settings, reset_throttle,
    signup_throttle, store_settings, user_out,
)
from partline_api.security import hash_password, hash_token, new_token, password_problem, verify_password

router = APIRouter(prefix="/api", tags=["auth"])


def _session_payload(db: Session, sess: UserSession | None) -> dict:
    s = store_settings(db)
    needs_setup = db.scalar(select(func.count(User.id))) == 0
    return {
        "user": user_out(sess.user) if sess else None,
        "csrf": sess.csrf_token if sess else None,
        "settings": public_settings(s),
        "needs_setup": needs_setup,
    }


@router.get("/session")
def get_session(db: Session = Depends(get_db), sess: UserSession | None = Depends(current_session)):
    return _session_payload(db, sess)


def _address(request: Request) -> str:
    return request.client.host if request.client else ""


class LoginIn(BaseModel):
    email: str
    password: str


@router.post("/auth/login")
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    email = (body.email or "").strip().lower()
    where = _address(request)
    counters = ((login_throttle, f"{email}|{where}"), (account_throttle, email), (address_throttle, where))
    if any(t.blocked(k) for t, k in counters):
        raise HTTPException(429, "Too many tries. Wait 15 minutes and try again.")
    user = db.scalar(select(User).where(User.email == email))
    if not verify_password(body.password, user.password_hash if user else None) or not user or not user.is_active:
        for t, k in counters:
            t.fail(k)
        raise HTTPException(401, "That email and password don't match an active account.")
    login_throttle.clear(f"{email}|{where}")
    account_throttle.clear(email)
    sess = start_session(db, response, user)
    return _session_payload(db, sess)


@router.post("/auth/logout")
def logout(request: Request, response: Response, db: Session = Depends(get_db), _=Depends(current_session)):
    end_session(db, request, response)
    return {"ok": True}


class SetupIn(BaseModel):
    name: str
    email: str
    password: str
    store_name: str = ""


@router.post("/setup")
def first_setup(body: SetupIn, response: Response, db: Session = Depends(get_db)):
    """Creates the first owner. Only works while there are no accounts at all."""
    if db.scalar(select(func.count(User.id))) > 0:
        raise HTTPException(409, "This store is already set up. Sign in instead.")
    if p := password_problem(body.password):
        raise HTTPException(422, p)
    user = User(
        email=clean_email(body.email), name=clean_text(body.name, 120, "Name", True),
        role="owner", password_hash=hash_password(body.password),
    )
    db.add(user)
    s = store_settings(db)
    if body.store_name.strip():
        s.store_name = clean_text(body.store_name, 160, "Store name")
    db.commit()
    sess = start_session(db, response, user)
    return _session_payload(db, sess)


class SignupIn(BaseModel):
    name: str
    email: str
    company: str = ""
    phone: str = ""
    password: str


@router.post("/auth/signup")
def signup(body: SignupIn, request: Request, response: Response, db: Session = Depends(get_db)):
    s = store_settings(db)
    where = _address(request)
    if signup_throttle.blocked(where):
        raise HTTPException(429, "Too many new accounts from this address. Try again in an hour.")
    if not s.allow_signup:
        raise HTTPException(403, "This store takes new buyers by invitation only.")
    email = clean_email(body.email)
    if p := password_problem(body.password):
        raise HTTPException(422, p)
    if db.scalar(select(User).where(User.email == email)):
        raise HTTPException(409, "An account with that email already exists. Sign in instead.")
    user = User(
        email=email, name=clean_text(body.name, 120, "Name", True), company=clean_text(body.company, 160, "Company"),
        phone=clean_text(body.phone, 60, "Phone"), role="buyer", password_hash=hash_password(body.password),
    )
    signup_throttle.fail(where)
    db.add(user)
    db.commit()
    sess = start_session(db, response, user)
    return _session_payload(db, sess)


def _valid_invite(db: Session, token: str) -> Invite:
    inv = db.scalar(select(Invite).where(Invite.token_hash == hash_token(token)))
    if inv is None or inv.used_at is not None:
        raise HTTPException(404, "This invitation link is not valid or was already used.")
    exp = inv.expires_at if inv.expires_at.tzinfo else inv.expires_at.replace(tzinfo=UTC)
    if exp < datetime.now(UTC):
        raise HTTPException(410, "This invitation has expired. Ask the store owner for a new one.")
    return inv


@router.get("/invites/{token}")
def invite_info(token: str, db: Session = Depends(get_db)):
    inv = _valid_invite(db, token)
    return {"email": inv.email, "role": inv.role, "name": inv.name, "company": inv.company,
            "store_name": store_settings(db).store_name}


class AcceptIn(BaseModel):
    name: str
    company: str = ""
    password: str


@router.post("/invites/{token}/accept")
def accept_invite(token: str, body: AcceptIn, response: Response, db: Session = Depends(get_db)):
    inv = _valid_invite(db, token)
    if p := password_problem(body.password):
        raise HTTPException(422, p)
    if db.scalar(select(User).where(User.email == inv.email)):
        raise HTTPException(409, "An account with this email already exists. Sign in instead.")
    user = User(
        email=inv.email, name=clean_text(body.name, 120, "Name", True),
        company=clean_text(body.company or inv.company, 160, "Company"),
        role=inv.role, password_hash=hash_password(body.password),
    )
    db.add(user)
    inv.used_at = datetime.now(UTC)
    db.commit()
    sess = start_session(db, response, user)
    return _session_payload(db, sess)


class PasswordIn(BaseModel):
    current: str
    new: str


@router.post("/auth/password")
def change_password(body: PasswordIn, db: Session = Depends(get_db), user: User = Depends(require_user),
                    sess: UserSession = Depends(current_session)):
    if not verify_password(body.current, user.password_hash):
        raise HTTPException(403, "Your current password is not right.")
    if p := password_problem(body.new):
        raise HTTPException(422, p)
    user.password_hash = hash_password(body.new)
    # Whoever else is signed in with the old password is signed out.
    db.execute(delete(UserSession).where(UserSession.user_id == user.id, UserSession.id != sess.id))
    db.commit()
    return {"ok": True}


# ---------- forgotten passwords ----------
RESET_HOURS = 24


def make_reset(db: Session, user: User) -> str:
    """A link that lets this person choose a new password. It works once; older links stop working."""
    db.execute(delete(PasswordReset).where(PasswordReset.user_id == user.id))
    token = new_token()
    db.add(PasswordReset(user_id=user.id, token_hash=hash_token(token), expires_at=datetime.now(UTC) + timedelta(hours=RESET_HOURS)))
    db.commit()
    return token


class ForgotIn(BaseModel):
    email: str


def _email_reset(email: str) -> None:
    with SessionLocal() as db:
        s = store_settings(db)
        user = db.scalar(select(User).where(User.email == email, User.is_active.is_(True)))
        if user:
            link = f"{get_settings().public_url.rstrip('/')}/#/reset/{make_reset(db, user)}"
            send(s, email, f"Choose a new password for {s.store_name}",
                 f"Hello {user.name},\n\nOpen this link to choose a new password. It works once, for {RESET_HOURS} hours:\n{link}\n\n"
                 "If you didn't ask for this, you can ignore this email.\n")


@router.post("/auth/forgot")
def forgot_password(body: ForgotIn, request: Request, later: BackgroundTasks, db: Session = Depends(get_db)):
    s = store_settings(db)
    if not (s.smtp_enabled and s.smtp_host):
        raise HTTPException(409, "This store doesn't send email. Ask the store for a new password link.")
    where = _address(request)
    if reset_throttle.blocked(where):
        raise HTTPException(429, "Too many tries. Wait an hour and try again.")
    reset_throttle.fail(where)
    # Sent afterwards, so the answer is the same (and takes as long) whether the account exists or not.
    later.add_task(_email_reset, clean_email(body.email))
    return {"ok": True}


def _valid_reset(db: Session, token: str) -> PasswordReset:
    r = db.scalar(select(PasswordReset).where(PasswordReset.token_hash == hash_token(token)))
    if r is None or r.used_at is not None or not r.user.is_active:
        raise HTTPException(404, "This link is not valid or was already used.")
    exp = r.expires_at if r.expires_at.tzinfo else r.expires_at.replace(tzinfo=UTC)
    if exp < datetime.now(UTC):
        raise HTTPException(410, "This link has expired. Ask for a new one.")
    return r


@router.get("/auth/reset/{token}")
def reset_info(token: str, db: Session = Depends(get_db)):
    return {"email": _valid_reset(db, token).user.email}


class ResetIn(BaseModel):
    password: str


@router.post("/auth/reset/{token}")
def reset_password(token: str, body: ResetIn, response: Response, db: Session = Depends(get_db)):
    r = _valid_reset(db, token)
    if p := password_problem(body.password):
        raise HTTPException(422, p)
    r.user.password_hash = hash_password(body.password)
    r.used_at = datetime.now(UTC)
    db.execute(delete(UserSession).where(UserSession.user_id == r.user_id))
    db.commit()
    account_throttle.clear(r.user.email)
    return _session_payload(db, start_session(db, response, r.user))


class ProfileIn(BaseModel):
    name: str | None = None
    company: str | None = None
    phone: str | None = None


@router.patch("/me")
def update_me(body: ProfileIn, db: Session = Depends(get_db), user: User = Depends(require_user)):
    if body.name is not None:
        user.name = clean_text(body.name, 120, "Name", True)
    if body.company is not None:
        user.company = clean_text(body.company, 160, "Company")
    if body.phone is not None:
        user.phone = clean_text(body.phone, 60, "Phone")
    db.commit()
    return user_out(user)


INVITE_DAYS = 14


def make_invite(db: Session, email: str, role: str, name: str, company: str, by: int) -> tuple[Invite, str]:
    token = new_token()
    inv = Invite(token_hash=hash_token(token), email=email, role=role, name=name, company=company, created_by=by,
                 expires_at=datetime.now(UTC) + timedelta(days=INVITE_DAYS))
    db.add(inv)
    db.commit()
    return inv, token
