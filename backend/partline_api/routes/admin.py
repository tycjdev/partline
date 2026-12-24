"""Owner-only: people, invitations and store settings."""

import re

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from partline_api.auth import owner_only
from partline_api.config import get_settings
from partline_api.db import get_db
from partline_api.mail import send
from partline_api.models import ROLES, Invite, User, UserSession
from partline_api.routes.auth import RESET_HOURS, make_invite, make_reset
from partline_api.routes.common import clean_email, clean_text, public_settings, store_settings, user_out
from partline_api.security import seal

router = APIRouter(prefix="/api", tags=["admin"])


@router.get("/users")
def list_users(db: Session = Depends(get_db), _: User = Depends(owner_only)):
    return [user_out(u) for u in db.scalars(select(User).order_by(User.role, User.name))]


class UserPatch(BaseModel):
    role: str | None = None
    is_active: bool | None = None
    name: str | None = None
    company: str | None = None


@router.patch("/users/{user_id}")
def update_user(user_id: int, body: UserPatch, db: Session = Depends(get_db), me: User = Depends(owner_only)):
    u = db.get(User, user_id)
    if u is None:
        raise HTTPException(404, "No such account.")
    losing_owner = u.role == "owner" and ((body.role and body.role != "owner") or body.is_active is False)
    if losing_owner:
        owners = db.scalar(select(func.count(User.id)).where(User.role == "owner", User.is_active.is_(True)))
        if owners <= 1:
            raise HTTPException(409, "The store needs at least one active owner.")
    if body.role is not None:
        if body.role not in ROLES:
            raise HTTPException(422, "Role must be owner, sales or buyer.")
        u.role = body.role
    if body.is_active is not None:
        u.is_active = body.is_active
        if not body.is_active:
            for s in db.scalars(select(UserSession).where(UserSession.user_id == u.id)):
                db.delete(s)
    if body.name is not None:
        u.name = clean_text(body.name, 120, "Name", True)
    if body.company is not None:
        u.company = clean_text(body.company, 160, "Company")
    db.commit()
    return user_out(u)


@router.post("/users/{user_id}/reset-link")
def reset_link(user_id: int, db: Session = Depends(get_db), me: User = Depends(owner_only)):
    """For someone who forgot their password: a link the owner can send them."""
    u = db.get(User, user_id)
    if u is None or not u.is_active:
        raise HTTPException(404, "No such active account.")
    path = f"/#/reset/{make_reset(db, u)}"
    s = store_settings(db)
    emailed = send(s, u.email, f"Choose a new password for {s.store_name}",
                   f"Hello {u.name},\n\n{me.name} sent you this link to choose a new password. It works once, "
                   f"for {RESET_HOURS} hours:\n{get_settings().public_url.rstrip('/')}{path}\n")
    return {"email": u.email, "path": path, "emailed": emailed, "hours": RESET_HOURS}


class InviteIn(BaseModel):
    email: str
    role: str = "buyer"
    name: str = ""
    company: str = ""


@router.post("/invites")
def create_invite(body: InviteIn, db: Session = Depends(get_db), me: User = Depends(owner_only)):
    if body.role not in ROLES:
        raise HTTPException(422, "Role must be owner, sales or buyer.")
    email = clean_email(body.email)
    if db.scalar(select(User).where(User.email == email)):
        raise HTTPException(409, "Someone with that email already has an account.")
    inv, token = make_invite(db, email, body.role, clean_text(body.name, 120, "Name"),
                             clean_text(body.company, 160, "Company"), me.id)
    link = f"{get_settings().public_url.rstrip('/')}/#/invite/{token}"
    s = store_settings(db)
    emailed = send(s, email, f"You're invited to {s.store_name}",
                   f"Hello{(' ' + inv.name) if inv.name else ''},\n\n{me.name} invited you to {s.store_name}.\n"
                   f"Open this link to set your password (it works for 14 days):\n{link}\n")
    return {"id": inv.id, "email": inv.email, "role": inv.role, "link": link, "path": f"/#/invite/{token}", "emailed": emailed}


@router.get("/invites")
def list_invites(db: Session = Depends(get_db), _: User = Depends(owner_only)):
    rows = db.scalars(select(Invite).where(Invite.used_at.is_(None)).order_by(Invite.created_at.desc()))
    return [{"id": i.id, "email": i.email, "role": i.role, "name": i.name, "company": i.company,
             "expires_at": i.expires_at.isoformat()} for i in rows]


@router.delete("/invites/{invite_id}")
def delete_invite(invite_id: int, db: Session = Depends(get_db), _: User = Depends(owner_only)):
    inv = db.get(Invite, invite_id)
    if inv:
        db.delete(inv)
        db.commit()
    return {"ok": True}


@router.get("/settings")
def get_settings_full(db: Session = Depends(get_db), _: User = Depends(owner_only)):
    s = store_settings(db)
    return {
        **public_settings(s),
        "break1_qty": s.break1_qty, "break1_off": s.break1_off, "break2_qty": s.break2_qty, "break2_off": s.break2_off,
        "smtp_enabled": s.smtp_enabled, "smtp_host": s.smtp_host, "smtp_port": s.smtp_port,
        "smtp_user": s.smtp_user, "smtp_from": s.smtp_from, "notify_email": s.notify_email,
        "smtp_has_password": bool(s.smtp_password),
    }


class SettingsIn(BaseModel):
    store_name: str | None = None
    currency: str | None = None
    php_rate: float | None = None
    allow_signup: bool | None = None
    open_catalogue: bool | None = None
    break1_qty: int | None = None
    break1_off: float | None = None
    break2_qty: int | None = None
    break2_off: float | None = None
    tagline: str | None = None
    contact: str | None = None
    accent: str | None = None
    logo: str | None = None
    remove_logo: bool | None = None
    smtp_enabled: bool | None = None
    smtp_host: str | None = None
    smtp_port: int | None = None
    smtp_user: str | None = None
    smtp_password: str | None = None
    smtp_from: str | None = None
    notify_email: str | None = None


LOGO_RE = re.compile(r"^data:image/png;base64,[A-Za-z0-9+/=]+$")


@router.patch("/settings")
def update_settings(body: SettingsIn, db: Session = Depends(get_db), _: User = Depends(owner_only)):
    s = store_settings(db)
    if body.store_name is not None:
        s.store_name = clean_text(body.store_name, 160, "Store name", True)
    if body.currency is not None:
        if body.currency not in ("USD", "PHP"):
            raise HTTPException(422, "Currency must be USD or PHP.")
        s.currency = body.currency
    if body.php_rate is not None:
        if not 1 <= body.php_rate <= 1000:
            raise HTTPException(422, "Enter pesos per US dollar, between 1 and 1000.")
        s.php_rate = body.php_rate
    if body.allow_signup is not None:
        s.allow_signup = body.allow_signup
    if body.open_catalogue is not None:
        s.open_catalogue = body.open_catalogue
    for f in ("break1_qty", "break2_qty"):
        v = getattr(body, f)
        if v is not None:
            if not 2 <= v <= 1_000_000:
                raise HTTPException(422, "A volume discount starts at 2 pieces or more.")
            setattr(s, f, v)
    for f in ("break1_off", "break2_off"):
        v = getattr(body, f)
        if v is not None:
            if not 0 <= v <= 90:
                raise HTTPException(422, "A volume discount is between 0 and 90 percent.")
            setattr(s, f, round(v, 2))
    if s.break1_off and s.break2_off and s.break1_qty == s.break2_qty:
        db.rollback()
        raise HTTPException(422, "The two volume discounts need different quantities.")
    if body.tagline is not None:
        s.tagline = clean_text(body.tagline, 240, "Tagline")
    if body.contact is not None:
        s.contact = clean_text(body.contact, 240, "Contact line")
    if body.accent is not None:
        if not re.fullmatch(r"#[0-9a-fA-F]{6}", body.accent):
            raise HTTPException(422, "Brand colour must look like #c2410c.")
        s.accent = body.accent
    if body.remove_logo:
        s.logo = None
    elif body.logo is not None:
        if len(body.logo) > 1_500_000 or not LOGO_RE.match(body.logo):
            raise HTTPException(422, "The logo must be a PNG under about 1 MB.")
        s.logo = body.logo
    for f in ("smtp_enabled", "smtp_port"):
        v = getattr(body, f)
        if v is not None:
            setattr(s, f, v)
    for f, n in (("smtp_host", 200), ("smtp_user", 200), ("smtp_from", 254), ("notify_email", 254)):
        v = getattr(body, f)
        if v is not None:
            setattr(s, f, clean_text(v, n, f))
    if body.smtp_password:
        s.smtp_password = seal(body.smtp_password[:200])
    db.commit()
    return get_settings_full(db)
