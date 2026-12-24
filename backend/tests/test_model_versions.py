"""Saving a changed 3D model must never move a price to another part."""

import json

from tests.conftest import glb_with


def part(key, name, dims=(10, 10, 10), material="Steel", qty=1):
    return {"part_no": key, "name": name, "material": material, "dims_mm": list(dims), "estimate_usd": 5, "qty_per_unit": qty}


def send(c, parts, pid=None, **extra):
    body = {"files": {"model": ("m.glb", glb_with([p["part_no"] for p in parts], {p["part_no"]: p["name"] for p in parts}))},
            "data": {"catalogue": json.dumps({"name": "Machine", "parts": parts, **extra})}}
    r = c.put(f"/api/products/{pid}/model", **body) if pid else c.post("/api/products", **body)
    assert r.status_code == 200, r.text
    return r.json()


def by_name(p):
    return {x["name"]: x for x in p["parts"]}


def store(owner):
    p = send(owner, [part("PL-1001", "Shaft", (150, 30, 30)), part("PL-1002", "Secret bracket", (60, 40, 5)), part("PL-1003", "Cap", (20, 20, 4))])
    x = by_name(p)
    owner.patch(f"/api/products/{p['id']}/parts", json=[
        {"id": x["Shaft"]["id"], "price": 500, "stock_qty": 7, "lead_days": 3},
        {"id": x["Secret bracket"]["id"], "listed": False}, {"id": x["Cap"]["id"], "price": 9}])
    owner.patch(f"/api/products/{p['id']}", json={"published": True})
    return p["id"], x


NEW = [part("PL-1001", "New big housing", (300, 200, 100)), part("PL-1002", "Shaft", (150, 30, 30)),
       part("PL-1003", "Secret bracket", (60, 40, 5)), part("PL-1004", "Cap", (20, 20, 4))]


def test_a_bigger_new_part_does_not_take_over_prices(owner, buyer):
    pid, old = store(owner)
    x = by_name(send(owner, NEW, pid))
    assert (x["Shaft"]["price"], x["Shaft"]["stock_qty"], x["Shaft"]["lead_days"], x["Shaft"]["part_no"]) == (500, 7, 3, "PL-1001")
    assert x["Shaft"]["id"] == old["Shaft"]["id"] and x["Cap"]["price"] == 9
    assert x["Secret bracket"]["listed"] is False and x["Secret bracket"]["hidden"] is True
    assert x["New big housing"]["price"] is None and x["New big housing"]["part_no"] == "PL-1004"
    assert {p["name"] for p in buyer.get(f"/api/products/{pid}").json()["parts"]} == {"New big housing", "Shaft", "Cap"}


def test_an_old_basket_still_works_after_a_new_version(owner, buyer):
    pid, old = store(owner)
    send(owner, NEW, pid)
    r = buyer.post("/api/quotes", json={"lines": [{"part_id": old["Shaft"]["id"], "qty": 1}], "company": "c", "contact_name": "n", "email": "a@b.co"})
    assert r.status_code == 200 and r.json()["lines"][0]["name"] == "Shaft"


def test_the_owners_names_and_numbers_stay(owner):
    pid, old = store(owner)
    owner.patch(f"/api/products/{pid}/parts", json=[{"id": old["Shaft"]["id"], "name": "Main shaft", "part_no": "TY-77/A"}])
    x = by_name(send(owner, NEW, pid))
    assert x["Main shaft"]["part_no"] == "TY-77/A" and x["Main shaft"]["price"] == 500


def test_a_resized_or_renamed_part_is_recognised(owner):
    pid, _ = store(owner)
    x = by_name(send(owner, [part("PL-1001", "Shaft", (180, 30, 30)), part("PL-1002", "Bracket v2", (60, 40, 5)), part("PL-1003", "Cap", (20, 20, 4))], pid))
    assert x["Shaft"]["price"] == 500 and x["Bracket v2"]["listed"] is False


def test_lookalikes_are_not_guessed(owner):
    p = send(owner, [part("PL-1001", "Bolt", (30, 8, 8)), part("PL-1002", "Bolt", (20, 8, 8))])
    a = {tuple(x["dims_mm"]): x["id"] for x in p["parts"]}
    owner.patch(f"/api/products/{p['id']}/parts", json=[{"id": a[(30, 8, 8)], "price": 3}, {"id": a[(20, 8, 8)], "price": 2}])
    again = send(owner, [part("PL-1001", "Bolt", (45, 8, 8)), part("PL-1002", "Bolt", (30, 8, 8)), part("PL-1003", "Bolt", (12, 8, 8))], p["id"])
    prices = {x["dims_mm"][0]: x["price"] for x in again["parts"]}
    assert prices == {45: None, 30: 3, 12: None}


def test_compare_changes_nothing_and_the_owner_can_decide(owner):
    pid, old = store(owner)
    parts = [part("PL-1001", "Axle", (155, 32, 32), "Titanium"), part("PL-1002", "Secret bracket", (60, 40, 5)), part("PL-1003", "Cap", (20, 20, 4))]
    r = owner.post(f"/api/products/{pid}/compare", json={"name": "Machine", "parts": parts}).json()
    assert [x["name"] for x in r["added"]] == ["Axle"] and [x["name"] for x in r["removed"]] == ["Shaft"]
    assert len(by_name(owner.get(f"/api/products/{pid}").json())) == 3
    x = by_name(send(owner, parts, pid, matches={"PL-1001": old["Shaft"]["id"]}))
    assert x["Axle"]["price"] == 500 and x["Axle"]["part_no"] == "PL-1001"


def test_a_number_is_never_given_out_twice(owner):
    pid, old = store(owner)
    r = owner.patch(f"/api/products/{pid}/parts", json=[{"id": old["Cap"]["id"], "part_no": "PL-1001"}])
    assert r.status_code == 409


def test_file_and_list_have_to_belong_together(owner):
    r = owner.post("/api/products", files={"model": ("m.glb", glb_with(["PL-1001"]))},
                   data={"catalogue": json.dumps({"name": "M", "parts": [part("PL-9", "Other")]})})
    assert r.status_code == 422


def test_hidden_parts_are_cut_out_of_the_download(owner, buyer, sales):
    pid, old = store(owner)
    mine, theirs = owner.get(f"/api/products/{pid}/model").content, buyer.get(f"/api/products/{pid}/model").content
    assert b"Secret bracket" in mine and sales.get(f"/api/products/{pid}/model").content == mine
    import struct
    shape = struct.pack("<3f", 2.0, 2.0, 2.0)  # the bracket's corner points
    assert shape in mine and shape not in theirs and b"Secret" not in theirs and b'"PL-1002"' not in theirs
    assert b"Shaft" in theirs and len(theirs) < len(mine)
    # "See it only": the shape is there, its name is not, and it can't be ordered
    before = buyer.get(f"/api/products/{pid}").json()["model_version"]
    owner.patch(f"/api/products/{pid}/parts", json=[{"id": old["Secret bracket"]["id"], "listed": False, "hidden": False}])
    now = buyer.get(f"/api/products/{pid}").json()
    seen = buyer.get(f"/api/products/{pid}/model").content
    assert shape in seen and b"Secret" not in seen and now["model_version"] != before
    assert "Secret bracket" not in [x["name"] for x in now["parts"]]


def test_the_real_sample_survives_the_cut(owner, buyer):
    from tests.conftest import upload_product

    p = upload_product(owner)
    owner.patch(f"/api/products/{p['id']}/parts", json=[{"id": p["parts"][0]["id"], "listed": False}])
    from partline_api.glb import _chunks, part_keys

    raw = buyer.get(f"/api/products/{p['id']}/model").content
    assert part_keys(raw) == {x["model_key"] for x in p["parts"][1:]}
    doc, blob = _chunks(raw)
    for v in doc["bufferViews"]:
        assert v["byteOffset"] + v["byteLength"] <= len(blob)


def test_deleting_a_product_removes_the_buyers_copy(owner, buyer):
    from partline_api.routes.products import models_dir

    before = set(models_dir().iterdir())
    pid, _ = store(owner)
    buyer.get(f"/api/products/{pid}/model")
    owner.delete(f"/api/products/{pid}")
    assert set(models_dir().iterdir()) == before


def test_searching_every_machine(owner, buyer):
    pid, _ = store(owner)
    assert [x["name"] for x in buyer.get("/api/parts?q=steel shaft").json()] == ["Shaft"]
    assert buyer.get("/api/parts?q=PL-1001").json()[0]["product_id"] == pid
    assert buyer.get("/api/parts?q=secret").json() == [] and buyer.get("/api/parts?q=%25").json() == []


def test_numbered_names_from_a_program_prove_nothing(owner):
    """Splitting calls the pieces Part 1, Part 2... The numbers move when the model changes."""
    p = send(owner, [part("PL-1001", "Part 1", (100, 50, 50)), part("PL-1002", "Part 2", (40, 10, 10))])
    x = by_name(p)
    owner.patch(f"/api/products/{p['id']}/parts", json=[{"id": x["Part 1"]["id"], "price": 100}, {"id": x["Part 2"]["id"], "price": 4}])
    again = send(owner, [part("PL-1001", "Part 1", (300, 200, 10)), part("PL-1002", "Part 2", (100, 50, 50)), part("PL-1003", "Part 3", (40, 10, 10))], p["id"])
    assert {y["dims_mm"][0]: y["price"] for y in again["parts"]} == {300: None, 100: 100, 40: 4}
    changed = send(owner, [part("PL-1001", "Part 1", (77, 7, 7), "Brass")], p["id"])
    assert changed["parts"][0]["price"] is None
