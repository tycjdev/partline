"""Quotes: a buyer asks, the store answers with prices and dates, the buyer accepts or declines."""

import secrets
from datetime import UTC, date, datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from partline_api.auth import anyone, staff
from partline_api.config import get_settings
from partline_api.db import get_db
from partline_api.mail import send
from partline_api.models import QUOTE_STATUSES, Part, Product, Quote, QuoteLine, StoreSettings, User
from partline_api.pricing import unit_price
from partline_api.routes.common import clean_email, clean_text, store_settings

router = APIRouter(prefix="/api", tags=["quotes"])


ANSWERED = ("quoted", "won", "lost")


def quote_out(q: Quote, user: User, full: bool = True) -> dict:
    """Buyers don't see the store's prices before the store sends its answer."""
    answer = q.answered_at is not None and q.status in ANSWERED
    see = answer or user.role != "buyer"
    lines, total, missing = [], 0.0, 0
    for ln in q.lines:
        price = ln.quoted_price if see and ln.quoted_price is not None else ln.unit_price
        line_total = None if price is None else round(price * ln.qty, 2)
        total += line_total or 0
        missing += price is None
        lines.append({
            "id": ln.id, "part_id": ln.part_id, "product_id": ln.part.product_id if ln.part else None, "product_name": ln.product_name, "part_no": ln.part_no, "name": ln.name,
            "material": ln.material, "qty": ln.qty, "store_price": ln.unit_price, "unit_price": price, "line_total": line_total,
        })
    delivery = q.delivery_cost if see else 0.0
    out = {
        "id": q.id, "number": q.number, "status": q.status, "company": q.company, "contact_name": q.contact_name,
        "email": q.email, "phone": q.phone, "currency": q.currency, "subtotal": round(total, 2), "delivery_cost": delivery,
        "total": round(total + delivery, 2), "unpriced": missing, "answered": answer,
        "ship_by": q.ship_by if see else None, "valid_until": q.valid_until if see else None,
        "expired": bool(answer and q.status == "quoted" and q.valid_until and q.valid_until < date.today().isoformat()),
        "created_at": q.created_at.isoformat(), "updated_at": q.updated_at.isoformat() if q.updated_at else None,
        "answered_at": q.answered_at.isoformat() if answer else None,
        "line_count": len(q.lines), "buyer_id": q.buyer_id,
    }
    if full:
        out.update(notes=q.notes, owner_note=q.owner_note, lines=lines)
    return out


def _money(q: Quote, v: float) -> str:
    return f"{'PHP ' if q.currency == 'PHP' else '$'}{v:,.2f}"


def _link(q: Quote) -> str:
    return f"{get_settings().public_url.rstrip('/')}/#/quotes/{q.id}"


class LineIn(BaseModel):
    part_id: int
    qty: int


class QuoteIn(BaseModel):
    lines: list[LineIn]
    company: str
    contact_name: str
    email: str
    phone: str = ""
    notes: str = ""


@router.post("/quotes")
def create_quote(body: QuoteIn, db: Session = Depends(get_db), user: User = Depends(anyone)):
    if not body.lines:
        raise HTTPException(422, "Add at least one part to the quote.")
    if len(body.lines) > 500:
        raise HTTPException(422, "A quote can have at most 500 lines.")
    s = store_settings(db)
    q = Quote(
        buyer_id=user.id if user.role == "buyer" else None, created_by=user.id, currency=s.currency,
        company=clean_text(body.company, 160, "Company", True), contact_name=clean_text(body.contact_name, 120, "Name", True),
        email=clean_email(body.email), phone=clean_text(body.phone, 60, "Phone"), notes=clean_text(body.notes, 4000, "Notes"),
    )
    total = 0.0
    seen = set()
    for ln in body.lines:
        if ln.part_id in seen:
            raise HTTPException(422, "A part appears twice in the quote.")
        seen.add(ln.part_id)
        if not 1 <= ln.qty <= 1_000_000:
            raise HTTPException(422, "Quantities must be between 1 and 1,000,000.")
        part = db.get(Part, ln.part_id)
        if part is None:
            raise HTTPException(404, "One of the parts is no longer in the store.")
        product = db.get(Product, part.product_id)
        if user.role == "buyer" and (not product.published or not part.listed):
            raise HTTPException(404, "One of the parts is no longer in the store.")
        up = unit_price(part, ln.qty, s)
        lt = None if up is None else round(up * ln.qty, 2)
        total += lt or 0
        q.lines.append(QuoteLine(part_id=part.id, product_name=product.name, part_no=part.part_no, name=part.name,
                                 material=part.material, qty=ln.qty, unit_price=up, line_total=lt))
    q.subtotal = round(total, 2)
    today = datetime.now(UTC).strftime("%y%m%d")
    for _ in range(20):
        number = f"Q-{today}-{secrets.randbelow(9000) + 1000}"
        if not db.scalar(select(Quote.id).where(Quote.number == number)):
            break
    q.number = number
    db.add(q)
    db.commit()
    if s.notify_email:
        out = quote_out(q, user)
        open_prices = f" ({out['unpriced']} still need a price)" if out["unpriced"] else ""
        send(s, s.notify_email, f"New quote request {q.number} from {q.company}",
             f"{q.contact_name} ({q.email}) at {q.company} asked for a quote: {len(q.lines)} lines, "
             f"{_money(q, out['subtotal'])} before tax and delivery{open_prices}.\n\nAnswer it: {_link(q)}\n")
    return quote_out(q, user)


@router.get("/quotes")
def list_quotes(status: str | None = None, db: Session = Depends(get_db), user: User = Depends(anyone)):
    q = select(Quote).order_by(Quote.created_at.desc())
    if user.role == "buyer":
        q = q.where(Quote.buyer_id == user.id)
    if status:
        q = q.where(Quote.status == status)
    return [quote_out(x, user, full=False) for x in db.scalars(q.limit(1000))]


def _get(db: Session, quote_id: int, user: User) -> Quote:
    q = db.get(Quote, quote_id)
    if q is None or (user.role == "buyer" and q.buyer_id != user.id):
        raise HTTPException(404, "No such quote.")
    return q


@router.get("/quotes/{quote_id}")
def read_quote(quote_id: int, db: Session = Depends(get_db), user: User = Depends(anyone)):
    return quote_out(_get(db, quote_id, user), user)


class AnswerLine(BaseModel):
    id: int
    price: float | None = None
    qty: int | None = None


class QuotePatch(BaseModel):
    status: str | None = None
    owner_note: str | None = None
    lines: list[AnswerLine] | None = None
    delivery_cost: float | None = None
    ship_by: str | None = None  # YYYY-MM-DD, or "" for none
    valid_until: str | None = None


def _day(v: str, field: str) -> str | None:
    if not v.strip():
        return None
    try:
        return date.fromisoformat(v.strip()).isoformat()
    except ValueError:
        raise HTTPException(422, f"{field} is not a date.") from None


@router.patch("/quotes/{quote_id}")
def update_quote(quote_id: int, body: QuotePatch, db: Session = Depends(get_db), user: User = Depends(anyone)):
    q = _get(db, quote_id, user)
    s = store_settings(db)
    if user.role == "buyer":
        _buyer_reply(db, s, q, body, user)
    else:
        staff(user)  # owner or sales
        _store_answer(db, s, q, body)
    return quote_out(q, user)


def _buyer_reply(db: Session, s: StoreSettings, q: Quote, body: QuotePatch, user: User) -> None:
    if body.model_dump(exclude={"status"}, exclude_none=True):
        raise HTTPException(403, "Only the store can change a quote.")
    if body.status == "cancelled":
        if q.status != "new":
            raise HTTPException(403, "You can only cancel a request that hasn't been reviewed yet.")
    elif body.status in ("won", "lost"):
        if q.status != "quoted":
            raise HTTPException(403, "The store hasn't answered this request yet, or it is already closed.")
        if body.status == "won" and quote_out(q, user)["expired"]:
            raise HTTPException(409, "This quote has passed its last day. Ask the store for a new one.")
    else:
        raise HTTPException(403, "You can't do that with this quote.")
    q.status = body.status
    db.commit()
    if s.notify_email and body.status != "cancelled":
        word = "accepted" if body.status == "won" else "declined"
        send(s, s.notify_email, f"{q.company} {word} quote {q.number}",
             f"{q.contact_name} at {q.company} {word} quote {q.number}, {_money(q, quote_out(q, user)['total'])}.\n\n{_link(q)}\n")


def _store_answer(db: Session, s: StoreSettings, q: Quote, body: QuotePatch) -> None:
    changes_offer = any(getattr(body, f) is not None for f in ("lines", "delivery_cost", "ship_by", "valid_until"))
    if changes_offer and q.status in ("won", "lost", "cancelled"):
        raise HTTPException(409, "This quote is closed, so its prices can't change any more.")
    if changes_offer and q.status == "quoted" and body.status != "quoted":
        raise HTTPException(409, "The buyer already has this quote. Send it again to change it.")
    by_id = {ln.id: ln for ln in q.lines}
    for a in body.lines or []:
        ln = by_id.get(a.id)
        if ln is None:
            raise HTTPException(404, "That line is not in this quote.")
        if a.qty is not None:
            if not 1 <= a.qty <= 1_000_000:
                raise HTTPException(422, "Quantities must be between 1 and 1,000,000.")
            ln.qty = a.qty
        if a.price is not None and not 0 <= a.price <= 1e9:
            raise HTTPException(422, "Enter a price of zero or more.")
        ln.quoted_price = None if a.price is None else round(a.price, 2)
        ln.line_total = None if a.price is None else round(ln.quoted_price * ln.qty, 2)
    if body.delivery_cost is not None:
        if not 0 <= body.delivery_cost <= 1e9:
            raise HTTPException(422, "Enter a delivery cost of zero or more.")
        q.delivery_cost = round(body.delivery_cost, 2)
    if body.ship_by is not None:
        q.ship_by = _day(body.ship_by, "The shipping date")
    if body.valid_until is not None:
        q.valid_until = _day(body.valid_until, "The last day to accept")
    if body.owner_note is not None:
        q.owner_note = clean_text(body.owner_note, 4000, "Note")
    if body.status is not None:
        if body.status not in QUOTE_STATUSES:
            raise HTTPException(422, "Unknown status.")
        if body.status in ("quoted", "won"):
            for ln in q.lines:
                if ln.quoted_price is None:
                    ln.quoted_price = ln.unit_price  # not changed: the store price stands
                if ln.quoted_price is None:
                    raise HTTPException(422, f"{ln.part_no} {ln.name} still needs a price.")
            if body.status == "quoted" and q.valid_until and q.valid_until < date.today().isoformat():
                raise HTTPException(422, "The last day to accept is already over.")
            q.answered_at = datetime.now(UTC) if body.status == "quoted" or q.answered_at is None else q.answered_at
        q.status = body.status
    for ln in q.lines:
        price = ln.quoted_price if ln.quoted_price is not None else ln.unit_price
        ln.line_total = None if price is None else round(price * ln.qty, 2)
    q.subtotal = round(sum(ln.line_total or 0 for ln in q.lines), 2)
    db.commit()
    if body.status == "quoted":
        total = _money(q, round(q.subtotal + q.delivery_cost, 2))
        until = f" You can accept it until {q.valid_until}." if q.valid_until else ""
        send(s, q.email, f"Your quote {q.number} from {s.store_name}",
             f"Hello {q.contact_name},\n\n{s.store_name} answered your request: {total} before tax.{until}\n\n"
             f"See the prices and accept it here: {_link(q)}\n")
