import hashlib
import os
import secrets
from pathlib import Path

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from cryptography.fernet import Fernet, InvalidToken

_hasher = PasswordHasher()
MIN_PASSWORD_LENGTH = 10
_DUMMY = _hasher.hash("not-a-real-password")


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str | None) -> bool:
    try:
        return _hasher.verify(password_hash or _DUMMY, password) and bool(password_hash)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def new_token() -> str:
    return secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def password_problem(password: str) -> str | None:
    if len(password) < MIN_PASSWORD_LENGTH:
        return f"Use at least {MIN_PASSWORD_LENGTH} characters."
    if len(password) > 200:
        return "Use at most 200 characters."
    if password.isalpha() and password.lower() == password:
        return "Mix in a capital letter, a number or a symbol."
    return None


def _box() -> Fernet:
    """The key lives in the data folder, not in the database, so a copy of the database alone can't open secrets."""
    from partline_api.config import get_settings

    path = Path(get_settings().data_dir) / "secret.key"
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "wb") as f:
            f.write(Fernet.generate_key())
    return Fernet(path.read_bytes())


def seal(secret: str) -> str:
    return "enc:" + _box().encrypt(secret.encode()).decode() if secret else ""


def unseal(stored: str) -> str:
    if not stored.startswith("enc:"):
        return stored
    try:
        return _box().decrypt(stored[4:].encode()).decode()
    except InvalidToken:
        return ""
