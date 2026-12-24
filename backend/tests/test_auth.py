from tests.conftest import PASSWORD, Client, make_user, signed_in


def test_first_setup_creates_owner_once(owner):
    s = owner.get("/api/session").json()
    assert s["user"]["role"] == "owner"
    assert s["settings"]["store_name"] == "Test Parts"
    again = Client().post("/api/setup", json={"name": "X", "email": "x@example.com", "password": PASSWORD})
    assert again.status_code == 409


def test_session_reports_setup_needed_on_empty_store():
    s = Client().get("/api/session").json()
    assert s["needs_setup"] is True and s["user"] is None


def test_passwords_are_hashed_and_checked(owner, db):
    from partline_api.models import User

    u = db.query(User).filter_by(email="owner@example.com").one()
    assert u.password_hash.startswith("$argon2") and PASSWORD not in u.password_hash
    assert Client().post("/api/auth/login", json={"email": "owner@example.com", "password": "wrong-password-1"}).status_code == 401
    assert signed_in("OWNER@example.com").get("/api/session").json()["user"]["email"] == "owner@example.com"


def test_weak_password_rejected(owner):
    r = owner.post("/api/invites", json={"email": "b@example.com", "role": "buyer"})
    token = r.json()["path"].rsplit("/", 1)[1]
    r = Client().post(f"/api/invites/{token}/accept", json={"name": "B", "password": "short"})
    assert r.status_code == 422


def test_login_is_throttled(owner):
    c = Client()
    for _ in range(8):
        assert c.post("/api/auth/login", json={"email": "owner@example.com", "password": "nope-nope-nope"}).status_code == 401
    r = c.post("/api/auth/login", json={"email": "owner@example.com", "password": PASSWORD})
    assert r.status_code == 429


def test_changes_need_the_csrf_token(owner):
    owner.csrf = None
    r = owner.patch("/api/settings", json={"store_name": "Hacked"})
    assert r.status_code == 403
    r = owner.post("/api/auth/logout")
    assert r.status_code == 403


def test_logout_ends_the_session(owner):
    assert owner.post("/api/auth/logout").status_code == 200
    assert owner.get("/api/session").json()["user"] is None
    assert owner.get("/api/products").status_code == 401


def test_buyer_signup_respects_setting(owner):
    r = Client().post("/api/auth/signup", json={"name": "New", "email": "new@example.com", "password": PASSWORD})
    assert r.status_code == 200 and r.json()["user"]["role"] == "buyer"
    owner.patch("/api/settings", json={"allow_signup": False})
    r = Client().post("/api/auth/signup", json={"name": "N2", "email": "n2@example.com", "password": PASSWORD})
    assert r.status_code == 403


def test_signup_cannot_pick_a_role(owner):
    r = Client().post("/api/auth/signup", json={"name": "Sneaky", "email": "s@example.com", "password": PASSWORD, "role": "owner"})
    assert r.json()["user"]["role"] == "buyer"


def test_invite_works_once(owner):
    r = owner.post("/api/invites", json={"email": "sp@example.com", "role": "sales"})
    token = r.json()["path"].rsplit("/", 1)[1]
    assert Client().get(f"/api/invites/{token}").json()["role"] == "sales"
    assert Client().post(f"/api/invites/{token}/accept", json={"name": "S", "password": PASSWORD}).status_code == 200
    assert Client().post(f"/api/invites/{token}/accept", json={"name": "S", "password": PASSWORD}).status_code == 404


def test_deactivated_user_is_signed_out(owner):
    b = make_user(owner, "b@example.com", "buyer")
    uid = b.get("/api/session").json()["user"]["id"]
    assert owner.patch(f"/api/users/{uid}", json={"is_active": False}).status_code == 200
    assert b.get("/api/products").status_code == 401
    assert Client().post("/api/auth/login", json={"email": "b@example.com", "password": PASSWORD}).status_code == 401


def test_last_owner_cannot_be_removed(owner):
    me = owner.get("/api/session").json()["user"]["id"]
    assert owner.patch(f"/api/users/{me}", json={"role": "buyer"}).status_code == 409
    assert owner.patch(f"/api/users/{me}", json={"is_active": False}).status_code == 409


def test_change_password(owner):
    assert owner.post("/api/auth/password", json={"current": "bad", "new": "Another-pass-22"}).status_code == 403
    assert owner.post("/api/auth/password", json={"current": PASSWORD, "new": "Another-pass-22"}).status_code == 200
    assert signed_in("owner@example.com", "Another-pass-22")
