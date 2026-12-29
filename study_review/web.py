"""HTTP routes of the study review page, called from the :8791 server (scripts/replay_base_and_break.py cmd_serve).

handle(method, path, headers, body) returns (body, content type, status), or None when the path is not ours.
The page files are read per request, so page edits need no server restart; edits to this package do.
"""
from __future__ import annotations

import json
import re
import threading
import time
from collections import OrderedDict
from pathlib import Path
from typing import Mapping, Optional, Tuple
from urllib.parse import parse_qs, urlparse

from . import agent, config, db, paper, prices, score, standard

try:                                    # the parts that belong to six7alpha.com; not in the public repo
    from . import legacy, sync
except ImportError:
    legacy = sync = None

STATIC = Path(__file__).resolve().parent / "static"
PAGES = {"/studies": ("page.html", "text/html; charset=utf-8"), "/studies/app.js": ("app.js", "text/javascript; charset=utf-8"),
         "/studies/chart.js": ("chart.js", "text/javascript; charset=utf-8"), "/studies/pages.js": ("pages.js", "text/javascript; charset=utf-8"), "/studies/compare.js": ("compare.js", "text/javascript; charset=utf-8"), "/studies/plots.js": ("plots.js", "text/javascript; charset=utf-8"), "/studies/app.css": ("app.css", "text/css; charset=utf-8")}
LOCAL = ("127.0.0.1", "localhost")
WATCH_FRESH = 15            # seconds since the watcher's last sign of life
Response = Tuple[bytes, str, int]

_BARS: "OrderedDict[tuple, dict]" = OrderedDict()
_REFRESH = {"t": 0.0}
_LOCK = threading.Lock()


def _json(obj, code: int = 200) -> Response:
    return json.dumps(obj, allow_nan=False, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8", code


def refresh() -> None:
    """Pick up new or rerun studies and notes from the old flat squeeze page. At most every 3 seconds."""
    with _LOCK:
        if time.time() - _REFRESH["t"] < 3:
            return
        db.scan()
        if legacy:
            legacy.sync()
        _REFRESH["t"] = time.time()


def watching() -> bool:
    try:
        return time.time() - float(db.get_meta("watcher") or 0) < WATCH_FRESH
    except ValueError:
        return False


def state() -> dict:
    return {"last_note": db.last_note_id(), "versions": {s["id"]: s["version"] for s in db.studies()},
            "watching": watching(), "standard": standard.view(), "published": bool(sync and sync.enabled()), "agent": agent.status(), "errors": {**db.IMPORT_ERRORS, **(sync.trouble() if sync else {})}}


# ---------------------------------------------------------------- prices
def data_end(study: dict) -> Optional[str]:
    return max((p["end"] for p in study.get("periods") or [] if p.get("end")), default=None)


def vwap(df):
    """Average price paid since the open, weighted by volume. Starts again each day."""
    day, p = df.index.normalize(), (df["high"] + df["low"] + df["close"]) / 3
    return (p * df["volume"]).groupby(day).cumsum() / df["volume"].groupby(day).cumsum().where(lambda v: v > 0)


def lines(close, specs, df=None) -> dict:
    """The study's chart_lines as series: EMA5, SMA200, BB20,2 (upper / middle / lower), and VWAP on intraday bars."""
    out = {}
    for s in specs or []:
        if s == "VWAP" and df is not None:
            out[s] = [vwap(df)]
        m = re.fullmatch(r"(EMA|SMA)(\d+)", s) or re.fullmatch(r"(BB)(\d+),([\d.]+)", s)
        if not m:
            continue
        n = int(m[2])
        if m[1] == "EMA":
            out[s] = [close.ewm(span=n, adjust=False).mean()]
        else:
            mid = close.rolling(n).mean()
            if m[1] == "SMA":
                out[s] = [mid]
            else:
                w = float(m[3]) * close.rolling(n).std(ddof=0)
                out[s] = [mid + w, mid, mid - w]
    return out


def zones(df, specs, adr_days) -> dict:
    """{EMA: price of the buy order that waits on each day} for rules whose distance is each stock's own past extreme.
    chart_zones: {"10": {"q": 0.0075, "days": 756}} = the 0.75% lowest stretches of the last 756 days, all known the evening before."""
    out = {}
    adr = (df["high"] / df["low"] - 1).rolling(adr_days or 20).mean().shift()
    for n, z in (specs or {}).items():
        ema = df["close"].ewm(span=int(n), adjust=False).mean().shift()
        k = ((df["low"] / ema - 1) / adr).rolling(int(z["days"]), min_periods=min(252, int(z["days"]))).quantile(float(z["q"])).shift()
        out[str(n)] = (ema * (1 + k * adr)).where(k < 0)
    return out


def bars(study: dict, symbol: str) -> dict:
    """Price bars and chart lines, adjusted the way the study adjusted them. as_of = the end of the study's data:
    a dividend paid after the export would otherwise move every candle away from the study's buy and sell prices."""
    if symbol not in (study.get("symbols") or []):
        raise ValueError(f"{symbol} is not in this study")
    key = (study["id"], study["version"], symbol)
    if key in _BARS:
        return _BARS[key]
    end = data_end(study)
    df = prices.for_study(study, symbol, end)
    start = min((p["start"] for p in study.get("periods") or [] if p.get("start")), default=None)
    i0 = max(0, int(df.index.searchsorted(start)) - 60) if start else 0

    def col(s):
        return [None if v != v else float(f"{v:.6g}") for v in s.iloc[i0:].astype(float)]
    m = db.minutes(study)
    out = {"dates": [d.strftime("%Y-%m-%d %H:%M" if m else "%Y-%m-%d") for d in df.index[i0:]], **{k: col(df[k]) for k in ("open", "high", "low", "close")},
           "lines": {k: [col(s) for s in v] for k, v in lines(df["close"].astype(float), study.get("chart_lines"), df.astype(float) if m else None).items()},
           **({"zones": {k: col(s) for k, s in zones(df.astype(float), study["chart_zones"], study.get("adr_days")).items()}} if study.get("chart_zones") else {})}
    _BARS[key] = out
    while len(_BARS) > 24:
        _BARS.popitem(last=False)
    return out


TRADE = ("entry_date", "exit_date", "entry_price", "exit_price", "net_return", "size", "side")


def all_trades(study_id: str, symbol: str) -> dict:
    """The trades of every rule on one stock, as short lists: the page works out the numbers in the list of rules from them."""
    with db.connect() as con:
        out = {r["id"]: {"position": json.loads(r["position"]) if r["position"] else None, "trades": []}
               for r in con.execute("SELECT id, position FROM rules WHERE study_id=? ORDER BY ord", (study_id,))}
        for t in con.execute("SELECT rule_id, doc FROM trades WHERE study_id=? AND symbol=? ORDER BY entry_date", (study_id, symbol)):
            d = json.loads(t["doc"])
            out[t["rule_id"]]["trades"].append([d.get(k) for k in TRADE])
    return {"fields": TRADE, "rules": out}


# ---------------------------------------------------------------- routes
def _local(headers: Mapping[str, str], post: bool) -> bool:
    """Only this laptop's own pages: another website open in the browser must not read or write notes."""
    host = (headers.get("Host") or "").rsplit(":", 1)[0]
    origin = headers.get("Origin")
    return host in LOCAL and not (post and (headers.get("X-Study-Review") != "1" or (origin and urlparse(origin).hostname not in LOCAL)))


def handle(method: str, path: str, headers: Mapping[str, str], body: bytes = b"") -> Optional[Response]:
    u = urlparse(path)
    route = u.path.rstrip("/")
    if route not in PAGES and not route.startswith("/api/studies/"):
        return None
    if not _local(headers, method == "POST"):
        return _json({"error": "only available from this computer"}, 403)
    q = {k: v[0] for k, v in parse_qs(u.query).items()}
    try:
        if route in PAGES:
            name, ctype = PAGES[route]
            return (STATIC / name).read_bytes(), ctype, 200
        return _post(route, json.loads(body or b"{}")) if method == "POST" else _get(route, q)
    except KeyError as ex:
        return _json({"error": f"missing {ex}"}, 400)
    except ValueError as ex:
        return _json({"error": str(ex)[:300]}, 400)
    except Exception as ex:
        return _json({"error": f"{type(ex).__name__}: {str(ex)[:300]}"}, 500)


def _get(route: str, q: dict) -> Response:
    if route == "/api/studies/poll":
        refresh()
        return _json(state())
    if route == "/api/studies/list":
        refresh()
        return _json({**state(), "studies": db.studies(), "notes": db.notes()})
    if route == "/api/studies/scores":
        return _json(score.rows())
    if route == "/api/studies/market":
        return _json(score.market())
    if route == "/api/studies/curve":
        c = score.curves(q["id"]).get(q["rule"])
        return _json(c) if c else _json({"error": "no growth line for this rule"}, 404)
    if route == "/api/studies/paper":
        return _json(paper.tests())
    if route == "/api/studies/setup":
        return _json(setup())
    if route == "/api/studies/notes":
        return _json({"notes": db.notes()})
    if route in ("/api/studies/study", "/api/studies/bars"):
        s = db.study(q["id"])
        if not s:
            return _json({"error": "no such study"}, 404)
        return _json(s if route.endswith("study") else bars(s, q["symbol"]))
    if route == "/api/studies/trades":
        return _json(all_trades(q["id"], q["symbol"]))
    if route == "/api/studies/rule":
        r = db.rule(q["id"], q["rule"])
        return _json(r) if r else _json({"error": "no such rule"}, 404)
    return _json({"error": "unknown address"}, 404)


def setup() -> dict:
    """What the Setup page needs. Says which keys are saved, never what they are."""
    cfg = config.load()
    return {"sources": [{"id": k, "label": v["label"], "help": v["help"], "fields": [{"id": f, "label": t, "saved": bool(config.key(f))} for f, t in v["fields"]]}
                        for k, v in prices.SOURCES.items() if k != "store" or prices.has_store()],
            "source": prices.source(), "chosen": bool(cfg["source"]), "csv_dir": str(prices.csv_dir()),
            "agents": [{"id": k, "label": v, "found": k == "custom" or bool(agent.find(k))} for k, v in agent.AGENTS.items()],
            "agent": cfg["agent"], "command": cfg["command"], "auto": cfg["auto"], "daily_max": cfg["daily_max"], "paper_url": cfg["paper_url"], "runs_today": agent.runs_today(),
            "example": bool(db.study("example_qqq_dip")), "by_hand": f"Read {agent.GUIDE.relative_to(db.ROOT).as_posix()}, then run `python -m {agent.PKG} waiting` and work through what is waiting.", "folder": str(db.ROOT), "fresh": db.STANDALONE, "starter": sorted(p.name[:-8] for p in db.STARTER.glob("*.json.gz") if not (db.studies_dir() / p.name[:-8]).exists()) if db.STANDALONE else [], "published": bool(sync and sync.enabled())}


def _setup(d: dict) -> Response:
    what = d.get("do")
    if what == "save":
        ch = {k: d[k] for k in ("source", "keys", "csv_dir", "agent", "command", "auto", "daily_max", "paper_url") if k in d}
        if ch.get("source", "yahoo") not in prices.SOURCES or ch.get("agent", "") not in ("", *agent.AGENTS):
            raise ValueError("unknown choice")
        if "paper_url" in ch:
            ch["paper_url"] = paper.check_url(ch["paper_url"])
        if "daily_max" in ch:
            ch["daily_max"] = min(200, max(1, int(ch["daily_max"])))
        if not isinstance(ch.get("keys", {}), dict) or set(ch.get("keys", {})) - {f for s in prices.SOURCES.values() for f, _ in s["fields"]}:
            raise ValueError("unknown key")
        config.save(**ch)
        return _json(setup())
    if what == "standard":
        standard.save(d.get("standard") or {})
        return _json({"standard": standard.view()})
    if what == "test_prices":
        return _json({"message": prices.test()})
    if what == "test_agent":
        return _json({"message": agent.test()})
    if what == "fresh":
        if d.get("sure") != "start fresh":
            raise ValueError("type the words to confirm")
        if agent.status()["state"] == "working":
            raise ValueError("your coding agent is working right now. Wait until it is done")
        return _json({"message": f"Done. The old files were moved to {db.start_fresh()}"})
    if what == "starter":
        n = len(db.load_starter())
        db.scan()
        return _json({"message": f"{n} studies added"})
    if what == "example":
        from .example import build
        build()
        db.scan()
        return _json({"message": "Ready", "study": "example_qqq_dip"})
    raise ValueError("unknown request")


def _post(route: str, d: dict) -> Response:
    if not isinstance(d, dict):
        raise ValueError("expected an object")
    if route == "/api/studies/note":            # the page only ever writes as the owner
        nid = db.add_note(d["study_id"], d["scope"], rule_id=d.get("rule_id") or "", symbol=d.get("symbol") or "", date=d.get("date") or "",
                          text=d.get("text") or "", tag=d.get("tag"))
        return _json({"id": nid})
    if route == "/api/studies/setup":
        try:
            return _setup(d)
        except ValueError:
            raise
        except Exception as ex:                     # a price source or agent that fails is an answer, not a crash
            raise ValueError(f"{type(ex).__name__}: {str(ex)[:250]}")
    if route == "/api/studies/read":
        db.mark_read(d["ids"])
        return _json({"ok": True})
    return _json({"error": "unknown address"}, 404)
