"""Answering quotes, forgotten passwords, sign-in limits and looking around without an account."""

from datetime import date, timedelta

from tests.conftest import PASSWORD, Client, make_user, signed_in, upload_product

WHO = {"company": "Acme", "contact_name": "Dana", "email": "dana@example.com"}


def ask(owner, buyer, price=100):
    p = upload_product(owner)
    a, b = p["parts"][:2]
    if price is not None:
        owner.patch(f"/api/products/{p['id']}/parts", json=[{"id": a["id"], "price": price}])
    r = buyer.post("/api/quotes", json={**WHO, "lines": [{"part_id": a["id"], "qty": 2}, {"part_id": b["id"], "qty": 1}]})
    assert r.status_code == 200, r.text
    return p, r.json()


def test_buyers_never_see_the_estimate_as_a_price(owner, buyer):
    p, q = ask(owner, buyer)
    seen = buyer.get(f"/api/products/{p['id']}").json()["parts"]
    assert seen[0]["price_usd"] == 100 and seen[1]["price_usd"] is None
    assert (q["subtotal"], q["unpriced"]) == (200, 1) and q["lines"][1]["unit_price"] is None


def test_the_store_answers_and_the_buyer_accepts(owner, buyer, sales):
    _, q = ask(owner, buyer)
    a, b = (ln["id"] for ln in q["lines"])
    url = f"/api/quotes/{q['id']}"
    assert sales.patch(url, json={"status": "quoted"}).status_code == 422  # one line has no price yet
    r = sales.patch(url, json={"status": "reviewing", "lines": [{"id": a, "price": 90}, {"id": b, "price": 40}], "delivery_cost": 15})
    assert r.json()["total"] == 235
    draft = buyer.get(url).json()
    assert draft["answered"] is False and draft["total"] == 200 and draft["lines"][1]["unit_price"] is None  # not sent yet
    until = (date.today() + timedelta(days=30)).isoformat()
    assert sales.patch(url, json={"status": "quoted", "valid_until": until, "ship_by": until, "owner_note": "Ready soon"}).status_code == 200
    got = buyer.get(url).json()
    assert (got["total"], got["valid_until"], got["answered"], got["owner_note"]) == (235, until, True, "Ready soon")
    assert buyer.patch(url, json={"status": "won", "delivery_cost": 0}).status_code == 403
    assert buyer.patch(url, json={"status": "won"}).json()["status"] == "won"
    assert buyer.patch(url, json={"status": "lost"}).status_code == 403
    assert sales.patch(url, json={"delivery_cost": 1}).status_code == 409  # closed


def test_buyer_cannot_accept_before_the_answer_or_after_the_last_day(owner, buyer, db):
    from partline_api.models import Quote

    _, q = ask(owner, buyer)
    url = f"/api/quotes/{q['id']}"
    assert buyer.patch(url, json={"status": "won"}).status_code == 403
    prices = [{"id": ln["id"], "price": 5} for ln in q["lines"]]
    assert owner.patch(url, json={"status": "quoted", "lines": prices, "valid_until": "2020-01-01"}).status_code == 422
    assert owner.patch(url, json={"status": "quoted", "lines": prices, "valid_until": "soon"}).status_code == 422
    assert owner.patch(url, json={"status": "quoted", "lines": prices}).status_code == 200
    db.get(Quote, q["id"]).valid_until = (date.today() - timedelta(days=2)).isoformat()
    db.commit()
    assert buyer.get(url).json()["expired"] is True and buyer.patch(url, json={"status": "won"}).status_code == 409


def test_an_open_answer_can_only_change_by_sending_it_again(owner, buyer):
    _, q = ask(owner, buyer)
    url, prices = f"/api/quotes/{q['id']}", [{"id": ln["id"], "price": 5} for ln in q["lines"]]
    owner.patch(url, json={"status": "quoted", "lines": prices})
    assert owner.patch(url, json={"delivery_cost": 99}).status_code == 409
    assert owner.patch(url, json={"status": "quoted", "delivery_cost": 99}).json()["total"] == 114


def test_a_made_up_address_does_not_get_more_tries(owner):
    c = Client()
    codes = [c.c.post("/api/auth/login", json={"email": "owner@example.com", "password": "nope"},
                      headers={"X-Forwarded-For": f"9.9.9.{i}"}).status_code for i in range(12)]
    assert codes[:8] == [401] * 8 and codes[8:] == [429] * 4


def test_the_server_only_believes_named_proxies(monkeypatch):
    from partline_api import cli

    seen = {}
    monkeypatch.setattr(cli.subprocess, "run", lambda *a, **k: None)
    monkeypatch.setattr(cli.os, "execvp", lambda f, args: seen.update(args=args))
    monkeypatch.setattr(cli.sys, "argv", ["cli"])
    monkeypatch.delenv("PARTLINE_TRUSTED_PROXIES", raising=False)
    cli.main()
    assert "--no-proxy-headers" in seen["args"] and "*" not in seen["args"]
    monkeypatch.setenv("PARTLINE_TRUSTED_PROXIES", "172.18.0.1")
    cli.main()
    assert seen["args"][-2:] == ["--forwarded-allow-ips", "172.18.0.1"]


def test_signups_are_limited(owner):
    codes = [Client().post("/api/auth/signup", json={"name": "N", "email": f"n{i}@example.com", "password": PASSWORD}).status_code for i in range(12)]
    assert codes == [200] * 10 + [429] * 2


def test_changing_the_password_signs_out_everyone_else(owner):
    other = signed_in("owner@example.com")
    owner.post("/api/auth/password", json={"current": PASSWORD, "new": "Another-pass-22"})
    assert other.get("/api/products").status_code == 401 and owner.get("/api/products").status_code == 200


def test_owner_can_send_a_new_password_link(owner, buyer, sales):
    uid = buyer.get("/api/session").json()["user"]["id"]
    assert sales.post(f"/api/users/{uid}/reset-link").status_code == 403
    first = owner.post(f"/api/users/{uid}/reset-link").json()["path"].rsplit("/", 1)[1]
    token = owner.post(f"/api/users/{uid}/reset-link").json()["path"].rsplit("/", 1)[1]
    c = Client()
    assert c.get(f"/api/auth/reset/{first}").status_code == 404  # a newer link replaces it
    assert c.get(f"/api/auth/reset/{token}").json()["email"] == "buyer@example.com"
    assert c.post(f"/api/auth/reset/{token}", json={"password": "short"}).status_code == 422
    assert c.post(f"/api/auth/reset/{token}", json={"password": "Brand-new-pass-3"}).status_code == 200
    assert buyer.get("/api/quotes").status_code == 401  # old sessions end
    assert c.get("/api/quotes").status_code == 200
    assert Client().post(f"/api/auth/reset/{token}", json={"password": "Brand-new-pass-4"}).status_code == 404
    assert signed_in("buyer@example.com", "Brand-new-pass-3")


def test_forgotten_password_by_email(owner, buyer, monkeypatch):
    from partline_api.routes import auth

    assert Client().post("/api/auth/forgot", json={"email": "buyer@example.com"}).status_code == 409  # no email set up
    owner.patch("/api/settings", json={"smtp_enabled": True, "smtp_host": "mail.example.com"})
    sent = []
    monkeypatch.setattr(auth, "send", lambda s, to, subject, body: sent.append((to, body)) or True)
    assert Client().post("/api/auth/forgot", json={"email": "nobody@example.com"}).json() == {"ok": True}
    assert sent == []
    assert Client().post("/api/auth/forgot", json={"email": "buyer@example.com"}).json() == {"ok": True}
    assert sent[0][0] == "buyer@example.com" and "/#/reset/" in sent[0][1]


def test_mail_password_is_not_stored_readable(owner, db):
    from partline_api.models import StoreSettings
    from partline_api.security import unseal

    owner.patch("/api/settings", json={"smtp_password": "mail-pass-1"})
    stored = db.get(StoreSettings, 1).smtp_password
    assert "mail-pass-1" not in stored and unseal(stored) == "mail-pass-1"


def test_looking_around_without_an_account(owner):
    p = upload_product(owner)
    draft = upload_product(owner, published=False)
    v = Client()
    assert v.get("/api/products").status_code == 401
    owner.patch("/api/settings", json={"open_catalogue": True})
    assert [x["id"] for x in v.get("/api/products").json()] == [p["id"]]
    assert "estimate_usd" not in v.get(f"/api/products/{p['id']}").json()["parts"][0]
    assert v.get(f"/api/products/{p['id']}/model").status_code == 200
    assert v.get(f"/api/products/{draft['id']}").status_code == 404
    for path in ("/api/quotes", "/api/users", "/api/settings"):
        assert v.get(path).status_code == 401
    assert v.post("/api/quotes", json={**WHO, "lines": [{"part_id": p["parts"][0]["id"], "qty": 1}]}).status_code == 401


def test_volume_discounts_belong_to_the_owner(owner):
    assert owner.get("/api/settings").json()["breaks"] == []
    r = owner.patch("/api/settings", json={"break1_qty": 5, "break1_off": 10, "break2_qty": 20, "break2_off": 25}).json()
    assert r["breaks"] == [{"min": 5, "off": 10}, {"min": 20, "off": 25}]
    assert owner.patch("/api/settings", json={"break2_qty": 5}).status_code == 422
    assert owner.patch("/api/settings", json={"break1_off": 95}).status_code == 422


def test_new_people_start_clean(owner):
    assert make_user(owner, "x@example.com", "sales").get("/api/products").json() == []
