import re
import time
from collections import defaultdict, deque

from fastapi import HTTPException
from sqlalchemy.orm import Session

from partline_api.models import StoreSettings, User
from partline_api.pricing import price_breaks


def store_settings(db: Session) -> StoreSettings:
    s = db.get(StoreSettings, 1)
    if s is None:
        s = StoreSettings(id=1)
        db.add(s)
        db.commit()
    return s


def public_settings(s: StoreSettings) -> dict:
    return {
        "store_name": s.store_name, "currency": s.currency, "php_rate": s.php_rate,
        "allow_signup": s.allow_signup, "tagline": s.tagline, "contact": s.contact,
        "accent": s.accent, "logo": s.logo, "open_catalogue": s.open_catalogue,
        "breaks": price_breaks(s), "email_on": bool(s.smtp_enabled and s.smtp_host),
    }


def user_out(u: User) -> dict:
    return {
        "id": u.id, "email": u.email, "name": u.name, "company": u.company, "phone": u.phone,
        "role": u.role, "is_active": u.is_active,
        "created_at": u.created_at.isoformat() if u.created_at else None,
        "last_login_at": u.last_login_at.isoformat() if u.last_login_at else None,
    }


EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def clean_email(v: str) -> str:
    v = (v or "").strip().lower()
    if not EMAIL_RE.match(v) or len(v) > 254:
        raise HTTPException(422, "Enter a valid email address.")
    return v


def clean_text(v: str | None, max_len: int, field: str, required: bool = False) -> str:
    v = (v or "").strip()
    if required and not v:
        raise HTTPException(422, f"{field} is required.")
    if len(v) > max_len:
        raise HTTPException(422, f"{field} can be at most {max_len} characters.")
    return v


class Throttle:
    """Simple in-memory limit: N counted tries per key per window."""

    def __init__(self, limit: int = 8, window: float = 900):
        self.limit, self.window = limit, window
        self.fails: dict[str, deque] = defaultdict(deque)

    def blocked(self, key: str) -> bool:
        q = self.fails[key]
        cutoff = time.monotonic() - self.window
        while q and q[0] < cutoff:
            q.popleft()
        return len(q) >= self.limit

    def fail(self, key: str) -> None:
        if len(self.fails) > 20000:  # forget old keys so made-up ones can't fill the memory
            cutoff = time.monotonic() - self.window
            for k in [k for k, q in self.fails.items() if not q or q[-1] < cutoff]:
                del self.fails[k]
        self.fails[key].append(time.monotonic())

    def clear(self, key: str) -> None:
        self.fails.pop(key, None)


login_throttle = Throttle(8)  # per email and address
account_throttle = Throttle(30)  # per email, whatever the address
address_throttle = Throttle(100)  # per address, whatever the email
signup_throttle = Throttle(10, 3600)  # new accounts per address
reset_throttle = Throttle(5, 3600)  # reset emails per address
ALL_THROTTLES = (login_throttle, account_throttle, address_throttle, signup_throttle, reset_throttle)
