"""Which part in a changed 3D model is which part in the store?

A new version of a model can add parts, drop parts or change sizes. Every part that is
recognised keeps its part number, price, stock and everything else the owner set.
"""

import re

SIZE_TOLERANCE = 0.01  # parts within 1% of each other in every direction count as the same size


# Names a program made up. "Part 3" in one version says nothing about "Part 3" in the next.
MADE_UP = re.compile(r"^(part|piece|solid|body|mesh|object|shape|component|node|geometry|group|unnamed part)?[\s_.-]*\d*$")


def _text(v: str | None) -> str:
    return " ".join((v or "").lower().split())


def _same_size(a, b) -> bool:
    a, b = list(a or []), list(b or [])
    if not a or len(a) != len(b):
        return False
    return all(abs(x - y) <= max(0.05, SIZE_TOLERANCE * max(abs(x), abs(y))) for x, y in zip(a, b, strict=True))


def match_parts(old, new, chosen: dict[str, int | None] | None = None) -> dict[str, object]:
    """Returns {key of a new part: the old part it is}. Parts without an entry are new.

    `chosen` holds the owner's own decisions: a part id, or None for "this is a new part".
    The other passes go from certain to likely, and a likely match is only made when
    there is exactly one candidate on each side.
    """
    chosen = chosen or {}
    by_id = {p.id: p for p in old}
    result: dict[str, object] = {}
    for key, part_id in chosen.items():
        if part_id is not None and part_id in by_id:
            result[key] = by_id.pop(part_id)
    left_old = list(by_id.values())
    left_new = [n for n in new if n.part_no not in chosen]

    def name(o):
        return _text(o.model_name or o.name)

    def real_name(o, n):
        return name(o) == _text(n.name) and not MADE_UP.match(name(o))

    same_everything = lambda o, n: name(o) == _text(n.name) and _text(o.material) == _text(n.material) and _same_size(o.dims_mm, n.dims_mm)  # noqa: E731
    rules = [
        (same_everything, False),
        (lambda o, n: name(o) == _text(n.name) and _same_size(o.dims_mm, n.dims_mm), True),
        (lambda o, n: real_name(o, n) and _text(o.material) == _text(n.material), True),
        (real_name, True),
        (lambda o, n: _text(o.material) == _text(n.material) and _same_size(o.dims_mm, n.dims_mm), True),
    ]
    for rule, must_be_only_one in rules:
        found = []
        taken = set()
        for n in left_new:
            options = [o for o in left_old if o.id not in taken and rule(o, n)]
            if not options:
                continue
            if must_be_only_one and (len(options) > 1 or sum(1 for m in left_new if rule(options[0], m)) > 1):
                continue
            found.append((n, options[0]))
            taken.add(options[0].id)
        for n, o in found:
            result[n.part_no] = o
        done = {n.part_no for n, _ in found}
        left_old = [o for o in left_old if o.id not in taken]
        left_new = [n for n in left_new if n.part_no not in done]
    return result
