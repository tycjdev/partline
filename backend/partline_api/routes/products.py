"""Products (one 3D model each) and their parts."""

import hashlib
import json
import re
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from partline_api.auth import owner_only, visitor
from partline_api.config import get_settings
from partline_api.db import get_db
from partline_api.glb import NotTagged, buyer_copy, part_keys
from partline_api.matching import match_parts
from partline_api.models import Part, Product, User
from partline_api.pricing import part_price_usd
from partline_api.routes.common import clean_text, store_settings

router = APIRouter(prefix="/api", tags=["products"])

CATEGORIES = {"fasteners", "drive", "bearings", "housings", "fittings", "other"}
# Thumbnails are line drawings made in the browser. Only this exact shape is accepted,
# so nothing else (scripts, links, styles) can be stored and shown to buyers.
THUMB_RE = re.compile(
    r'^<svg xmlns="http://www\.w3\.org/2000/svg" viewBox="[-0-9.e ]+" preserveAspectRatio="xMidYMid meet">'
    r'<path d="[MLe0-9. \-]*" fill="none" stroke="currentColor" stroke-width="1\.3" stroke-linecap="round" '
    r'stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>$'
)


def models_dir() -> Path:
    d = get_settings().data_dir / "models"
    d.mkdir(parents=True, exist_ok=True)
    return d


def can_see(user: User, p: Product) -> bool:
    return user.role in ("owner", "sales") or p.published


def part_out(part: Part, user: User, rate: float) -> dict:
    out = {
        "id": part.id, "part_no": part.part_no, "model_key": part.model_key, "name": part.name, "material": part.material,
        "category": part.category, "qty_per_unit": part.qty_per_unit, "mass_kg": part.mass_kg,
        "mass_known": part.mass_known, "dims_mm": part.dims_mm, "price_usd": part_price_usd(part, rate),
        "stock_qty": part.stock_qty, "lead_days": part.lead_days, "listed": part.listed, "thumb_svg": part.thumb_svg,
    }
    if user.role != "buyer":
        out["hidden"] = part.hidden
    if user.role == "owner":
        out.update(price=part.price, price_currency=part.price_currency, estimate_usd=part.estimate_usd)
    return out


def model_version(p: Product, user: User) -> str:
    """Changes whenever the file this person would download changes."""
    if user.role != "buyer":
        return p.model_file[:12]
    seen = sorted(f"{x.model_key}:{x.listed}" for x in p.parts if not x.hidden)
    return hashlib.sha256(("|".join([p.model_file, *seen])).encode()).hexdigest()[:20]


def product_out(p: Product, user: User, with_parts: bool, rate: float) -> dict:
    for_sale = [x for x in p.parts if x.listed]
    shown = for_sale if user.role == "buyer" else p.parts
    out = {
        "id": p.id, "name": p.name, "description": p.description, "published": p.published,
        "unit_mm": p.unit_mm, "size_mm": p.size_mm, "part_count": p.part_count, "model_bytes": p.model_bytes,
        "updated_at": p.updated_at.isoformat() if p.updated_at else None,
        "listed_count": len(for_sale), "model_version": model_version(p, user),
        "thumb_svg": shown[0].thumb_svg if shown else "",
    }
    if user.role == "owner":
        out["unpriced_count"] = sum(1 for x in for_sale if x.price is None)
    if with_parts:
        out["parts"] = [part_out(x, user, rate) for x in shown]
    return out


def get_product(db: Session, product_id: int, user: User) -> Product:
    p = db.get(Product, product_id)
    if p is None or not can_see(user, p):
        raise HTTPException(404, "No such product.")
    return p


@router.get("/products")
def list_products(db: Session = Depends(get_db), user: User = Depends(visitor)):
    rate = store_settings(db).php_rate
    q = select(Product).order_by(Product.updated_at.desc())
    if user.role == "buyer":
        q = q.where(Product.published.is_(True))
    return [product_out(p, user, False, rate) for p in db.scalars(q)]


@router.get("/products/{product_id}")
def read_product(product_id: int, db: Session = Depends(get_db), user: User = Depends(visitor)):
    return product_out(get_product(db, product_id, user), user, True, store_settings(db).php_rate)


@router.get("/parts")
def find_parts(q: str, db: Session = Depends(get_db), user: User = Depends(visitor)):
    """Search every machine at once, for people who know the part number or name."""
    words = q.lower().split()[:6]
    if not words or len(q) > 100:
        return []
    query = select(Part).join(Product).where(Part.listed.is_(True)).order_by(Product.name, Part.sort).limit(40)
    if user.role == "buyer":
        query = query.where(Product.published.is_(True))
    for w in words:
        like = "%" + w.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        query = query.where(or_(*(c.ilike(like, escape="\\") for c in (Part.part_no, Part.name, Part.material, Product.name))))
    rate = store_settings(db).php_rate
    return [{**part_out(x, user, rate), "product_id": x.product_id, "product_name": x.product.name} for x in db.scalars(query)]


def _buyer_model(p: Product, user: User) -> Path:
    """The buyers' copy of the model, made once for each combination of visible parts."""
    path = models_dir() / f"{p.model_file.removesuffix('.glb')}.buyer-{model_version(p, user)}"
    if not path.exists():
        keep = {x.model_key for x in p.parts if not x.hidden}
        nameless = {x.model_key for x in p.parts if not x.listed}
        try:
            made = buyer_copy((models_dir() / p.model_file).read_bytes(), keep, nameless)
        except (NotTagged, ValueError, KeyError, IndexError, TypeError) as e:
            raise HTTPException(409, "The 3D model of this product has to be saved again by the store before it can be shown.") from e
        for old in models_dir().glob(f"{p.model_file.removesuffix('.glb')}.buyer-*"):
            old.unlink(missing_ok=True)
        tmp = path.with_name(path.name + f".{uuid.uuid4().hex[:8]}.tmp")
        tmp.write_bytes(made)
        tmp.replace(path)
    return path


def _remove_model(name: str) -> None:
    (models_dir() / name).unlink(missing_ok=True)
    for f in models_dir().glob(f"{name.removesuffix('.glb')}.buyer-*"):
        f.unlink(missing_ok=True)


@router.get("/products/{product_id}/model")
def read_model(product_id: int, db: Session = Depends(get_db), user: User = Depends(visitor)):
    p = get_product(db, product_id, user)
    path = models_dir() / p.model_file
    if not path.exists():
        raise HTTPException(404, "The model file is missing on the server.")
    if user.role == "buyer":
        path = _buyer_model(p, user)
    # The website asks for the model with its version in the address, so it can be kept.
    return FileResponse(path, media_type="model/gltf-binary", headers={"Cache-Control": "private, max-age=86400"})


class PartIn(BaseModel):
    part_no: str  # the key this part has inside the GLB (node.extras.part)
    name: str
    material: str = ""
    category: str = "other"
    qty_per_unit: int = 1
    mass_kg: float = 0
    mass_known: bool = False
    dims_mm: list[float] = []
    estimate_usd: float = 0
    thumb_svg: str = ""


class CatalogueIn(BaseModel):
    name: str
    unit_mm: float = 1000
    size_mm: list[float] | None = None
    parts: list[PartIn]
    # New versions only: the owner's own answers to "which part is this?" (part id, or null for a new part)
    matches: dict[str, int | None] = {}


def _check_parts(parts: list[PartIn]) -> None:
    if not parts:
        raise HTTPException(422, "The model has no parts.")
    if len(parts) > 20000:
        raise HTTPException(422, "A product can have at most 20,000 different parts.")
    seen = set()
    for p in parts:
        if p.part_no in seen or not re.fullmatch(r"[A-Za-z0-9._\-]{1,40}", p.part_no):
            raise HTTPException(422, f"Part number {p.part_no!r} is not valid or is repeated.")
        seen.add(p.part_no)
        if p.thumb_svg and (len(p.thumb_svg) > 400_000 or not THUMB_RE.match(p.thumb_svg)):
            raise HTTPException(422, f"The thumbnail of {p.part_no} is not in the expected format.")


def _next_number(product: Product) -> int:
    """New parts get numbers that were never used in this product before."""
    used = [int(m.group(1)) for x in product.parts for t in (x.part_no, x.model_key) if (m := re.fullmatch(r"PL-(\d{1,9})", t))]
    return max(used, default=1000) + 1


def _apply_parts(product: Product, parts: list[PartIn], db: Session, matches: dict[str, int | None] | None = None) -> None:
    """Fill the product from a model. Parts that were already there keep everything the owner set,
    and stay the same row, so baskets and old quotes still point at them."""
    first_time = not product.parts
    same = match_parts(product.parts, parts, matches)
    number = _next_number(product)
    staying = {o.id for o in same.values()}
    for old in [x for x in product.parts if x.id not in staying]:
        product.parts.remove(old)
    db.flush()
    taken = {x.part_no.lower() for x in product.parts}
    for i, p in enumerate(parts):
        model_name = clean_text(p.name, 200, "Part name") or p.part_no
        material = clean_text(p.material, 200, "Material")
        part = same.get(p.part_no)
        if part is None:
            if first_time:
                part_no = p.part_no
            else:
                while f"pl-{number}" in taken:
                    number += 1
                part_no, number = f"PL-{number}", number + 1
            fastener = p.category == "fasteners"
            part = Part(part_no=part_no, name=model_name, category=p.category if p.category in CATEGORIES else "other", price=None, price_currency="USD", stock_qty=0, material=material,
                        lead_days=2 if fastener else 15 if p.category == "housings" else 10, listed=True, hidden=False)
            product.parts.append(part)
        else:
            if part.name == part.model_name:  # otherwise the owner renamed it, and that name stays
                part.name = model_name
            part.material = material or part.material
        part.sort, part.model_key, part.model_name = i, p.part_no, model_name
        part.qty_per_unit = max(1, min(100000, p.qty_per_unit))
        part.mass_kg, part.mass_known = max(0.0, p.mass_kg), p.mass_known
        part.dims_mm = [round(float(v), 3) for v in p.dims_mm[:3]]
        part.estimate_usd, part.thumb_svg = max(0.0, p.estimate_usd), p.thumb_svg
    product.part_count = sum(x.qty_per_unit for x in parts)


def _read_catalogue(text: str) -> CatalogueIn:
    try:
        cat = CatalogueIn.model_validate(json.loads(text))
    except Exception as e:
        raise HTTPException(422, "The part list sent with the model could not be read.") from e
    _check_parts(cat.parts)
    return cat


def _check_keys(file: str, parts: list[PartIn]) -> None:
    """Every part in the list has to be findable in the file, or buyers would see the wrong parts."""
    try:
        keys = part_keys((models_dir() / file).read_bytes())
    except (ValueError, KeyError, TypeError, AttributeError):
        keys = set()
    if keys != {p.part_no for p in parts}:
        (models_dir() / file).unlink(missing_ok=True)
        raise HTTPException(422, "The 3D file and its part list don't belong together. Open the model again and save it.")


async def _save_model(file: UploadFile) -> tuple[str, int]:
    limit = get_settings().max_model_mb * 1024 * 1024
    name = f"{uuid.uuid4().hex}.glb"
    path = models_dir() / name
    size = 0
    first = b""
    with path.open("wb") as f:
        while chunk := await file.read(1024 * 1024):
            if not first:
                first = chunk[:4]
            size += len(chunk)
            if size > limit:
                f.close()
                path.unlink(missing_ok=True)
                raise HTTPException(413, f"The model is larger than {get_settings().max_model_mb} MB.")
            f.write(chunk)
    if first != b"glTF":
        path.unlink(missing_ok=True)
        raise HTTPException(422, "The upload is not a GLB file.")
    return name, size


@router.post("/products")
async def create_product(
    model: UploadFile = File(...), catalogue: str = Form(...),
    db: Session = Depends(get_db), user: User = Depends(owner_only),
):
    cat = _read_catalogue(catalogue)
    name, size = await _save_model(model)
    _check_keys(name, cat.parts)
    p = Product(name=clean_text(cat.name, 200, "Product name", True), model_file=name, model_bytes=size,
                unit_mm=cat.unit_mm, size_mm=cat.size_mm, created_by=user.id)
    db.add(p)
    _apply_parts(p, cat.parts, db)
    db.commit()
    return product_out(p, user, True, store_settings(db).php_rate)


@router.post("/products/{product_id}/compare")
def compare_model(product_id: int, body: CatalogueIn, db: Session = Depends(get_db), user: User = Depends(owner_only)):
    """What would happen to the parts if this version of the model were saved? Changes nothing."""
    p = get_product(db, product_id, user)
    _check_parts(body.parts)
    same = match_parts(p.parts, body.parts, body.matches)
    staying = {o.id for o in same.values()}
    return {
        "kept": [{"key": n.part_no, "id": o.id, "part_no": o.part_no, "name": o.name, "new_name": n.name,
                  "resized": [round(v, 1) for v in o.dims_mm] != [round(v, 1) for v in n.dims_mm[:3]],
                  "qty_before": o.qty_per_unit, "qty_now": n.qty_per_unit}
                 for n in body.parts if (o := same.get(n.part_no))],
        "added": [{"key": n.part_no, "name": n.name, "material": n.material} for n in body.parts if n.part_no not in same],
        "removed": [{"id": o.id, "part_no": o.part_no, "name": o.name, "price": o.price, "stock_qty": o.stock_qty}
                    for o in p.parts if o.id not in staying],
    }


@router.put("/products/{product_id}/model")
async def replace_model(
    product_id: int, model: UploadFile = File(...), catalogue: str = Form(...),
    db: Session = Depends(get_db), user: User = Depends(owner_only),
):
    p = get_product(db, product_id, user)
    cat = _read_catalogue(catalogue)
    name, size = await _save_model(model)
    _check_keys(name, cat.parts)
    old_file = p.model_file
    p.model_file, p.model_bytes, p.unit_mm, p.size_mm = name, size, cat.unit_mm, cat.size_mm
    _apply_parts(p, cat.parts, db, cat.matches)
    db.commit()
    _remove_model(old_file)
    return product_out(p, user, True, store_settings(db).php_rate)


class ProductPatch(BaseModel):
    name: str | None = None
    description: str | None = None
    published: bool | None = None
    unit_mm: float | None = None


@router.patch("/products/{product_id}")
def update_product(product_id: int, body: ProductPatch, db: Session = Depends(get_db), user: User = Depends(owner_only)):
    p = get_product(db, product_id, user)
    if body.name is not None:
        p.name = clean_text(body.name, 200, "Product name", True)
    if body.description is not None:
        p.description = clean_text(body.description, 4000, "Description")
    if body.published is not None:
        p.published = body.published
    if body.unit_mm is not None and body.unit_mm > 0:
        p.unit_mm = body.unit_mm
    db.commit()
    return product_out(p, user, True, store_settings(db).php_rate)


@router.delete("/products/{product_id}")
def delete_product(product_id: int, db: Session = Depends(get_db), user: User = Depends(owner_only)):
    p = get_product(db, product_id, user)
    f = p.model_file
    db.delete(p)
    db.commit()
    _remove_model(f)
    return {"ok": True}


class PartPatch(BaseModel):
    id: int
    price: float | None = None
    reset_price: bool = False
    price_currency: str | None = None
    stock_qty: int | None = None
    lead_days: int | None = None
    listed: bool | None = None
    hidden: bool | None = None  # taking a part off sale hides it too, unless this says false
    part_no: str | None = None
    category: str | None = None
    name: str | None = None
    material: str | None = None


@router.patch("/products/{product_id}/parts")
def update_parts(product_id: int, body: list[PartPatch], db: Session = Depends(get_db), user: User = Depends(owner_only)):
    """Edit prices, stock, lead times and listing for one or many parts at once."""
    p = get_product(db, product_id, user)
    by_id = {x.id: x for x in p.parts}
    for patch in body:
        part = by_id.get(patch.id)
        if part is None:
            raise HTTPException(404, f"Part {patch.id} is not in this product.")
        if patch.reset_price:
            part.price, part.price_currency = None, "USD"
        elif patch.price is not None:
            if not 0 <= patch.price <= 1e9:
                raise HTTPException(422, "Enter a price of zero or more.")
            cur = patch.price_currency or "USD"
            if cur not in ("USD", "PHP"):
                raise HTTPException(422, "Currency must be USD or PHP.")
            part.price, part.price_currency = round(patch.price, 2), cur
        if patch.stock_qty is not None:
            part.stock_qty = max(0, min(10_000_000, patch.stock_qty))
        if patch.lead_days is not None:
            part.lead_days = max(0, min(3650, patch.lead_days))
        if patch.listed is not None:
            part.listed = patch.listed
            part.hidden = not patch.listed if patch.hidden is None else patch.hidden and not patch.listed
        elif patch.hidden is not None:
            part.hidden = patch.hidden and not part.listed
        if patch.part_no is not None:
            number = patch.part_no.strip()
            if not re.fullmatch(r"[A-Za-z0-9._/\-]{1,40}", number):
                raise HTTPException(422, "A part number can have letters, digits, dots, dashes and slashes, up to 40.")
            if any(x is not part and x.part_no.lower() == number.lower() for x in p.parts):
                raise HTTPException(409, f"Part number {number} is already used in this product.")
            part.part_no = number
        if patch.category is not None:
            if patch.category not in CATEGORIES:
                raise HTTPException(422, "Unknown kind of part.")
            part.category = patch.category
        if patch.name is not None:
            part.name = clean_text(patch.name, 200, "Part name", True)
        if patch.material is not None:
            part.material = clean_text(patch.material, 200, "Material")
    db.commit()
    rate = store_settings(db).php_rate
    return [part_out(x, user, rate) for x in p.parts]
