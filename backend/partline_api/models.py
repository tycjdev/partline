from datetime import UTC, datetime

from sqlalchemy import JSON, Boolean, DateTime, Float, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from partline_api.db import Base

ROLES = ("owner", "sales", "buyer")
QUOTE_STATUSES = ("new", "reviewing", "quoted", "won", "lost", "cancelled")


def now() -> datetime:
    return datetime.now(UTC)


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    email: Mapped[str] = mapped_column(String(254), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(120))
    company: Mapped[str] = mapped_column(String(160), default="")
    phone: Mapped[str] = mapped_column(String(60), default="")
    role: Mapped[str] = mapped_column(String(16))
    password_hash: Mapped[str] = mapped_column(String(255))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class UserSession(Base):
    __tablename__ = "sessions"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    csrf_token: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    user: Mapped[User] = relationship()


class Invite(Base):
    __tablename__ = "invites"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    email: Mapped[str] = mapped_column(String(254))
    name: Mapped[str] = mapped_column(String(120), default="")
    company: Mapped[str] = mapped_column(String(160), default="")
    role: Mapped[str] = mapped_column(String(16))
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class PasswordReset(Base):
    __tablename__ = "password_resets"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    user: Mapped[User] = relationship()


class StoreSettings(Base):
    """One row: the store's name, currency, branding, sign-up and email settings."""

    __tablename__ = "store_settings"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    store_name: Mapped[str] = mapped_column(String(160), default="Partline Parts Store")
    currency: Mapped[str] = mapped_column(String(3), default="USD")
    php_rate: Mapped[float] = mapped_column(Float, default=58.0)
    allow_signup: Mapped[bool] = mapped_column(Boolean, default=True)
    open_catalogue: Mapped[bool] = mapped_column(Boolean, default=False)  # visitors may look without an account
    # Volume discounts: from N pieces, P percent off. 0 percent means no discount.
    break1_qty: Mapped[int] = mapped_column(Integer, default=10)
    break1_off: Mapped[float] = mapped_column(Float, default=0)
    break2_qty: Mapped[int] = mapped_column(Integer, default=50)
    break2_off: Mapped[float] = mapped_column(Float, default=0)
    tagline: Mapped[str] = mapped_column(String(240), default="")
    contact: Mapped[str] = mapped_column(String(240), default="")
    accent: Mapped[str] = mapped_column(String(7), default="#c2410c")
    logo: Mapped[str | None] = mapped_column(Text, nullable=True)  # PNG data URL
    smtp_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    smtp_host: Mapped[str] = mapped_column(String(200), default="")
    smtp_port: Mapped[int] = mapped_column(Integer, default=587)
    smtp_user: Mapped[str] = mapped_column(String(200), default="")
    smtp_password: Mapped[str] = mapped_column(String(600), default="")  # encrypted, see security.seal
    smtp_from: Mapped[str] = mapped_column(String(254), default="")
    notify_email: Mapped[str] = mapped_column(String(254), default="")


class Product(Base):
    __tablename__ = "products"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    model_file: Mapped[str] = mapped_column(String(255))  # file name inside data_dir/models
    model_bytes: Mapped[int] = mapped_column(Integer, default=0)
    unit_mm: Mapped[float] = mapped_column(Float, default=1000.0)
    published: Mapped[bool] = mapped_column(Boolean, default=False)
    size_mm: Mapped[list | None] = mapped_column(JSON, nullable=True)
    part_count: Mapped[int] = mapped_column(Integer, default=0)
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)
    parts: Mapped[list["Part"]] = relationship(back_populates="product", cascade="all, delete-orphan", order_by="Part.sort")


class Part(Base):
    __tablename__ = "parts"
    __table_args__ = (UniqueConstraint("product_id", "part_no"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), index=True)
    sort: Mapped[int] = mapped_column(Integer, default=0)
    part_no: Mapped[str] = mapped_column(String(40))  # what people see; the owner can change it
    model_key: Mapped[str] = mapped_column(String(40), default="")  # which part of the 3D file this is
    model_name: Mapped[str] = mapped_column(String(200), default="")  # its name inside the 3D file
    name: Mapped[str] = mapped_column(String(200))
    material: Mapped[str] = mapped_column(String(200), default="")
    category: Mapped[str] = mapped_column(String(40), default="other")
    qty_per_unit: Mapped[int] = mapped_column(Integer, default=1)
    mass_kg: Mapped[float] = mapped_column(Float, default=0)
    mass_known: Mapped[bool] = mapped_column(Boolean, default=False)
    dims_mm: Mapped[list] = mapped_column(JSON, default=list)
    estimate_usd: Mapped[float] = mapped_column(Float, default=0)
    price: Mapped[float | None] = mapped_column(Float, nullable=True)  # set by the owner, in price_currency
    price_currency: Mapped[str] = mapped_column(String(3), default="USD")
    stock_qty: Mapped[int] = mapped_column(Integer, default=0)
    lead_days: Mapped[int] = mapped_column(Integer, default=10)
    listed: Mapped[bool] = mapped_column(Boolean, default=True)  # buyers can order it
    hidden: Mapped[bool] = mapped_column(Boolean, default=False)  # buyers can't even see it in 3D
    thumb_svg: Mapped[str] = mapped_column(Text, default="")
    product: Mapped[Product] = relationship(back_populates="parts")


class Quote(Base):
    __tablename__ = "quotes"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    number: Mapped[str] = mapped_column(String(32), unique=True, index=True)
    buyer_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    status: Mapped[str] = mapped_column(String(16), default="new", index=True)
    company: Mapped[str] = mapped_column(String(160), default="")
    contact_name: Mapped[str] = mapped_column(String(120), default="")
    email: Mapped[str] = mapped_column(String(254), default="")
    phone: Mapped[str] = mapped_column(String(60), default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    owner_note: Mapped[str] = mapped_column(Text, default="")
    currency: Mapped[str] = mapped_column(String(3), default="USD")
    subtotal: Mapped[float] = mapped_column(Float, default=0)
    # The store's answer
    delivery_cost: Mapped[float] = mapped_column(Float, default=0)
    ship_by: Mapped[str | None] = mapped_column(String(10), nullable=True)  # YYYY-MM-DD
    valid_until: Mapped[str | None] = mapped_column(String(10), nullable=True)
    answered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)
    lines: Mapped[list["QuoteLine"]] = relationship(back_populates="quote", cascade="all, delete-orphan", order_by="QuoteLine.id")
    buyer: Mapped[User | None] = relationship(foreign_keys=[buyer_id])


class QuoteLine(Base):
    __tablename__ = "quote_lines"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    quote_id: Mapped[int] = mapped_column(ForeignKey("quotes.id", ondelete="CASCADE"), index=True)
    part_id: Mapped[int | None] = mapped_column(ForeignKey("parts.id", ondelete="SET NULL"), nullable=True)
    product_name: Mapped[str] = mapped_column(String(200), default="")
    part_no: Mapped[str] = mapped_column(String(40))
    name: Mapped[str] = mapped_column(String(200))
    material: Mapped[str] = mapped_column(String(200), default="")
    qty: Mapped[int] = mapped_column(Integer)
    unit_price: Mapped[float | None] = mapped_column(Float, nullable=True)  # store price when it was sent
    line_total: Mapped[float | None] = mapped_column(Float, nullable=True)
    quoted_price: Mapped[float | None] = mapped_column(Float, nullable=True)  # what the store answered
    quote: Mapped[Quote] = relationship(back_populates="lines")
    part: Mapped[Part | None] = relationship()
