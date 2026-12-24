import json
import os
import tempfile
from pathlib import Path

import pytest

_tmp = tempfile.mkdtemp(prefix="partline-test-")
os.environ["PARTLINE_DATABASE_URL"] = os.environ.get("PARTLINE_TEST_DATABASE_URL", f"sqlite:///{_tmp}/test.db")
os.environ["PARTLINE_DATA_DIR"] = f"{_tmp}/data"

from fastapi.testclient import TestClient  # noqa: E402

from partline_api.db import Base, SessionLocal, engine  # noqa: E402
from partline_api.main import app  # noqa: E402
from partline_api.routes.common import ALL_THROTTLES  # noqa: E402

DEMO = Path(__file__).resolve().parents[1] / "partline_api" / "demo"
PASSWORD = "Correct-horse-9"


@pytest.fixture(autouse=True)
def fresh_db():
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    for t in ALL_THROTTLES:
        t.fails.clear()
    yield


class Client:
    """A test browser: keeps the session cookie and sends the CSRF token."""

    def __init__(self):
        self.c = TestClient(app)
        self.csrf = None

    def _h(self):
        return {"x-csrf-token": self.csrf} if self.csrf else {}

    def _remember(self, r):
        if r.status_code == 200 and isinstance(r.json(), dict) and "csrf" in r.json():
            self.csrf = r.json()["csrf"]
        return r

    def get(self, url, **kw):
        return self.c.get(url, **kw)

    def post(self, url, **kw):
        return self._remember(self.c.post(url, headers=self._h(), **kw))

    def patch(self, url, **kw):
        return self.c.patch(url, headers=self._h(), **kw)

    def put(self, url, **kw):
        return self.c.put(url, headers=self._h(), **kw)

    def delete(self, url, **kw):
        return self.c.delete(url, headers=self._h(), **kw)


def signed_in(email, password=PASSWORD) -> Client:
    c = Client()
    r = c.post("/api/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return c


@pytest.fixture
def owner():
    c = Client()
    r = c.post("/api/setup", json={"name": "Olivia Owner", "email": "owner@example.com", "password": PASSWORD, "store_name": "Test Parts"})
    assert r.status_code == 200, r.text
    return c


def make_user(owner_client, email, role):
    r = owner_client.post("/api/invites", json={"email": email, "role": role, "name": role.title()})
    assert r.status_code == 200, r.text
    token = r.json()["path"].rsplit("/", 1)[1]
    c = Client()
    r = c.post(f"/api/invites/{token}/accept", json={"name": role.title(), "password": PASSWORD})
    assert r.status_code == 200, r.text
    return c


@pytest.fixture
def sales(owner):
    return make_user(owner, "sales@example.com", "sales")


@pytest.fixture
def buyer(owner):
    return make_user(owner, "buyer@example.com", "buyer")


def glb_with(parts, names=None) -> bytes:
    """A tiny GLB: one triangle per part. `parts` is a list of part keys."""
    import struct

    from partline_api.glb import _build

    blob, views, acc, meshes, nodes = b"", [], [], [], []
    for i, key in enumerate(parts):
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": 36})
        blob += struct.pack("<9f", *([float(i + 1)] * 9))
        acc.append({"bufferView": i, "componentType": 5126, "count": 3, "type": "VEC3", "min": [i + 1] * 3, "max": [i + 1] * 3})
        meshes.append({"primitives": [{"attributes": {"POSITION": i}}]})
        nodes.append({"mesh": i, "name": (names or {}).get(key, key), "extras": {"part": key}})
    return _build({"asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": list(range(len(nodes)))}], "nodes": nodes,
                   "meshes": meshes, "accessors": acc, "bufferViews": views, "buffers": [{"byteLength": len(blob)}]}, blob)


def demo_catalogue():
    return json.loads((DEMO / "gx40.json").read_text())


def upload_product(c, published=True, catalogue=None):
    cat = catalogue or demo_catalogue()
    with open(DEMO / "gx40.glb", "rb") as f:
        r = c.post("/api/products", files={"model": ("m.glb", f, "model/gltf-binary")}, data={"catalogue": json.dumps(cat)})
    assert r.status_code == 200, r.text
    p = r.json()
    if published:
        r = c.patch(f"/api/products/{p['id']}", json={"published": True})
        assert r.status_code == 200, r.text
        p = r.json()
    return p


@pytest.fixture
def db():
    with SessionLocal() as s:
        yield s
