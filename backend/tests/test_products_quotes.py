import json

from tests.conftest import DEMO, demo_catalogue, make_user, upload_product


def test_upload_and_download_model(owner):
    p = upload_product(owner)
    assert len(p["parts"]) == 14 and p["part_count"] == 35
    r = owner.get(f"/api/products/{p['id']}/model")
    assert r.status_code == 200 and r.content[:4] == b"glTF"


def test_non_glb_upload_rejected(owner):
    r = owner.post("/api/products", files={"model": ("m.glb", b"not a model", "model/gltf-binary")},
                   data={"catalogue": json.dumps(demo_catalogue())})
    assert r.status_code == 422


def test_unsafe_thumbnail_rejected(owner):
    cat = demo_catalogue()
    cat["parts"][0]["thumb_svg"] = '<svg onload="alert(1)"></svg>'
    with open(DEMO / "gx40.glb", "rb") as f:
        r = owner.post("/api/products", files={"model": ("m.glb", f)}, data={"catalogue": json.dumps(cat)})
    assert r.status_code == 422


def test_replacing_the_model_keeps_prices(owner):
    p = upload_product(owner)
    pid, part = p["id"], p["parts"][1]
    owner.patch(f"/api/products/{pid}/parts", json=[{"id": part["id"], "price": 123.45, "price_currency": "USD", "stock_qty": 7}])
    with open(DEMO / "gx40.glb", "rb") as f:
        r = owner.put(f"/api/products/{pid}/model", files={"model": ("m.glb", f)}, data={"catalogue": json.dumps(demo_catalogue())})
    assert r.status_code == 200
    again = next(x for x in r.json()["parts"] if x["part_no"] == part["part_no"])
    assert again["price"] == 123.45 and again["stock_qty"] == 7


def test_prices_in_pesos_stay_as_typed(owner):
    p = upload_product(owner)
    part = p["parts"][0]
    owner.patch("/api/settings", json={"currency": "PHP", "php_rate": 50})
    parts = owner.patch(f"/api/products/{p['id']}/parts", json=[{"id": part["id"], "price": 5000, "price_currency": "PHP"}]).json()
    assert parts[0]["price_usd"] == 100.0
    owner.patch("/api/settings", json={"php_rate": 40})
    again = owner.get(f"/api/products/{p['id']}").json()["parts"][0]
    assert again["price"] == 5000 and again["price_usd"] == 125.0


def test_quote_prices_come_from_the_server(owner, buyer):
    p = upload_product(owner)
    a, b = p["parts"][0], p["parts"][1]
    owner.patch(f"/api/products/{p['id']}/parts", json=[{"id": a["id"], "price": 100, "price_currency": "USD"},
                                                         {"id": b["id"], "price": 2900, "price_currency": "PHP"}])
    owner.patch("/api/settings", json={"currency": "PHP", "php_rate": 58, "break1_qty": 10, "break1_off": 8})
    r = buyer.post("/api/quotes", json={"lines": [{"part_id": a["id"], "qty": 10}, {"part_id": b["id"], "qty": 1}],
                                         "company": "Acme", "contact_name": "Dana", "email": "dana@example.com"})
    assert r.status_code == 200, r.text
    q = r.json()
    assert q["currency"] == "PHP"
    assert q["lines"][0]["unit_price"] == round(100 * 0.92 * 58, 2)  # volume price from 10 pieces
    assert q["lines"][1]["unit_price"] == 2900.0
    assert q["subtotal"] == round(q["lines"][0]["line_total"] + 2900, 2)
    assert q["number"].startswith("Q-")


def test_buyers_see_only_their_quotes_and_can_only_cancel(owner, buyer, sales):
    p = upload_product(owner)
    line = [{"part_id": p["parts"][0]["id"], "qty": 1}]
    q = buyer.post("/api/quotes", json={"lines": line, "company": "A", "contact_name": "D", "email": "d@example.com"}).json()
    other = make_user(owner, "other@example.com", "buyer")
    assert other.get(f"/api/quotes/{q['id']}").status_code == 404
    assert other.get("/api/quotes").json() == []
    assert len(owner.get("/api/quotes").json()) == 1
    assert buyer.patch(f"/api/quotes/{q['id']}", json={"status": "won"}).status_code == 403
    assert sales.patch(f"/api/quotes/{q['id']}", json={"status": "reviewing", "owner_note": "On it"}).json()["status"] == "reviewing"
    assert buyer.patch(f"/api/quotes/{q['id']}", json={"status": "cancelled"}).status_code == 403  # no longer new
    assert buyer.get(f"/api/quotes/{q['id']}").json()["owner_note"] == "On it"


def test_buyer_cannot_quote_unlisted_or_draft_parts(owner, buyer):
    p = upload_product(owner)
    part = p["parts"][0]
    owner.patch(f"/api/products/{p['id']}/parts", json=[{"id": part["id"], "listed": False}])
    body = {"lines": [{"part_id": part["id"], "qty": 1}], "company": "A", "contact_name": "D", "email": "d@example.com"}
    assert buyer.post("/api/quotes", json=body).status_code == 404


def test_quote_validation(owner, buyer):
    p = upload_product(owner)
    pid = p["parts"][0]["id"]
    base = {"company": "A", "contact_name": "D", "email": "d@example.com"}
    assert buyer.post("/api/quotes", json={**base, "lines": []}).status_code == 422
    assert buyer.post("/api/quotes", json={**base, "lines": [{"part_id": pid, "qty": 0}]}).status_code == 422
    assert buyer.post("/api/quotes", json={**base, "email": "nope", "lines": [{"part_id": pid, "qty": 1}]}).status_code == 422


def test_delete_product_removes_file(owner):
    from partline_api.routes.products import models_dir

    p = upload_product(owner)
    before = len(list(models_dir().iterdir()))
    assert owner.delete(f"/api/products/{p['id']}").status_code == 200
    assert len(list(models_dir().iterdir())) == before - 1
