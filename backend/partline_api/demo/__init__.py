"""Demo data: the TYCJdev parts store with two machines, three accounts and a few quotes."""

import json
import shutil
import uuid
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from partline_api.models import Part, Product, Quote, QuoteLine, User
from partline_api.pricing import unit_price
from partline_api.routes.common import store_settings
from partline_api.routes.products import models_dir
from partline_api.security import hash_password

HERE = Path(__file__).parent

DEMO_ACCOUNTS = [
    ("owner", "Olivia Reyes", "owner@demo.partline", "Partline-owner-1", "TYCJdev"),
    ("sales", "Marcus Hale", "sales@demo.partline", "Partline-sales-1", "TYCJdev"),
    ("buyer", "Dana Whitfield", "buyer@demo.partline", "Partline-buyer-1", "Northgate Quarry"),
]

# name: (price in dollars or None for "on request", in stock, days when out of stock)
MACHINES = [
    ("gx40", "GX40", "Gear reducer for conveyors, 40 mm frame.", {
        "Housing": (189, 0, 15), "Output Shaft": (95, 4, 10), "Input Shaft": (88, 6, 10), "Cover Plate": (62, 3, 8),
        "Flexible Coupling": (42.5, 18, 5), "Output Bearing Cap": (49, 8, 10), "Input Bearing Cap": (45, 8, 10),
        "Breather Plug": (12.5, 40, 4), "M10x40 Hex Bolt": (0.85, 400, 2), "Oil Sight Glass": (18, 22, 4),
        "M8x25 Hex Bolt": (0.6, 600, 2), "Drain Plug": (9.5, 35, 4), "Name Plate": (None, 0, 10),
        "M6x20 Socket Head Cap Screw": (0.45, 900, 2),
    }),
    ("cp25", "CP25", "Water pump for wash plants, 25 mm outlet.", {
        "Pump Casing": (210, 1, 20), "Bearing Bracket": (118, 2, 15), "Impeller": (84, 5, 12), "Back Plate": (76, 2, 12),
        "Pump Shaft": (92, 3, 10), "Bearing Cover": (39, 6, 10), "Casing Gasket": (7.5, 60, 3), "Mechanical Seal": (48, 14, 6),
        "Ball Bearing": (16.5, 30, 3), "M10x40 Hex Bolt": (0.85, 400, 2), "Drain Plug": (9.5, 35, 4), "M8x30 Hex Bolt": (0.65, 500, 2),
    }),
]


def _machine(db: Session, owner: User, file: str, prefix: str, about: str, prices: dict) -> Product:
    cat = json.loads((HERE / f"{file}.json").read_text())
    name = f"{uuid.uuid4().hex}.glb"
    shutil.copyfile(HERE / f"{file}.glb", models_dir() / name)
    p = Product(name=cat["name"], description=about, model_file=name, model_bytes=(HERE / f"{file}.glb").stat().st_size,
                unit_mm=cat["unit_mm"], size_mm=cat["size_mm"], published=True, created_by=owner.id)
    for i, x in enumerate(cat["parts"]):
        price, stock, days = prices[x["name"]]
        plate = x["name"] == "Name Plate"  # stays on the machine, but nobody can order one
        p.parts.append(Part(
            sort=i, part_no=f"{prefix}-{101 + i}", model_key=x["part_no"], model_name=x["name"], name=x["name"],
            material=x["material"], category=x["category"], qty_per_unit=x["qty_per_unit"], mass_kg=x["mass_kg"],
            mass_known=x["mass_known"], dims_mm=x["dims_mm"], estimate_usd=x["estimate_usd"], thumb_svg=x["thumb_svg"],
            price=price, price_currency="USD", stock_qty=stock, lead_days=days, listed=not plate, hidden=False,
        ))
    p.part_count = sum(x["qty_per_unit"] for x in cat["parts"])
    db.add(p)
    db.flush()
    return p


def _quote(db: Session, s, number: str, buyer: User, status: str, days_ago: int, notes: str, wanted: list, **answer) -> None:
    sent = datetime.now(UTC) - timedelta(days=days_ago)
    q = Quote(number=number, buyer_id=buyer.id, created_by=buyer.id, status=status, company=buyer.company, contact_name=buyer.name,
              email=buyer.email, phone=buyer.phone, notes=notes, currency=s.currency, created_at=sent, updated_at=sent, **answer)
    total = 0.0
    for p, name, qty in wanted:
        part = next(x for x in p.parts if x.name == name)
        up = unit_price(part, qty, s)
        q.lines.append(QuoteLine(part_id=part.id, product_name=p.name, part_no=part.part_no, name=part.name, material=part.material,
                                 qty=qty, unit_price=up, line_total=round(up * qty, 2),
                                 quoted_price=up if q.answered_at else None))
        total += round(up * qty, 2)
    q.subtotal = round(total, 2)
    db.add(q)


def seed(db: Session) -> bool:
    """Adds the demo store. Does nothing if any account exists already."""
    if db.scalar(select(func.count(User.id))) > 0:
        return False
    users = {}
    for role, name, email, password, company in DEMO_ACCOUNTS:
        u = User(email=email, name=name, company=company, role=role, password_hash=hash_password(password))
        db.add(u)
        users[role] = u
    users["buyer"].phone = "(555) 010-0142"
    s = store_settings(db)
    s.store_name, s.tagline = "TYCJdev Parts", "Genuine spare parts for our gear reducers and pumps"
    s.contact, s.currency = "parts@tycjdev.example · (555) 010-0100", "USD"
    s.open_catalogue = True
    s.break1_qty, s.break1_off, s.break2_qty, s.break2_off = 10, 8, 50, 15
    db.flush()
    gear, pump = (_machine(db, users["owner"], *m) for m in MACHINES)

    dana = users["buyer"]
    today = datetime.now(UTC)
    _quote(db, s, "Q-DEMO-1001", dana, "won", 21, "Stock for the workshop.", [(gear, "Breather Plug", 4), (gear, "Drain Plug", 4)],
           answered_at=today - timedelta(days=20), delivery_cost=12, valid_until=(date.today() - timedelta(days=5)).isoformat(),
           owner_note="Thank you. Both are on the shelf.")
    _quote(db, s, "Q-DEMO-1002", dana, "quoted", 2, "Seal is leaking on pump 3.", [(pump, "Mechanical Seal", 2), (pump, "Casing Gasket", 2)],
           answered_at=today - timedelta(days=1), delivery_cost=15, ship_by=(date.today() + timedelta(days=3)).isoformat(),
           valid_until=(date.today() + timedelta(days=28)).isoformat(), owner_note="Change the gasket together with the seal.")
    _quote(db, s, "Q-DEMO-1003", dana, "new", 0, "We need the shaft before the planned stop on the 15th. Please deliver to the crusher workshop.",
           [(gear, "Output Shaft", 1), (gear, "Output Bearing Cap", 2), (gear, "M6x20 Socket Head Cap Screw", 12)])
    db.commit()
    return True
