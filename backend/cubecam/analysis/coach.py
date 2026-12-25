"""Solve analysis: splits, checked alternatives, tips and a score.

``analyze(scramble, solution_text, total_time)`` returns a JSON-ready report.  Every
alternative shown to the user is verified by applying it to the real cube state at the start
of that phase.
"""

from __future__ import annotations

import json
import math
from functools import lru_cache
from itertools import permutations
from pathlib import Path

from ..algs.library import Library, default_library, oll_key, pll_key
from ..cube.model import COLOR_NAMES, SOLVED_COLORS, Cube
from ..cube.notation import count_moves, count_rotations, fmt, parse, simplify
from ..cube.rotations import down_rotation, to_frame
from ..solvers.cfop.cross import cross_distance, solve_cross
from ..solvers.cfop.f2l import pair_options, rotation_to, search_pair, slot_at
from ..solvers.cfop.f2l_optimal import hand_friendly, slot_done, solve_pair
from ..solvers.cfop.solver import solve_cfop
from .parse import parse_solution
from .phases import Phases, Segment, split, status

RULES_FILE = Path(__file__).with_name("feedback_rules.json")


@lru_cache(maxsize=1)
def rules() -> dict:
    return json.loads(RULES_FILE.read_text(encoding="utf-8"))


def _name(c: str) -> str:
    return COLOR_NAMES.get(c, c)


def _pair_name(pair, cross_color) -> str:
    a, b = sorted(_name(c) for c in pair)
    return f"{a}-{b}"


def _strip_auf(moves: list[str]) -> list[str]:
    m = list(moves)
    while m and m[0][0] in "Uy":
        m.pop(0)
    while m and m[-1][0] in "Uy":
        m.pop()
    return m


def _r(x, nd=2):
    return None if x is None else round(x, nd)


# ---------------------------------------------------------------------------------------
# alternatives
# ---------------------------------------------------------------------------------------


def _cross_alt(state: Cube, color: str):
    rot = down_rotation(state, color)
    sols = solve_cross(state.move(rot) if rot else state, limit=4)
    if not sols:
        return None
    alt = to_frame(sols[0], rot)
    ok = status(state.move(alt) if alt else state, color).cross
    return {"moves": alt, "move_count": count_moves(alt), "verified": ok, "label": "最短十字"}


def _pair_alt(state: Cube, color: str, pair, lib: Library):
    """Shortest checked way to insert this pair: library algorithm, trigger search, or the
    hand-friendly R/U solution from a full search (f2l_optimal).  Also says how few turns the
    pair needs at the very least (``fewest``)."""
    rot = down_rotation(state, color)
    c2 = state.move(rot) if rot else state
    cands = []  # (moves in c2 frame, case_id, case_name, label)
    for cost, step, _ in pair_options(c2, frozenset(pair), lib):
        cands.append((step.moves, step.case_id, step.case_name, None))
    target = slot_at(c2, frozenset(pair))
    for home in ("FR", "FL"):
        r = rotation_to(target, home)
        c3 = c2.move(r) if r else c2
        found = search_pair(c3, home)
        if found is not None:
            cands.append((simplify(([r] if r else []) + found), None, None, "搜索得出"))
    keep = {s for s in ("FR", "FL", "BL", "BR") if s != target and slot_done(c2, s)}
    shortest = solve_pair(c2, target, keep=keep)
    if shortest is not None:
        hand = hand_friendly(c2, target, keep, len(shortest))
        if hand is not None:
            cands.append((hand, None, None, "顺手解法（R/U 转动）" if all(m[0] in "RUxyz" for m in hand) else "顺手解法"))
    if not cands:
        return None
    before = status(state, color).slots
    best = None
    for mv, cid, cname, label in cands:
        # the cube is held with the cross elsewhere (e.g. after an x mid-cross): say the rotation
        # first, as a solver would do it, instead of rewriting R/U turns into B/D/L ones
        alt = ([rot] + list(mv)) if rot else list(mv)
        after = status(state.move(alt), color)
        if not (after.cross and frozenset(pair) in after.slots and before <= after.slots):
            continue
        key = (count_moves(alt), count_rotations(alt), cid is None)
        if best is None or key < best[0]:
            best = (key, alt, cid, cname, label)
    if best is None:
        return None
    _, alt, cid, cname, label = best
    lib_case = next(((c, n) for _, c, n, _ in cands if c), (None, None))
    return {"moves": alt, "move_count": count_moves(alt), "verified": True,
            "label": cid or label or "搜索得出", "case_id": cid or lib_case[0], "case_name": cname or lib_case[1],
            "fewest": None if shortest is None else len(shortest)}


def _pairs_alt(state: Cube, color: str, pairs, lib: Library):
    """Two pairs that were finished on the same move: the shortest checked way to solve them one
    after the other."""
    best = None
    for first, second in permutations(pairs, 2):
        a = _pair_alt(state, color, first, lib)
        b = a and _pair_alt(state.move(a["moves"]), color, second, lib)
        if not b:
            continue
        moves = list(a["moves"]) + list(b["moves"])
        if best is None or count_moves(moves) < best["move_count"]:
            best = {"moves": moves, "move_count": count_moves(moves), "verified": True,
                    "label": "一组接一组完成", "case_id": None, "case_name": None, "fewest": None}
    return best


def _ll_alt(state: Cube, color: str, which: str, lib: Library):
    rot = down_rotation(state, color)
    c2 = state.move(rot) if rot else state
    rel = c2.relative()
    if which == "oll":
        e = lib.oll.get(oll_key(rel))
        if not e:
            return None
        body = simplify(e.moves)
    else:
        e = lib.pll.get(pll_key(rel))
        if not e:
            return None
        body = simplify(parse(e.pre) + e.alg)
    alt = to_frame(body, rot)
    st = status(state.move(alt), color)
    ok = st.oriented if which == "oll" else st.solved_upto_auf
    return {"moves": alt, "move_count": count_moves(alt), "verified": ok,
            "label": e.case.name if which == "pll" else f"{e.case.id} ({e.case.name})",
            "case_id": e.case.id, "case_name": e.case.name, "algs": [fmt(a) for a in e.case.algs]}


def _matches_library(user: list[str], alt: dict | None) -> bool:
    if not alt or "algs" not in alt:
        return False
    core = _strip_auf(simplify(user))
    return any(_strip_auf(simplify(parse(a))) == core for a in alt["algs"])


# ---------------------------------------------------------------------------------------
# report
# ---------------------------------------------------------------------------------------


class AnalysisError(ValueError):
    pass


def analyze(scramble: str, solution: str, total_time: float | None = None, lib: Library | None = None) -> dict:
    R = rules()
    lib = lib or default_library()
    try:
        scr = parse(scramble)
    except ValueError as exc:
        raise AnalysisError(f"打乱公式：{exc}")
    timed_moves = parse_solution(solution)
    if not timed_moves:
        raise AnalysisError("请填写你的复原步骤。")
    moves = [m.move for m in timed_moves]
    times = [m.t for m in timed_moves]
    timed = times[0] is not None

    scrambled = Cube(SOLVED_COLORS).move(scr)
    ph: Phases = split(scrambled, moves)
    color = ph.cross_color
    states = ph.states

    # times: t[i] = time when move i (1-based state index) finished; t(0) = 0 (timer start)
    def t_at(state_index: int) -> float | None:
        if not timed:
            return None
        return 0.0 if state_index == 0 else times[state_index - 1]

    solve_moves = [m for s in ph.segments if s.key != "inspection" for m in moves[s.start:s.end]]
    n_moves = count_moves(solve_moves)
    n_rot = count_rotations(solve_moves)
    solve_time = total_time if total_time else (times[-1] if timed else None)
    tps = n_moves / solve_time if solve_time else None
    spm = (1 / tps) if tps else R["default_seconds_per_move"]

    # pauses between turns: the time between two turns beyond what the first turn itself takes
    # (move times are mid-turn), counted from pause_min_s.  Settings matched to cubiq's pause
    # stats on five real solves.
    pauses = []
    if timed:
        turns = [i for i, m in enumerate(moves) if m[0] not in "xyz"]
        for a, i in zip(turns, turns[1:]):
            took = R["turn_s"] * (R["half_turn_factor"] if moves[a].endswith("2") else 1.0)
            gap = times[i] - times[a] - took  # rotations carry no time of their own
            if gap >= R["pause_min_s"]:
                seg = next(s for s in ph.segments if s.start <= i < s.end)
                pauses.append({"index": i, "before_move": moves[i], "gap": _r(gap), "at": _r(times[a] + took / 2), "phase": seg.title})

    # ------------------------------------------------------------------ phases
    phases = []
    prev_end_t = 0.0
    for seg in ph.segments:
        seg_moves = moves[seg.start:seg.end]
        d = {
            "key": seg.key, "title": seg.title, "start": seg.start, "end": seg.end,
            "moves": seg_moves, "move_count": count_moves(seg_moves), "rotations": count_rotations(seg_moves),
            "skip": seg.skip, "two_look": seg.two_look, "notes": list(seg.notes),
            "pairs": [_pair_name(p, color) for p in seg.slots],
            "pair_colors": [sorted(p) for p in seg.slots],
            "time": None, "recognition": None, "execution": None, "tps": None, "alternative": None,
            "pause_time": None, "pauses": None,
            "case_id": None, "case_name": None, "used_library_alg": False,
        }
        if timed and seg.key != "inspection":
            t_last = t_at(seg.end) if seg.end > seg.start else prev_end_t
            turns = [i for i in range(seg.start, seg.end) if moves[i][0] not in "xyz"]
            t_first = times[turns[0]] if turns else t_last
            d["time"] = _r(t_last - prev_end_t)
            d["recognition"] = _r(max(0.0, t_first - prev_end_t))
            d["execution"] = _r(t_last - t_first)
            d["tps"] = _r(d["move_count"] / (t_last - prev_end_t), 1) if t_last > prev_end_t and d["move_count"] else None
            mine = [x for x in pauses if seg.start <= x["index"] < seg.end]
            d["pause_time"] = _r(sum(x["gap"] for x in mine))
            d["pauses"] = len(mine)
            prev_end_t = t_last
        start_state = states[seg.start]
        if seg.key == "cross":
            d["alternative"] = _cross_alt(start_state, color)
            if seg.slots:
                d["notes"].append(f"{seg.title}：你在做十字的同时顺带做好了 {len(seg.slots)} 组 F2L。")
        elif seg.key == "f2l" and len(seg.slots) == 1:
            d["alternative"] = _pair_alt(start_state, color, seg.slots[0], lib)
            if d["alternative"]:
                d["case_id"] = d["alternative"].get("case_id")
            else:
                d["notes"].append("这一组的某个块一开始在别的槽位里，所以没有单案例对比。")
        elif seg.key == "f2l":
            d["notes"].append("连解：两组 F2L 在同一步同时完成。")
            if len(seg.slots) == 2:
                d["alternative"] = _pairs_alt(start_state, color, seg.slots, lib)
        elif seg.key in ("oll", "pll") and not seg.skip:
            alt = _ll_alt(start_state, color, seg.key, lib)
            d["alternative"] = alt
            if alt:
                d["case_id"], d["case_name"] = alt["case_id"], alt["case_name"]
                d["used_library_alg"] = _matches_library(seg_moves, alt)
        phases.append(d)

    # ------------------------------------------------------------------ reference solve + score
    reference = solve_cfop(scrambled, cross_color=color)
    score = None
    parts = []
    if ph.solved and n_moves:
        eff = 10 * min(1.0, reference.total_moves / n_moves)
        parts.append({"key": "efficiency", "name": "效率", "score": _r(eff, 1),
                      "detail": f"共 {n_moves} 步；电脑用同样的十字规划这套打乱只需 {reference.total_moves} 步。"})
        sc = R["score"]
        if solve_time:
            speed = 10 * max(0.0, min(1.0, math.log(max(tps, 1)) / math.log(sc["tps_for_full_marks"])))
            parts.append({"key": "speed", "name": "手速", "score": _r(speed, 1),
                          "detail": f"每秒 {tps:.1f} 步。"})
        if timed and solve_time:
            pause_total = sum(p["gap"] for p in pauses)
            share = pause_total / solve_time
            flow = 10 * max(0.0, min(1.0, 1 - 2 * share))
            parts.append({"key": "flow", "name": "连贯性", "score": _r(flow, 1),
                          "detail": f"整次复原中有 {share * 100:.0f}% 的时间在停顿（{len(pauses)} 次停顿，共 {pause_total:.1f} 秒）。"})
        # without times on the moves there is no flow (and without a solve time no speed): the rest counts
        w = sc["weights_timed"]
        score = _r(sum(p["score"] * w[p["key"]] for p in parts) / sum(w[p["key"]] for p in parts), 1)

    tips = _tips(ph, phases, pauses, scrambled, color, n_moves, solve_time, spm, moves) if ph.solved else []
    tips.sort(key=lambda t: -t["saves_s"])

    summary = {
        "solved": ph.solved,
        "cross_color": color,
        "cross_color_name": _name(color),
        "moves": n_moves,
        "rotations": n_rot,
        "time": _r(solve_time),
        "tps": _r(tps, 1),
        "score": score,
        "score_parts": parts,
        "reference_moves": reference.total_moves,
        "timed": timed,
    }
    errors = []
    if not ph.solved:
        names = {"cross": "十字", "f2l": "F2L", "oll": "OLL", "pll": "PLL"}
        reached = "、".join(f"{names.get(k, k)}（第 {v} 步）" for k, v in ph.reached.items())
        errors.append(
            "这些步骤无法复原打乱后的魔方。请检查打乱公式，并看看有没有敲错的转动。"
            + (f" 目前已完成：{reached}。" if reached else "")
        )
    return {
        "scramble": fmt(scr),
        "moves": moves,
        "times": times if timed else None,
        "summary": summary,
        "phases": phases,
        "pauses": pauses,
        "tips": tips,
        "top": tips[:3],
        "errors": errors,
        "reference": {"moves": reference.moves, "total_moves": reference.total_moves},
    }


# ---------------------------------------------------------------------------------------
# tips
# ---------------------------------------------------------------------------------------


def _tips(ph: Phases, phases: list[dict], pauses, scrambled: Cube, color, n_moves, solve_time, spm, moves):
    R = rules()
    tips = []

    def add(key, phase_title, title, detail, saves_moves=0.0, saves_s=None, alt=None):
        s = saves_s if saves_s is not None else saves_moves * spm
        tips.append({"key": key, "phase": phase_title, "title": title, "detail": detail,
                     "saves_moves": _r(saves_moves, 1), "saves_s": _r(s), "moves": alt})

    by_key = {}
    for p in phases:
        by_key.setdefault(p["key"], []).append(p)

    # cross
    for p in by_key.get("cross", []):
        alt = p["alternative"]
        if alt and not p["pairs"] and p["move_count"] - alt["move_count"] >= R["cross_extra_moves"]:
            diff = p["move_count"] - alt["move_count"]
            add("cross", p["title"], "规划更短的十字",
                f"你的十字用了 {p['move_count']} 步，可以只用 {alt['move_count']} 步：{fmt(alt['moves'])}。"
                "试着在观察阶段就把整个十字规划好。", diff, alt=fmt(alt["moves"]))
        # another colour much shorter?
        start = ph.states[p["start"]]
        own = cross_distance(start.move(down_rotation(start, color)) if down_rotation(start, color) else start)
        best_col, best_d = color, own
        for col in start.center_colors().values():
            r = down_rotation(start, col)
            d = cross_distance(start.move(r) if r else start)
            if d < best_d:
                best_col, best_d = col, d
        if own - best_d >= R["colour_neutral_gain_moves"]:
            add("colour", p["title"], f"换{_name(best_col)}做十字会更短",
                f"你这套颜色里，白色十字最快需要 {own} 步，而{_name(best_col)}十字只需要 {best_d} 步。"
                "多练其他十字颜色（颜色中立）能让你遇到更多很短的十字。", own - best_d)

    # F2L pairs
    f2l = by_key.get("f2l", [])
    for p in f2l:
        alt = p["alternative"]
        if alt and alt["verified"] and p["move_count"] - alt["move_count"] >= R["pair_extra_moves"]:
            diff = p["move_count"] - alt["move_count"]
            case = f"（{alt['case_id']}）" if alt.get("case_id") else ""
            fewest = alt.get("fewest")
            least = f"（理论最少 {fewest} 步，但手法更难）" if fewest and fewest < alt["move_count"] else ""
            add("pair", p["title"], f"缩短 {p['title']}",
                f"这组 {p['pairs'][0]} 用了 {p['move_count']} 步；这个情况{case}可以 "
                f"{alt['move_count']} 步完成：{fmt(alt['moves'])}{least}。", diff, alt=fmt(alt["moves"]))

    # look-ahead in F2L
    if solve_time:
        f2l_titles = {p["title"] for p in f2l} | {p["title"] for p in by_key.get("cross", [])}
        f2l_titles.discard("十字")  # the first look is inspection, not look-ahead
        f2l_pauses = [x for x in pauses if x["phase"] in f2l_titles]
        total = sum(x["gap"] for x in f2l_pauses)
        if total >= R["lookahead_min_pause_total_s"]:
            longest = max(f2l_pauses, key=lambda x: x["gap"])
            ll = [p for p in phases if p["key"] in ("oll", "pll") and p["tps"]]
            f2l_moves = sum(p["move_count"] for p in f2l)
            f2l_time = sum(p["time"] or 0 for p in f2l)
            extra = ""
            if ll and f2l_time:
                f2l_tps = f2l_moves / f2l_time
                ll_tps = sum(p["move_count"] for p in ll) / sum(p["time"] for p in ll)
                if f2l_tps < R["lookahead_tps_ratio"] * ll_tps:
                    extra = (f" 你的 F2L 平均每秒 {f2l_tps:.1f} 步，而最后一层每秒 {ll_tps:.1f} 步，"
                             "说明拖慢 F2L 的是观察，而不是手速。")
            add("lookahead", "F2L", "在 F2L 中提前观察（预判）",
                f"你在 F2L 阶段一共停顿了 {total:.1f} 秒（最长 {longest['gap']:.1f} 秒，在 {longest['phase']}）。"
                "插入当前这组时稍微放慢手速，同时用余光找下一组。" + extra,
                saves_s=total * 0.7)

    # rotations in F2L
    rots = sum(p["rotations"] for p in f2l)
    if rots > R["f2l_rotations_many"]:
        add("rotations", "F2L", "在 F2L 中减少整体转动",
            f"F2L 阶段你整体转动了魔方 {rots} 次。把块插入左槽和后槽时不转魔方"
            "（使用镜像公式，或直接用 D/B 面转动），能让你的视线一直盯在要找的块上。",
            saves_s=(rots - 1) * R["seconds_per_rotation"])

    # last layer
    for key in ("oll", "pll"):
        for p in by_key.get(key, []):
            alt = p["alternative"]
            if p["skip"] or not alt or not alt["verified"]:
                continue
            diff = p["move_count"] - alt["move_count"]
            if p["two_look"]:
                add(f"{key}_full", p["title"], f"学习 {alt['case_name']} 的一步法 {key.upper()}",
                    f"你分两步完成了这个 {key.upper()}（共 {p['move_count']} 步）。这个情况是 "
                    f"{alt['label']}，对应公式只需 {alt['move_count']} 步：{fmt(alt['moves'])}。",
                    max(diff, 0), saves_s=max(diff, 0) * spm + 0.5, alt=fmt(alt["moves"]))
            elif diff >= R["ll_extra_moves"] and not p["used_library_alg"]:
                add(f"{key}_alg", p["title"], f"{alt['case_name']} 可以用更短的公式",
                    f"你的 {key.upper()} 用了 {p['move_count']} 步；{alt['label']} 有 {alt['move_count']} 步的"
                    f"公式：{fmt(alt['moves'])}。", diff, alt=fmt(alt["moves"]))
            rec = p["recognition"]
            if rec is not None and rec >= R["recognition_slow_s"]:
                add(f"{key}_recog", p["title"], f"更快识别 {key.upper()}",
                    f"你在开始做 {alt['label']} 之前等了 {rec:.1f} 秒。专门练习这个情况的识别"
                    f"（看顶面和两个侧面），可以把这个时间压到 {R['recognition_good_s']} 秒左右。",
                    saves_s=rec - R["recognition_good_s"])

    # time share per phase
    if solve_time:
        groups = {"cross": by_key.get("cross", []), "f2l": f2l, "oll": by_key.get("oll", []),
                  "pll": by_key.get("pll", []) + by_key.get("auf", [])}
        for g, plist in groups.items():
            t = sum(p["time"] or 0 for p in plist)
            share = t / solve_time
            typ = R["typical_share"][g]
            if share - typ > R["share_margin"]:
                label = {"cross": "十字", "f2l": "F2L", "oll": "OLL", "pll": "PLL"}[g]
                add(f"share_{g}", label, f"{label} 占了太多时间",
                    f"{label} 用了 {t:.1f} 秒，占整次复原的 {share * 100:.0f}%；对大多数 CFOP 玩家来说大约只占 "
                    f"{typ * 100:.0f}%。", saves_s=(share - typ) * solve_time * 0.5)

    # moves that cancel
    solve_moves = [m for p in phases if p["key"] != "inspection" for m in p["moves"]]
    wasted = count_moves(solve_moves) - count_moves(simplify(solve_moves))
    if wasted >= R["cancel_min_moves"]:
        add("cancel", "整次复原", "相互抵消的步骤",
            f"有 {wasted} 步和相邻的转动抵消或合并了（比如 U U' 或 R R）。"
            "练同一个打乱时可以留意这些地方。", wasted)
    return tips
