"""Makes the copy of a 3D model that buyers may download.

Every part in a saved model carries its key (node.extras.part). Parts the owner hides are
taken out of the file itself, geometry included, so they can't be dug out of the download.
"""

import json
import struct


class NotTagged(Exception):
    """The model was saved without part keys, so parts can't be taken out safely."""


def _chunks(raw: bytes) -> tuple[dict, bytes]:
    if raw[:4] != b"glTF" or len(raw) < 20:
        raise ValueError("not a GLB file")
    at, doc, blob = 12, None, b""
    while at + 8 <= len(raw):
        size, kind = struct.unpack_from("<II", raw, at)
        body = raw[at + 8: at + 8 + size]
        if kind == 0x4E4F534A:
            doc = json.loads(body)
        elif kind == 0x004E4942:
            blob = body
        at += 8 + size
    if doc is None:
        raise ValueError("the GLB has no description")
    return doc, blob


def _build(doc: dict, blob: bytes) -> bytes:
    text = json.dumps(doc, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    blob += b"\0" * (-len(blob) % 4)
    total = 12 + 8 + len(text) + (8 + len(blob) if blob else 0)
    out = struct.pack("<4sII", b"glTF", 2, total) + struct.pack("<II", len(text), 0x4E4F534A) + text
    if blob:
        out += struct.pack("<II", len(blob), 0x004E4942) + blob
    return out


def part_keys(raw: bytes) -> set[str]:
    doc, _ = _chunks(raw)
    return {n["extras"]["part"] for n in doc.get("nodes", []) if isinstance(n.get("extras"), dict) and n["extras"].get("part")}


def _texture_indexes(value, out: set[int]) -> None:
    if isinstance(value, dict):
        for k, v in value.items():
            if k.lower().endswith("texture") and isinstance(v, dict) and isinstance(v.get("index"), int):
                out.add(v["index"])
            _texture_indexes(v, out)
    elif isinstance(value, list):
        for v in value:
            _texture_indexes(v, out)


def buyer_copy(raw: bytes, keep: set[str], nameless: set[str]) -> bytes:
    """Only the parts in `keep` stay in the file. Those in `nameless` stay without their name."""
    doc, blob = _chunks(raw)
    nodes = doc.get("nodes", [])
    with_mesh = [n for n in nodes if "mesh" in n]
    if any(not (isinstance(n.get("extras"), dict) and n["extras"].get("part")) for n in with_mesh):
        raise NotTagged
    for i, n in enumerate(nodes):
        if "mesh" not in n:
            continue
        key = n["extras"]["part"]
        if key not in keep:
            nodes[i] = {"children": n["children"]} if n.get("children") else {}
            continue
        n["extras"] = {"part": key}
        if key in nameless:
            n["name"] = "part"

    # Work out what the remaining parts still use. Unused entries are emptied but keep
    # their place, so no index in the file has to change.
    meshes, accessors, views = doc.get("meshes", []), doc.get("accessors", []), doc.get("bufferViews", [])
    used_mesh = {n["mesh"] for n in nodes if "mesh" in n}
    used_acc: set[int] = set()
    used_mat: set[int] = set()
    for i in used_mesh:
        meshes[i].pop("name", None)
        meshes[i].pop("extras", None)
        for prim in meshes[i]["primitives"]:
            used_acc.update(prim.get("attributes", {}).values())
            if "indices" in prim:
                used_acc.add(prim["indices"])
            for target in prim.get("targets", []):
                used_acc.update(target.values())
            if "material" in prim:
                used_mat.add(prim["material"])
    textures: set[int] = set()
    for i, m in enumerate(doc.get("materials", [])):
        if i in used_mat:
            _texture_indexes(m, textures)
        else:
            doc["materials"][i] = {}
    images: set[int] = set()
    for i, t in enumerate(doc.get("textures", [])):
        if i in textures and isinstance(t.get("source"), int):
            images.add(t["source"])
    used_view: set[int] = set()
    for i, im in enumerate(doc.get("images", [])):
        if i in images:
            if "bufferView" in im:
                used_view.add(im["bufferView"])
        else:
            doc["images"][i] = {"uri": "data:,"}
    for i in range(len(meshes)):
        if i not in used_mesh:
            meshes[i] = {"primitives": []}
    for i, a in enumerate(accessors):
        if i not in used_acc:
            accessors[i] = {"componentType": 5126, "count": 1, "type": "SCALAR"}
            continue
        if "bufferView" in a:
            used_view.add(a["bufferView"])
        for part in ("indices", "values"):
            if "bufferView" in a.get("sparse", {}).get(part, {}):
                used_view.add(a["sparse"][part]["bufferView"])
    for extra in ("animations", "skins", "cameras", "extras"):
        doc.pop(extra, None)
    for n in nodes:
        n.pop("skin", None)

    out = bytearray()
    for i, v in enumerate(views):
        if i not in used_view:
            views[i] = {"buffer": 0, "byteOffset": 0, "byteLength": 1}
            continue
        start = v.get("byteOffset", 0)
        out += b"\0" * (-len(out) % 4)
        v["byteOffset"] = len(out)
        out += blob[start: start + v["byteLength"]]
    out += b"\0" * (-len(out) % 4)
    if doc.get("buffers"):
        doc["buffers"] = [{"byteLength": max(4, len(out))}]
        out = out or bytearray(4)
    return _build(doc, bytes(out))
