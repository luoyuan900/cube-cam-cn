"""Saved solves: in the Cube Cam Supabase project (table ``public.solves``), with a copy on this
computer in a small SQLite file (data/history.db).

Supabase is used when ``CUBECAM_SUPABASE_URL`` and ``CUBECAM_SUPABASE_SECRET`` (the project's
secret key: the table is closed to the public keys) are set in the environment or in
``backend/.env``.  Every save goes to Supabase first; the local file keeps a copy, so the history
still shows offline.  A solve saved while Supabase can't be reached is kept here and sent the
next time the history is listed.  Without the secret key everything stays in the local file, as
before.

Each entry keeps what was typed (scramble, moves with times, solve time) and a snapshot of
the analysis numbers for the history list and chart.  Opening a saved solve runs the
analysis again, so it always shows with the current analysis.
"""

from __future__ import annotations

import json
import os
import sqlite3
import urllib.parse
import urllib.request
from datetime import datetime, timezone

DB = os.environ.get("CUBECAM_HISTORY") or os.path.join(os.path.dirname(__file__), "..", "data", "history.db")
TIMEOUT = 5.0

_SCHEMA = """
create table if not exists solves (
    id integer primary key autoincrement,
    created_at text not null,
    source text not null,
    scramble text not null,
    solution text not null,
    total_time real,
    time real,
    moves integer,
    tps real,
    rotations integer,
    pause_time real,
    pauses integer,
    score real,
    splits text not null,
    synced integer not null default 0,
    person_id integer
)
"""

_PERSON_SCHEMA = """
create table if not exists persons (
    id integer primary key autoincrement,
    name text not null unique,
    created_at text not null
)
"""

DEFAULT_PERSON_NAME = "默认人物"
SOURCES = ("typed", "video")
COLS = ("created_at", "source", "scramble", "solution", "total_time", "time", "moves", "tps", "rotations",
        "pause_time", "pauses", "score", "splits")


class StoreError(RuntimeError):
    """Supabase couldn't be reached for a change that must happen there (deleting a saved solve)."""


def _db() -> sqlite3.Connection:
    os.makedirs(os.path.dirname(os.path.abspath(DB)), exist_ok=True)
    con = sqlite3.connect(DB)
    con.row_factory = sqlite3.Row
    con.execute(_SCHEMA)
    con.execute(_PERSON_SCHEMA)
    cols = [r[1] for r in con.execute("pragma table_info(solves)")]
    if "synced" not in cols:
        # files from before Supabase: their solves count as not sent yet (sending skips any
        # already there, so nothing is doubled)
        con.execute("alter table solves add column synced integer not null default 0")
    if "person_id" not in cols:
        con.execute("alter table solves add column person_id integer")
    _ensure_default_person(con)
    return con


def _ensure_default_person(con: sqlite3.Connection) -> sqlite3.Row:
    """The first profile is the default one; legacy solves without an owner go to it."""
    row = con.execute("select id, name, created_at from persons order by id limit 1").fetchone()
    if row is None:
        cur = con.execute(
            "insert into persons (name, created_at) values (?, ?)",
            (DEFAULT_PERSON_NAME, datetime.now(timezone.utc).isoformat(timespec="seconds")),
        )
        row = con.execute("select id, name, created_at from persons where id = ?", (cur.lastrowid,)).fetchone()
    if con.execute("select 1 from solves where person_id is null limit 1").fetchone():
        con.execute("update solves set person_id = ? where person_id is null", (row["id"],))
    return row


def _default_person_id(con: sqlite3.Connection) -> int:
    return int(_ensure_default_person(con)["id"])


def list_persons() -> list[dict]:
    with _db() as con:
        return [dict(r) for r in con.execute("select id, name, created_at from persons order by id")]


def create_person(name: str) -> dict:
    clean = (name or "").strip()
    if not clean:
        raise ValueError("请输入人物名字。")
    if len(clean) > 30:
        raise ValueError("人物名字最多 30 个字。")
    created = datetime.now(timezone.utc).isoformat(timespec="seconds")
    with _db() as con:
        if con.execute("select 1 from persons where name = ?", (clean,)).fetchone():
            raise ValueError(f"已经存在叫「{clean}」的人物了。")
        cur = con.execute("insert into persons (name, created_at) values (?, ?)", (clean, created))
        return {"id": cur.lastrowid, "name": clean, "created_at": created}


def get_person(person_id: int) -> dict | None:
    with _db() as con:
        r = con.execute("select id, name, created_at from persons where id = ?", (person_id,)).fetchone()
        return dict(r) if r else None


def default_person() -> dict:
    with _db() as con:
        return dict(_ensure_default_person(con))


# ---------------------------------------------------------------------------------------
# Supabase


def _remote() -> tuple[str, str] | None:
    if os.environ.get("CUBECAM_HISTORY_REMOTE") == "off":  # tests: never the network
        return None
    from .algs.remote import setting

    url, key = setting("CUBECAM_SUPABASE_URL"), setting("CUBECAM_SUPABASE_SECRET")
    return (url.rstrip("/"), key) if url and key else None


def _call(cfg: tuple[str, str], method: str, path: str, body=None, prefer: str | None = None):
    url, key = cfg
    headers = {"apikey": key, "Accept": "application/json", "Content-Type": "application/json"}
    if key.startswith("eyJ"):  # an older JWT-style key also goes in Authorization
        headers["Authorization"] = f"Bearer {key}"
    if prefer:
        headers["Prefer"] = prefer
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(f"{url}/rest/v1/{path}", data=data, method=method, headers=headers)
    with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
        text = r.read().decode("utf-8")
    return json.loads(text) if text.strip() else None


def _to_remote(row: dict) -> dict:
    out = {k: row[k] for k in COLS}
    out["splits"] = json.loads(row["splits"]) if isinstance(row["splits"], str) else row["splits"]
    return out


def _store_local(con: sqlite3.Connection, row: dict, synced: bool, solve_id: int | None = None) -> int:
    vals = [row[k] if k != "splits" or isinstance(row[k], str) else json.dumps(row[k]) for k in COLS]
    person_id = row.get("person_id")
    if person_id is None:
        person_id = _default_person_id(con)
    if solve_id is None:
        cur = con.execute(
            f"insert into solves ({', '.join(COLS)}, person_id, synced) values ({', '.join('?' * (len(COLS) + 2))})",
            (*vals, person_id, int(synced)),
        )
        return cur.lastrowid
    con.execute(
        f"insert or replace into solves (id, {', '.join(COLS)}, person_id, synced) values ({', '.join('?' * (len(COLS) + 3))})",
        (solve_id, *vals, person_id, int(synced)),
    )
    return solve_id


def _sync(con: sqlite3.Connection, cfg: tuple[str, str]) -> None:
    """Send solves saved while offline (unless already there), then refresh the local copy."""
    local_people = {r["id"]: r["person_id"] for r in con.execute("select id, person_id from solves where synced = 1")}
    offline_people = {
        (r["created_at"], r["scramble"], r["solution"]): r["person_id"]
        for r in con.execute("select created_at, scramble, solution, person_id from solves where synced = 0")
    }
    for r in con.execute("select * from solves where synced = 0").fetchall():
        q = urllib.parse.urlencode({"select": "id", "created_at": f"eq.{r['created_at']}", "scramble": f"eq.{r['scramble']}",
                                    "solution": f"eq.{r['solution']}"})
        if not _call(cfg, "GET", f"solves?{q}"):
            _call(cfg, "POST", "solves", _to_remote(dict(r)), prefer="return=minimal")
        con.execute("delete from solves where id = ?", (r["id"],))
    rows = _call(cfg, "GET", "solves?select=*&order=id")
    con.execute("delete from solves where synced = 1")
    for r in rows:
        row = dict(r)
        if row.get("person_id") is None:
            row["person_id"] = local_people.get(row.get("id")) or offline_people.get(
                (row.get("created_at"), row.get("scramble"), row.get("solution"))
            )
        _store_local(con, row, True, row["id"])


def where() -> str:
    """Where the history lives: "supabase" (with a copy here) or "local" (this computer only)."""
    return "supabase" if _remote() else "local"


# ---------------------------------------------------------------------------------------
# saving and reading


def _moves_of(solution: str) -> tuple[str, ...] | None:
    """The moves without times and comments, to tell whether two entries are the same solve."""
    from .analysis.parse import ParseError, parse_solution

    try:
        return tuple(m.move for m in parse_solution(solution))
    except (ParseError, ValueError):
        return None


def _detail(r) -> int:
    """How much an entry knows: nothing, the solve time, or the time of every move."""
    return 2 if r["pause_time"] is not None else 1 if r["time"] is not None else 0


def _same_solve(con: sqlite3.Connection, row: dict) -> sqlite3.Row | None:
    """A saved solve with this scramble, these moves and no other time.  Doing the same scramble
    the same way again in another time is another solve."""
    moves = _moves_of(row["solution"])
    for r in con.execute(
        "select * from solves where scramble = ? and person_id is ? order by id desc",
        (row["scramble"], row.get("person_id")),
    ):
        if r["solution"] != row["solution"] and (moves is None or _moves_of(r["solution"]) != moves):
            continue
        if r["time"] is None or row["time"] is None or abs(r["time"] - row["time"]) < 0.005:
            return r
    return None


def _change(con: sqlite3.Connection, cfg: tuple[str, str] | None, old: sqlite3.Row, row: dict) -> None:
    """Put new moves, times and numbers in a saved solve; it keeps its number and date."""
    row = {**row, "created_at": old["created_at"], "source": "video" if old["source"] == "video" else row["source"]}
    if cfg and old["synced"]:
        try:
            _call(cfg, "PATCH", f"solves?id=eq.{int(old['id'])}", _to_remote(row), prefer="return=minimal")
        except Exception as exc:
            raise StoreError("无法连接 Supabase，保存的记录没有改动。请联网后再试。") from exc
    _store_local(con, row, bool(old["synced"]), old["id"])


def save(scramble: str, solution: str, total_time: float | None, source: str, analysis: dict,
         replace: int | None = None, person_id: int | None = None) -> dict:
    """Save a solve.  ``replace`` is a saved solve this one corrects (its moves were fixed, or its
    time added).  A solve that is already saved isn't saved twice.  ``saved`` in the result says
    what happened: "new", "updated" or "same"."""
    s = analysis["summary"]
    pauses = analysis.get("pauses") or []
    splits = [
        {"title": p["title"], "key": p["key"], "time": p["time"], "moves": p["move_count"], "pause_time": p.get("pause_time")}
        for p in analysis["phases"]
        if p["key"] != "inspection"
    ]
    row = {
        "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": source if source in SOURCES else "typed",
        "scramble": scramble.strip(),
        "solution": solution.strip(),
        "total_time": total_time,
        "time": s.get("time"),
        "moves": s.get("moves"),
        "tps": s.get("tps"),
        "rotations": s.get("rotations"),
        "pause_time": round(sum(p["gap"] for p in pauses), 2) if s.get("timed") else None,
        "pauses": len(pauses) if s.get("timed") else None,
        "score": s.get("score"),
        "splits": json.dumps(splits),
    }
    cfg = _remote()
    with _db() as con:
        old = con.execute("select * from solves where id = ?", (replace,)).fetchone() if replace is not None else None
        owner = person_id if person_id is not None else (old["person_id"] if old is not None else _default_person_id(con))
        if con.execute("select 1 from persons where id = ?", (owner,)).fetchone() is None:
            raise ValueError(f"人物 {owner} 不存在。")
        row["person_id"] = owner
        fix = old is not None
        old = old or _same_solve(con, row)
        if old is not None:
            unchanged = old["solution"] == row["solution"] and old["total_time"] == row["total_time"]
            if not unchanged and (fix or _detail(row) > _detail(old)):
                _change(con, cfg, old, row)
                unchanged = False
            else:
                unchanged = True
            con.commit()
            return {**get(old["id"]), "saved": "same" if unchanged else "updated"}
        new_id = None
        if cfg:
            try:
                got = _call(cfg, "POST", "solves", _to_remote(row), prefer="return=representation")
                new_id = _store_local(con, got[0], True, got[0]["id"])
            except Exception:  # offline or paused: keep it here, send it later
                new_id = None
        if new_id is None:
            new_id = _store_local(con, row, False)
    return {**get(new_id), "saved": "new"}


def _out(r: sqlite3.Row, full: bool) -> dict:
    d = dict(r)
    d.pop("synced", None)
    d["splits"] = json.loads(d["splits"])
    if not full:
        d.pop("solution")
    return d


def list_all(person_id: int | None = None) -> list[dict]:
    cfg = _remote()
    with _db() as con:
        if cfg:
            try:
                _sync(con, cfg)
            except Exception:  # offline: show the local copy
                pass
        if person_id is None:
            rows = con.execute("select * from solves order by created_at desc, id desc")
        else:
            rows = con.execute(
                "select * from solves where person_id = ? order by created_at desc, id desc",
                (person_id,),
            )
        return [_out(r, False) for r in rows]


def recent(limit: int = 200) -> list[tuple[str, str]]:
    """(scramble, moves) of the latest saved solves, from this computer's copy."""
    with _db() as con:
        rows = con.execute("select scramble, solution from solves order by created_at desc, id desc limit ?", (limit,)).fetchall()
    return [(r["scramble"], " ".join(m)) for r in rows if (m := _moves_of(r["solution"]))]


def get(solve_id: int) -> dict | None:
    with _db() as con:
        r = con.execute("select * from solves where id = ?", (solve_id,)).fetchone()
    return _out(r, True) if r else None


def delete(solve_id: int) -> bool:
    """Deletes a saved solve.  Raises StoreError when it is in Supabase and Supabase can't be reached."""
    cfg = _remote()
    with _db() as con:
        r = con.execute("select synced from solves where id = ?", (solve_id,)).fetchone()
        gone = False
        if cfg and (r is None or r["synced"]):
            try:
                gone = bool(_call(cfg, "DELETE", f"solves?id=eq.{int(solve_id)}", prefer="return=representation"))
            except Exception as exc:
                raise StoreError("无法连接 Supabase，记录没有删除。请联网后再试。") from exc
        return con.execute("delete from solves where id = ?", (solve_id,)).rowcount > 0 or gone


# ---------------------------------------------------------------------------------------
# step trends

TREND_SOLVES = 10  # the last this many timed solves
STEPS = [("cross", "十字"), ("f2l", "F2L"), ("oll", "OLL"), ("pll", "PLL")]


def _steps_of(solve: dict) -> dict:
    """One solve's splits grouped: cross, f2l (all pairs, plus each pair in the order solved),
    oll, pll (with the final AUF); and whether OLL/PLL were done in two looks."""
    out = {k: {"time": 0.0, "pause": 0.0, "moves": 0} for k, _ in STEPS}
    pairs, two_look = [], {"oll": False, "pll": False}
    for p in solve["splits"]:
        k = "pll" if p["key"] == "auf" else p["key"]
        if k not in out or p["time"] is None:
            continue
        out[k]["time"] += p["time"]
        out[k]["pause"] += p.get("pause_time") or 0.0
        out[k]["moves"] += p.get("moves") or 0
        if k == "f2l":
            pairs.append({"time": p["time"], "pause": p.get("pause_time") or 0.0})
        if k in two_look and "两步" in p["title"]:
            two_look[k] = True
    return {"steps": out, "pairs": pairs, "two_look": two_look}


def trends(solves: list[dict]) -> dict | None:
    """Per step over the last timed solves: the typical (median) time, share and pauses, against
    typical CFOP shares, and the few things that stand out.  Medians, so one bad solve doesn't
    decide the advice.  ``solves`` newest first, as list_all returns them."""
    from statistics import median

    from .analysis.coach import rules

    # only solves with a time on their steps: a solve time alone says nothing about the steps
    timed = [s for s in solves if s.get("time") and any(p.get("time") is not None for p in s.get("splits") or [])]
    timed = timed[:TREND_SOLVES][::-1]  # oldest first
    if len(timed) < 2:
        return None
    R = rules()
    typical = R["typical_share"]
    per = [_steps_of(s) for s in timed]
    n = len(timed)
    avg_total = median(s["time"] for s in timed)
    rows = []
    for k, title in STEPS:
        times = [round(p["steps"][k]["time"], 2) for p in per]
        avg = median(times)
        row = {
            "key": k,
            "title": title,
            "times": times,
            "avg_time": round(avg, 2),
            "share": round(avg / avg_total, 3),
            "typical_share": typical[k],
            "avg_pause": round(median(p["steps"][k]["pause"] for p in per), 2),
            "avg_moves": round(median(p["steps"][k]["moves"] for p in per), 1),
            "two_look": sum(p["two_look"][k] for p in per) if k in ("oll", "pll") else None,
        }
        rows.append(row)
    pair_rows = []
    for i in range(4):
        got = [p["pairs"][i] for p in per if len(p["pairs"]) > i]
        if got:
            pair_rows.append({"title": f"第 {i + 1} 组", "avg_time": round(median(g["time"] for g in got), 2),
                              "avg_pause": round(median(g["pause"] for g in got), 2)})

    notes = []
    # the step that takes the most more than usual
    over = max(rows, key=lambda r: r["avg_time"] - r["typical_share"] * avg_total)
    extra = over["avg_time"] - over["typical_share"] * avg_total
    if extra >= 0.4:
        notes.append({"key": "share", "step": over["key"],
                      "title": f"{over['title']} 占用了最多时间",
                      "detail": f"通常要花 {over['avg_time']:.1f} 秒，占整次复原的 {over['share'] * 100:.0f}%；"
                                f"CFOP 玩家一般只占 {over['typical_share'] * 100:.0f}%。压到这个比例每次大约能省 "
                                f"{extra:.1f} 秒。"})
    # two-look last layer
    for r in rows:
        if r["two_look"] and r["two_look"] >= max(2, n // 2):
            notes.append({"key": f"{r['key']}_2look", "step": r["key"],
                          "title": f"{r['title']} 经常分两步完成",
                          "detail": f"最近 {n} 次复原里有 {r['two_look']} 次你是分两步完成 {r['title']} 的。"
                                    "把最常遇到的情况练成一步法，每次都能省掉一次识别停顿和好几步。"})
    # where the pauses are
    worst = max(rows, key=lambda r: r["avg_pause"])
    total_pause = sum(r["avg_pause"] for r in rows)
    if total_pause > 0 and worst["avg_pause"] >= 1.0:
        notes.append({"key": "pause", "step": worst["key"],
                      "title": f"停顿主要发生在 {worst['title']}",
                      "detail": f"平均每次复原的 {total_pause:.1f} 秒停顿里，有 {worst['avg_pause']:.1f} 秒在这一步。"
                                + ("找下一组时把转动放慢一点，比单纯加快手速更有用。"
                                   if worst["key"] == "f2l" else "")})
    if pair_rows:
        slow = max(pair_rows, key=lambda r: r["avg_time"])
        fast = min(pair_rows, key=lambda r: r["avg_time"])
        if slow["avg_time"] - fast["avg_time"] >= 0.8:
            notes.append({"key": "pair", "step": "f2l",
                          "title": f"{slow['title']} 是你最慢的一组",
                          "detail": f"通常要 {slow['avg_time']:.1f} 秒，而 {fast['title']} 只要 {fast['avg_time']:.1f} 秒，"
                                    f"其中停顿 {slow['avg_pause']:.1f} 秒：找这一组花的时间最长。"})
    return {"solves": n, "avg_time": round(avg_total, 2), "steps": rows, "pairs": pair_rows, "notes": notes}
