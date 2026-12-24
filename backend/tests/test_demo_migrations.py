import os
import subprocess
import sys
import tempfile
from pathlib import Path

from tests.conftest import signed_in


def test_demo_seed(db):
    from partline_api.demo import DEMO_ACCOUNTS, seed

    assert seed(db) is True
    assert seed(db) is False  # only into an empty store
    for _role, _n, email, password, _c in DEMO_ACCOUNTS:
        assert signed_in(email, password)
    b = signed_in("buyer@demo.partline", "Partline-buyer-1")
    quotes = b.get("/api/quotes").json()
    assert {q["status"] for q in quotes} == {"new", "quoted", "won"} and {q["currency"] for q in quotes} == {"USD"}
    products = b.get("/api/products").json()
    assert {p["name"] for p in products} == {"GX-40 Gear Reducer", "CP-25 Centrifugal Pump"}
    for p in products:
        assert b.get(f"/api/products/{p['id']}/model").status_code == 200


def test_migrations_build_the_schema():
    d = tempfile.mkdtemp()
    env = {**os.environ, "PARTLINE_DATABASE_URL": f"sqlite:///{d}/m.db"}
    root = Path(__file__).resolve().parents[1]
    subprocess.run([sys.executable, "-m", "alembic", "upgrade", "head"], cwd=root, env=env, check=True, capture_output=True)
    import sqlite3

    tables = {r[0] for r in sqlite3.connect(f"{d}/m.db").execute("select name from sqlite_master where type='table'")}
    assert {"users", "sessions", "invites", "store_settings", "products", "parts", "quotes", "quote_lines"} <= tables


def test_upgrading_an_old_store_keeps_its_data():
    """0001 -> 0002 on a store that already has a product, a part off sale and a quote."""
    import sqlite3

    d = tempfile.mkdtemp()
    env = {**os.environ, "PARTLINE_DATABASE_URL": f"sqlite:///{d}/m.db"}
    root = Path(__file__).resolve().parents[1]

    def alembic(*a):
        subprocess.run([sys.executable, "-m", "alembic", *a], cwd=root, env=env, check=True, capture_output=True)

    alembic("upgrade", "0001")
    c = sqlite3.connect(f"{d}/m.db")
    c.execute("insert into products (id,name,description,model_file,model_bytes,unit_mm,published,part_count,created_at,updated_at)"
              " values (1,'P','','x.glb',1,1000,1,2,'2026-01-01','2026-01-01')")
    for i, listed in ((1, 1), (2, 0)):
        c.execute("insert into parts (id,product_id,sort,part_no,name,material,category,qty_per_unit,mass_kg,mass_known,dims_mm,"
                  "estimate_usd,price_currency,stock_qty,lead_days,listed,thumb_svg) values (?,1,?,?,?,'','other',1,0,0,'[]',5,'USD',3,4,?,'')",
                  (i, i, f"PL-100{i}", f"Part {i}", listed))
    c.commit()
    c.close()
    alembic("upgrade", "head")
    c = sqlite3.connect(f"{d}/m.db")
    assert c.execute("select model_key, model_name, listed, hidden, stock_qty from parts order by id").fetchall() == [
        ("PL-1001", "Part 1", 1, 0, 3), ("PL-1002", "Part 2", 0, 1, 3)]
    c.close()
    alembic("downgrade", "0001")
