"""Prices. Mirrors frontend/src/catalog.js so the store and the server agree."""


def rates(php_rate: float) -> dict[str, float]:
    return {"USD": 1.0, "PHP": max(0.0001, php_rate or 58.0)}


def part_price_usd(part, php_rate: float) -> float | None:
    """The owner's price in dollars, or None while the owner has not set one."""
    if part.price is None:
        return None
    return part.price / rates(php_rate).get(part.price_currency, 1.0)


def price_breaks(s) -> list[dict]:
    """The owner's volume discounts, smallest quantity first. Empty when there are none."""
    pairs = [(s.break1_qty, s.break1_off), (s.break2_qty, s.break2_off)]
    return [{"min": q, "off": o} for q, o in sorted(pairs) if q > 1 and o > 0]


def factor_for(qty: int, breaks: list[dict]) -> float:
    f = 1.0
    for b in breaks:
        if qty >= b["min"]:
            f = 1 - b["off"] / 100
    return f


def unit_price(part, qty: int, s) -> float | None:
    """Price of one piece in the store's currency when buying `qty`, rounded to cents."""
    usd = part_price_usd(part, s.php_rate)
    if usd is None:
        return None
    return round(usd * factor_for(qty, price_breaks(s)) * rates(s.php_rate).get(s.currency, 1.0), 2)
