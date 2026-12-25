"""What each algorithm set solves, as a function of the cube state its algorithm starts from.

``classify(set, rel)`` gives the case of a state (a key that is the same for every state the
set treats as one case, i.e. up to turning the U layer before and after), or None when the
state isn't a case of that set.  ``generate.py`` uses it to sort found algorithms into cases and
``check.py`` uses it to check that every algorithm does what its case says.

Last-slot sets (WV, SV, VLS) start with the last F2L pair out of its slot: their state is
"solved F2L with the pair taken out by the inverse of the insert".  For those, ``classify``
takes the state *after* the insert (``after_insert``).
"""

from __future__ import annotations

from ..cube.model import CORNER_FACELETS, EDGE_FACELETS, SOLVED_RELATIVE, Cube
from ..cube.notation import invert, parse
from .library import (
    AUFS,
    CROSS_STICKERS,
    LL_STICKERS,
    SLOT_ORDER,
    f2l_solved,
    oll_key,
    pair_key,
    slot_solved,
    slot_stickers,
)

# set code -> (title, what it does, number of cases)
INFO = {
    "F2L": ("F2L", "把一组角块和棱块插入右前槽位；左前槽位会自动使用镜像公式。", 41),
    "AF2L": ("进阶 F2L", "不用整体转动，直接把一组块插入右后槽位；左后槽位使用镜像公式。", 41),
    "OLL": ("OLL", "把整个顶面变成同一种颜色。", 57),
    "PLL": ("PLL", "把最后一层的块归位。", 21),
    "COLL": ("COLL", "在顶面棱块朝向已对的前提下：一步完成顶层角块的朝向与位置，同时保持棱块朝向不变。完成后只剩棱块 PLL。", 42),
    "WV": ("冬季变体 (WV)", "最后一组 F2L 已连好并位于顶层、差一步 R U' R' 即可入槽，且顶面棱块朝向已对：插入的同时完成顶面角块朝向。完成后只剩 PLL。", 27),
    "SV": ("夏季变体 (SV)", "最后一组 F2L 已拆开、差一步 R U R' 即可入槽，且顶面棱块朝向已对：插入的同时完成顶面角块朝向。完成后只剩 PLL。", 27),
    "VLS": ("VLS（Valk 最后一组）", "类似冬季变体，但覆盖所有顶面棱块朝向：插入已连好的最后一组，同时完成整个顶层的朝向。完成后只剩 PLL。", 216),
    "OLLCP": ("OLLCP", "一步完成顶层所有块的朝向和角块归位。完成后只剩棱块 PLL。", 329),
    "ZBLL": ("ZBLL", "在顶面棱块朝向已对的前提下：用一条公式直接解完整个最后一层。", 472),
}
ORDER = ["F2L", "AF2L", "OLL", "PLL", "COLL", "WV", "SV", "VLS", "OLLCP", "ZBLL"]
INSERT = {"WV": "R U' R'", "VLS": "R U' R'", "SV": "R U R'"}
SLOT = {"F2L": "FR", "AF2L": "BR"}

_SIDES = "FLBR"  # a U turn moves F -> L -> B -> R
_LL_CORNERS = [i for c in range(4) for i in CORNER_FACELETS[c]]
_LL_EDGES = [i for e in range(4) for i in EDGE_FACELETS[e]]
_CORNER_SET = set(_LL_CORNERS)


def _relabel(key: str, shift: int) -> str:
    m = {f: _SIDES[(_SIDES.index(f) + shift) % 4] for f in _SIDES}
    return "".join(m.get(ch, ch) for ch in key)


def _turns(rel: str):
    c = Cube(rel)
    for a in AUFS:
        yield c.move(a).relative() if a else rel


def _canon(rel: str, mask) -> str:
    """Smallest key over turning U before (rotating the state) and after (relabelling)."""
    best = None
    for r in _turns(rel):
        k = "".join(mask(i, r[i]) for i in LL_STICKERS)
        for sh in range(4):
            kk = _relabel(k, sh)
            if best is None or kk < best:
                best = kk
    return best


def _full(i, ch):
    return ch


def _corners_only(i, ch):
    return ch if i in _CORNER_SET or ch == "U" else "-"


def _orientation_and_corners(i, ch):
    return ch if i in _CORNER_SET or ch == "U" else "-"


def corner_twists(rel: str) -> tuple[int, ...]:
    """Twist of each top corner (URF, UFL, ULB, UBR): 0 = top colour on top, 1 = clockwise, 2 = anticlockwise."""
    return tuple(next(k for k in range(3) if rel[CORNER_FACELETS[c][k]] == "U") for c in range(4))


def edge_flips(rel: str) -> tuple[int, ...]:
    """Flip of each top edge (UR, UF, UL, UB): 1 = top colour not on top."""
    return tuple(0 if rel[EDGE_FACELETS[e][0]] == "U" else 1 for e in range(4))


def edges_oriented(rel: str) -> bool:
    return not any(edge_flips(rel))


def corners_oriented(rel: str) -> bool:
    return not any(corner_twists(rel))


_SOLVED_CORNERS = _canon(SOLVED_RELATIVE, _corners_only)
_SOLVED_FULL = _canon(SOLVED_RELATIVE, _full)


def classify(name: str, rel: str):
    """The case ``rel`` is in for set ``name`` (see the module docstring), or None."""
    if name in SLOT:
        slot = SLOT[name]
        others = [s for s in SLOT_ORDER if s != slot]
        if not all(rel[i] == SOLVED_RELATIVE[i] for i in CROSS_STICKERS) or not all(slot_solved(rel, s) for s in others):
            return None
        if slot_solved(rel, slot):
            return None
        return min(pair_key(r, slot) for r in _turns(rel))
    if not f2l_solved(rel):
        return None
    eo, co = edges_oriented(rel), corners_oriented(rel)
    if name == "OLL":
        return None if eo and co else min(oll_key(r) for r in _turns(rel))
    if name == "PLL":
        return k if eo and co and (k := _canon(rel, _full)) != _SOLVED_FULL else None
    if name == "ZBLL":
        return _canon(rel, _full) if eo and not co else None
    if name == "COLL":
        if not eo:
            return None
        k = _canon(rel, _corners_only)
        return None if k == _SOLVED_CORNERS else k
    if name == "OLLCP":
        return None if eo and co else _canon(rel, _orientation_and_corners)
    if name in ("WV", "SV"):  # rel = after the insert
        return corner_twists(rel) if eo else None
    if name == "VLS":
        return (corner_twists(rel), edge_flips(rel))
    raise KeyError(name)


def start_state(name: str, alg) -> str:
    """The state an algorithm of set ``name`` is for: the inverse applied to solved, then (for
    last-slot sets) the insert, which is what ``classify`` takes."""
    moves = parse(alg) if isinstance(alg, str) else list(alg)
    rel = Cube(SOLVED_RELATIVE).move(invert(moves)).relative()
    if name in INSERT:
        rel = Cube(rel).move(INSERT[name]).relative()
    return rel


def keep_stickers(name: str) -> list[int]:
    """Stickers every algorithm of the set leaves where they were (for the search)."""
    if name in SLOT:
        out = list(CROSS_STICKERS)
        for s in SLOT_ORDER:
            if s != SLOT[name]:
                out += slot_stickers(s)
        return sorted(set(out))
    from .library import F2L_STICKERS

    return list(F2L_STICKERS)
