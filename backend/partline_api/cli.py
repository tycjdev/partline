"""Start-up helper used by the container: migrate, optionally seed the demo, then serve.

Also: `reset-password EMAIL` prints a link for choosing a new password, for an owner who is locked out.
"""

import os
import subprocess
import sys


def reset_password(email: str) -> None:
    from sqlalchemy import select

    from partline_api.config import get_settings
    from partline_api.db import SessionLocal
    from partline_api.models import User
    from partline_api.routes.auth import RESET_HOURS, make_reset

    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.email == email.strip().lower(), User.is_active.is_(True)))
        if user is None:
            sys.exit(f"No active account with the email {email}.")
        print(f"Open this link to choose a new password for {user.email}. It works once, for {RESET_HOURS} hours:")
        print(f"{get_settings().public_url.rstrip('/')}/#/reset/{make_reset(db, user)}")


def main() -> None:
    cmd = sys.argv[1] if len(sys.argv) > 1 else "web"
    if cmd == "reset-password":
        if len(sys.argv) != 3:
            sys.exit("Usage: reset-password someone@example.com")
        return reset_password(sys.argv[2])
    subprocess.run(["alembic", "upgrade", "head"], check=True)
    if cmd == "demo" or os.environ.get("PARTLINE_DEMO", "").lower() in ("1", "true", "yes"):
        subprocess.run([sys.executable, "-m", "partline_api.demo"], check=True)
        if cmd == "demo":
            return
    args = ["uvicorn", "partline_api.main:app", "--host", "0.0.0.0", "--port", "8080"]
    # A visitor can write anything in X-Forwarded-For, so it only counts when it comes from a proxy named here.
    trusted = os.environ.get("PARTLINE_TRUSTED_PROXIES", "").strip()
    args += ["--proxy-headers", "--forwarded-allow-ips", trusted] if trusted else ["--no-proxy-headers"]
    os.execvp("uvicorn", args)


if __name__ == "__main__":
    main()
