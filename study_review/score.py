"""Every rule of every study in one list, next to just holding SPY on the same days.

A rule with published test results (its study's `stats`) shows those: the judged days only. Every other rule is worked out here
the way the growth chart does it, over all the years it traded: after costs, the money split evenly over the stocks it traded,
idle cash earns nothing. SPY includes dividends. One small file per study keeps the answer until the study changes.
"""
from __future__ import annotations

import json
import logging
import re
import threading
from typing import Dict, List, Optional

import numpy as np
import pandas as pd

from . import db, prices

logger = logging.getLogger(__name__)
VERSION = 3                 # bump when the numbers are worked out differently
SHORT = 60                  # trading days: below this no yearly return is worked out
_LOCK = threading.Lock()


def _yearly(day: np.ndarray) -> float:
    return float(np.prod(1 + day)) ** (252 / len(day)) - 1


def _drop(day: np.ndarray) -> float:
    v = np.cumprod(1 + day)
    return float((v / np.maximum.accumulate(np.maximum(v, 1.0)) - 1).min())


def _r(x: Optional[float]) -> Optional[float]:
    return None if x is None or not np.isfinite(x) else round(float(x), 5)


def cost_of(study: dict) -> float:
    """One side of a trade. Same reading of the study's text as plots.js."""
    m = re.match(r"\s*([\d.]+)", str(study.get("costs") or ""))
    return float(m[1]) / 200 if m else 0.0


# a missed bar in the study's words -> what it means for a reader, most telling first
PLAIN = ((r"similar|equally strong|random days", "No better than similar trades on the same days"),
         (r"luck|chance|\bp \d|\bp\b|\bedge\b|null|filter value|sector value", "Could be luck"),
         (r"without (the|its) best", "Lives off a few big winners"),
         (r"repeat|half|stretch|corrections|19\d0s|no gain in|lost in|other funds|from \d{4} on", "Did not hold up in other years or stocks"),
         (r"sharpe|goal|fell .* from its high|largest drop", "Too little return for its risk"),
         (r"a year|above spy", "Made less than just holding"),
         (r"average trade|profit factor|cost", "Average trade too small"),
         (r"only \d+ judged days", "Too few days"),
         (r"only \d+ trades", "Too few trades"))


def why(rule: dict) -> Optional[dict]:
    """Why a judged rule did not pass: at most two short reasons, and the study's own words."""
    v = rule.get("verdict") or ""
    if rule.get("status") != "judged" or not re.match("FAIL|LEAD|NEAR", v):
        return None
    full, m = (rule.get("finding") or "").strip(), rule.get("missed") or []
    own = re.match(r"Did not pass: (.*?)\.(?= Made | Against | Average trade |$)", full)
    bars = m or (own[1].split("; ") if own else [])
    if bars:
        hits = [text for pat, text in PLAIN if any(re.search(pat, b, re.I) for b in bars)]
        return {"short": ". ".join(hits[:2]) or bars[0], "full": "Missed: " + "; ".join(bars)}
    if not full:
        return None
    if v.startswith("LEAD"):
        return {"short": "Promising, not proven", "full": full}
    p = re.search(r"\bp (0?\.\d+|1\.0+)", full)            # a study without a list of bars: its own test against random buys
    return {"short": "Could be luck" if p and float(p[1]) >= 0.05 else "Open the rule for the reason", "full": full}


def sleeve(close: pd.Series, trades: List[dict], position: Optional[list], cost: float):
    """Daily result and money at work for one stock, as in growth() in plots.js."""
    C, n = close.to_numpy(float), len(close)
    ret, held, ix = np.zeros(n), np.zeros(n), {f"{d:%Y-%m-%d}": i for i, d in enumerate(close.index)}
    if position:
        st, w = dict((d, float(x)) for d, x in position), 0.0
        for d in sorted(st):                                # a change before the first day still counts from the first day
            if n and d < f"{close.index[0]:%Y-%m-%d}":
                w = st[d]
        for i in range(n):
            if i:
                ret[i] += w * (C[i] / C[i - 1] - 1)
            held[i] = abs(w)
            x = st.get(f"{close.index[i]:%Y-%m-%d}")
            if x is not None:
                ret[i] -= abs(x - w) * cost
                w = x
        return ret, held
    for t in trades:
        a, z = ix.get(t["entry_date"]), ix.get(t["exit_date"]) if t.get("exit_date") else n - 1
        if a is None or z is None:
            continue
        sign = 1 if t.get("side") == "long" else -1
        w, mark = (1.0 if t.get("size") is None else t["size"]) * sign, float(t["entry_price"])
        end = float(t["exit_price"]) if t.get("net_return") is None and t.get("exit_price") else C[z] if t.get("net_return") is None else mark * (1 + sign * (t["net_return"] + 2 * cost))
        for i in range(a, z + 1):
            p = end if i == z else C[i]
            ret[i] += w * (p / mark - 1)
            mark = p
            if i > a:
                held[i] += abs(w)
        ret[a] -= abs(w) * cost
        ret[z] -= abs(w) * cost
    return ret, held


def span(study: dict, trades: List[dict], position: Optional[list]) -> Optional[List[str]]:
    """The study's years this rule was run on: periods without one of its trades do not count."""
    P = [p for p in study.get("periods") or [] if p.get("start") and p.get("end")]
    if not position:
        P = [p for p in P if any(p["start"] <= t["entry_date"][:10] <= p["end"] for t in trades)]
    if P:
        return [min(p["start"] for p in P), max(p["end"] for p in P)]
    return [min(t["entry_date"] for t in trades), max(t.get("exit_date") or t["entry_date"] for t in trades)] if trades else None


def one(study: dict, rule: dict, trades: List[dict], position: Optional[list], closes, spy: Optional[pd.Series], published: bool = True) -> dict:
    out = {"study": study["id"], "rule": rule["id"], "name": rule.get("name") or rule["id"], "verdict": rule.get("verdict") if rule.get("status") == "judged" else None,
           "judged": rule.get("status") == "judged", "trades": len(trades), "cagr": None, "spy": None, "hold": None, "dd": None, "spy_dd": None, "held": None, "from": None, "to": None,
           "minutes": db.minutes(study), "days": None, "avg": None, "win": None, "edge": None}
    T = [t["net_return"] for t in trades if t.get("net_return") is not None] if not position else []
    if T:
        out.update({"avg": _r(np.mean(T)), "win": _r(np.mean(np.array(T) > 0))})
    st, P = rule.get("stats") or {}, study.get("periods") or []
    if published:
        out.update({k: _r(st[s]) for k, s in (("avg", "mean"), ("win", "win"), ("edge", "edge")) if st.get(s) is not None})
    if published and st.get("cagr") is not None and st.get("spy_cagr") is not None:
        p = next((p for p in P if p.get("name") == "judged"), None) or (P[-1] if P else {})
        out.update({"cagr": _r(st["cagr"]), "spy": _r(st["spy_cagr"]), "hold": _r(st.get("hold_cagr")), "dd": _r(st.get("dd")), "held": _r(st.get("exposure")), "from": p.get("start"), "to": p.get("end"), "source": "study"})
        if st.get("n") is not None:
            out["trades"] = int(st["n"])
        if spy is not None and p.get("start"):
            s = spy[p["start"]:p["end"]].pct_change().fillna(0).to_numpy()
            out["spy_dd"] = _r(_drop(s)) if len(s) > 60 else None
        return out
    sp = span(study, trades, position)
    if not sp or spy is None:
        return out
    base = spy[sp[0][:10]:sp[1][:10]]
    out.update({"days": len(base), "from": sp[0][:10], "to": sp[1][:10]})
    if len(base) < SHORT:                                   # a few weeks say nothing about a year
        return out
    lo, hi = base.index[0], base.index[-1]                  # SPY started in 1993: older years cannot be compared
    names = [s for s in study["symbols"] if any(t["symbol"] == s for t in trades)] if not position else study["symbols"][:1]
    got, held, hold = [], [], []
    for s in names:
        c = closes(s)
        if c is None:
            return out                                      # half a basket is not the rule
        if out["minutes"]:                                  # one row a day: a day's result is that of the trades sold that day
            c = c.groupby(c.index.normalize()).last()
        c = c[lo:hi].dropna()
        if len(c) < 2:
            return out
        mine = [t for t in trades if t["symbol"] == s]
        if out["minutes"]:
            r, h = np.zeros(len(c)), np.zeros(len(c))
            for t in mine:
                i = int(c.index.searchsorted(pd.Timestamp((t.get("exit_date") or t["entry_date"])[:10])))
                if i < len(c):
                    r[i] += (1.0 if t.get("size") is None else t["size"]) * (t["net_return"] or 0.0)
        else:
            r, h = sleeve(c, mine, position, cost_of(study))
        got.append(pd.Series(r, c.index)); held.append(pd.Series(h, c.index)); hold.append(c.pct_change().fillna(0))
    if not got:
        return out

    def avg(x: List[pd.Series]) -> np.ndarray:
        return pd.concat(x, axis=1).reindex(base.index).fillna(0).mean(axis=1).to_numpy()
    g, b = np.maximum(avg(got), -1.0), base.pct_change().fillna(0).to_numpy()
    out.update({"cagr": _r(_yearly(g)), "spy": _r(_yearly(b)), "hold": _r(_yearly(avg(hold))), "dd": _r(_drop(g)), "spy_dd": _r(_drop(b)), "held": None if out["minutes"] else _r(float(avg(held).mean())),
                "from": f"{lo:%Y-%m-%d}", "to": f"{hi:%Y-%m-%d}", "source": "chart"})
    return out


def study_rows(sid: str, published: bool = True) -> List[dict]:
    from .web import data_end
    study = db.study(sid)
    if not study:
        return []
    end, mem = data_end(study), {}

    def closes(s: str) -> Optional[pd.Series]:
        if s not in mem:
            try:
                mem[s] = prices.for_study(study, s, end).close.astype(float)
            except Exception as e:                          # noqa: BLE001 - one stock without prices must not hide the rest
                logger.warning("score %s %s: %s", sid, s, e)
                mem[s] = None
        return mem[s]
    try:
        spy = prices.daily("SPY", "total", end=end).close.astype(float)
    except Exception as e:                                  # noqa: BLE001
        logger.warning("score %s: no SPY prices (%s)", sid, e)
        spy = None
    out = []
    for r in study["rules"]:
        d = db.rule(sid, r["id"])
        out.append(one(study, r, d["trades"], d["position"], closes, spy, published))
    return out


def rows() -> Dict[str, list]:
    """All rules of all studies. Slow only for a study that is new or changed."""
    out = []
    with _LOCK:
        for s in db.studies():
            fp = db.home() / "score" / f"{s['id']}.json"
            try:
                d = json.loads(fp.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                d = {}
            if d.get("at") != [VERSION, s["version"]]:
                d = {"at": [VERSION, s["version"]], "rows": study_rows(s["id"])}
                if any(r["cagr"] is not None or (r["days"] or SHORT) < SHORT for r in d["rows"]):       # without any price: try again next time
                    fp.parent.mkdir(parents=True, exist_ok=True)
                    fp.write_text(json.dumps(d, allow_nan=False), encoding="utf-8")
            said = {r["id"]: why(r) for r in db.study(s["id"])["rules"]}      # words, not prices: never from the saved file
            out += [{**r, "title": s["title"], "why": said.get(r["rule"])} for r in d["rows"]]
    return {"rows": out, **totals(out)}


def totals(rs: List[dict]) -> dict:
    ok = [r for r in rs if r["cagr"] is not None and r["spy"] is not None]
    won = [r for r in ok if r["cagr"] > r["spy"]]
    return {"n": len(rs), "compared": len(ok), "beat_spy": len(won), "beat_both": sum(r["hold"] is not None and r["cagr"] > r["hold"] for r in won),
            "beat_unjudged": sum(not r["judged"] for r in won), "beat_borrowed": sum((r["held"] or 0) > 1.05 for r in won),
            "judged": sum(r["judged"] for r in rs), "passed": sum((r["verdict"] or "") == "PASS" for r in rs)}
