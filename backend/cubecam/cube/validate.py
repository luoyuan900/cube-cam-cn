"""Check that a colour input is a real, solvable 3x3 cube and explain any problem."""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass, field

from .model import CENTERS, COLOR_NAMES, FACES, Cube, cubies

FACE_NAMES = {"U": "顶面 (U)", "R": "右面 (R)", "F": "前面 (F)", "D": "底面 (D)", "L": "左面 (L)", "B": "后面 (B)"}


@dataclass
class ValidationResult:
    valid: bool
    errors: list[str] = field(default_factory=list)
    # facelet indices worth highlighting in the editor
    bad_stickers: list[int] = field(default_factory=list)


_WORD = {"U": "顶", "D": "底", "F": "前", "B": "后", "R": "右", "L": "左"}


def piece_words(code: str) -> str:
    """'URF' -> '顶-前-右', 'FL' -> '前-左'."""
    order = "UDFBRL"
    return "-".join(_WORD[c] for c in sorted(code, key=order.index))


def _humanize(msg: str) -> str:
    import re

    return re.sub(
        r"(角块|棱块) ([URFDLB]{2,3})",
        lambda m: f"{piece_words(m.group(2))} 位置的{m.group(1)}",
        msg,
    )


def _color_name(c: str) -> str:
    return COLOR_NAMES.get(c, repr(c))


def _parity(perm: list[int]) -> int:
    seen = [False] * len(perm)
    parity = 0
    for i in range(len(perm)):
        if seen[i]:
            continue
        j, length = i, 0
        while not seen[j]:
            seen[j] = True
            j = perm[j]
            length += 1
        parity ^= (length - 1) & 1
    return parity


def validate(facelets: str) -> ValidationResult:
    from .model import CORNER_FACELETS, EDGE_FACELETS, CORNER_NAMES, EDGE_NAMES

    errors: list[str] = []
    bad: list[int] = []
    if len(facelets) != 54:
        return ValidationResult(False, [f"需要 54 张贴纸，实际收到 {len(facelets)} 张。"])

    if "?" in facelets or "." in facelets:
        missing = [i for i, c in enumerate(facelets) if c in "?."]
        return ValidationResult(False, [f"还有 {len(missing)} 张贴纸没有颜色。"], missing)

    centers = [facelets[CENTERS[f]] for f in FACES]
    if len(set(centers)) != 6:
        dup = [c for c, n in Counter(centers).items() if n > 1]
        return ValidationResult(
            False,
            [f"六个中心块必须是不同颜色；{', '.join(_color_name(c) for c in dup)} 出现了不止一个中心。"],
            [CENTERS[f] for f in FACES if facelets[CENTERS[f]] in dup],
        )

    counts = Counter(facelets)
    for c, n in sorted(counts.items()):
        if c not in centers:
            errors.append(f"{_color_name(c)}不是任何中心块的颜色。")
            bad += [i for i, x in enumerate(facelets) if x == c]
        elif n != 9:
            errors.append(f"{_color_name(c)}贴纸有 {n} 张，必须正好 9 张。")
    if errors:
        return ValidationResult(False, errors, bad)

    rel = Cube(facelets).relative()

    # Opposite-colour sanity: a piece can never show two opposite faces.
    try:
        cp, co, ep, eo = cubies(rel)
    except ValueError as exc:
        msg = str(exc)
        # highlight the piece named in the message
        for name, fl in list(zip(CORNER_NAMES, CORNER_FACELETS)) + list(zip(EDGE_NAMES, EDGE_FACELETS)):
            if f" {name} " in f" {msg} ":
                bad += list(fl)
                break
        return ValidationResult(False, [f"{_humanize(msg)}。请检查这些贴纸。"], bad)

    for name, ids in (("角块", cp), ("棱块", ep)):
        dup = [p for p, n in Counter(ids).items() if n > 1]
        if dup:
            names = CORNER_NAMES if name == "角块" else EDGE_NAMES
            fls = CORNER_FACELETS if name == "角块" else EDGE_FACELETS
            errors.append(
                f"{'、'.join(piece_words(names[d]) + ' 位置的' + name for d in dup)}出现了不止一次；"
                "有些贴纸颜色不对。"
            )
            for pos, pid in enumerate(ids):
                if pid in dup:
                    bad += list(fls[pos])
    if errors:
        return ValidationResult(False, errors, bad)

    if sum(co) % 3 != 0:
        errors.append("有一个角块被原地扭转了。不拆开魔方无法复原。")
    if sum(eo) % 2 != 0:
        errors.append("有一个棱块翻面了。不拆开魔方无法复原。")
    if _parity(cp) != _parity(ep):
        errors.append("有两个块被互换了（奇偶性错误）。不拆开魔方无法复原。")
    if errors:
        errors.append("通常是因为一两张贴纸的颜色填错了。")
    return ValidationResult(not errors, errors, bad)
