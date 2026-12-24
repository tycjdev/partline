"""Every route checks who is calling. These tests walk the routes for each role."""

import pytest

from tests.conftest import Client, upload_product

OWNER_ONLY = [
    ("get", "/api/users", None), ("patch", "/api/users/1", {"name": "x"}), ("post", "/api/invites", {"email": "a@b.co"}),
    ("get", "/api/invites", None), ("delete", "/api/invites/1", None), ("get", "/api/settings", None),
    ("patch", "/api/settings", {"store_name": "x"}), ("patch", "/api/products/{pid}", {"published": False}),
    ("delete", "/api/products/{pid}", None), ("patch", "/api/products/{pid}/parts", []),
]
SIGNED_IN = [("get", "/api/products", None), ("get", "/api/products/{pid}", None), ("get", "/api/products/{pid}/model", None),
             ("get", "/api/quotes", None), ("post", "/api/quotes", {"lines": []})]


def call(c, method, url, body):
    kw = {"json": body} if body is not None else {}
    return getattr(c, method)(url, **kw)


@pytest.fixture
def pid(owner):
    return upload_product(owner)["id"]


@pytest.mark.parametrize("method,url,body", OWNER_ONLY + SIGNED_IN)
def test_anonymous_is_refused(pid, method, url, body):
    r = call(Client(), method, url.format(pid=pid), body)
    assert r.status_code == 401


@pytest.mark.parametrize("method,url,body", OWNER_ONLY)
def test_buyer_cannot_use_owner_routes(buyer, pid, method, url, body):
    assert call(buyer, method, url.format(pid=pid), body).status_code == 403


@pytest.mark.parametrize("method,url,body", OWNER_ONLY)
def test_sales_cannot_use_owner_routes(sales, pid, method, url, body):
    assert call(sales, method, url.format(pid=pid), body).status_code == 403


def test_buyer_cannot_upload_products(buyer):
    r = buyer.post("/api/products", files={"model": ("m.glb", b"glTF....", "model/gltf-binary")}, data={"catalogue": "{}"})
    assert r.status_code == 403


def test_buyer_sees_only_published_products_and_listed_parts(owner, buyer):
    draft = upload_product(owner, published=False)
    live = upload_product(owner)
    assert [p["id"] for p in buyer.get("/api/products").json()] == [live["id"]]
    assert buyer.get(f"/api/products/{draft['id']}").status_code == 404
    assert buyer.get(f"/api/products/{draft['id']}/model").status_code == 404
    first = live["parts"][0]["id"]
    owner.patch(f"/api/products/{live['id']}/parts", json=[{"id": first, "listed": False}])
    parts = buyer.get(f"/api/products/{live['id']}").json()["parts"]
    assert first not in [p["id"] for p in parts]
    assert all("estimate_usd" not in p and "price" not in p for p in parts)  # owner-only fields


def test_sales_sees_drafts_but_not_owner_fields(owner, sales):
    draft = upload_product(owner, published=False)
    r = sales.get(f"/api/products/{draft['id']}")
    assert r.status_code == 200
    assert "estimate_usd" not in r.json()["parts"][0]
