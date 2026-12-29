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
VERSION = 4                 # bump when the numbers are worked out differently
SHORT = 60                  # trading days: below this no yearly return is worked out
ALIKE = 0.6                 # daily results that move together this much count as versions of one idea
POINTS = 40                 # points in a small picture
_LOCK = threading.Lock()
_CURVES: dict = {}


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


def basket(study: dict, trades: List[dict], position: Optional[list], closes, base: pd.Series):
    """One line for the whole rule: daily result, share of the money at work and simply holding, over the days of `base`.
    The money is split evenly over the stocks the rule traded. None when prices are missing: half a basket is not the rule."""
    lo, hi, intra = base.index[0], base.index[-1], db.minutes(study)
    names = [s for s in study["symbols"] if any(t["symbol"] == s for t in trades)] if not position else study["symbols"][:1]
    got, held, hold = [], [], []
    for s in names:
        c = closes(s)
        if c is None:
            return None
        if intra:                                           # one row a day: a day's result is that of the trades sold that day
            c = c.groupby(c.index.normalize()).last()
        c = c[lo:hi].dropna()
        if len(c) < 2:
            return None
        mine = [t for t in trades if t["symbol"] == s]
        if intra:
            r, h = np.zeros(len(c)), np.zeros(len(c))
            for t in mine:
                i = int(c.index.searchsorted(pd.Timestamp((t.get("exit_date") or t["entry_date"])[:10])))
                if i < len(c):
                    r[i] += (1.0 if t.get("size") is None else t["size"]) * (t["net_return"] or 0.0)
        else:
            r, h = sleeve(c, mine, position, cost_of(study))
        got.append(pd.Series(r, c.index)); held.append(pd.Series(h, c.index)); hold.append(c.pct_change().fillna(0))
    if not got:
        return None

    def avg(x: List[pd.Series]) -> np.ndarray:
        return pd.concat(x, axis=1).reindex(base.index).fillna(0).mean(axis=1).to_numpy()
    return np.maximum(avg(got), -1.0), avg(held), avg(hold)


def years_won(g: pd.Series, b: pd.Series) -> Optional[List[int]]:
    """[calendar years the rule made more than `b`, years counted]. Half years and shorter are left out."""
    won = n = 0
    for y, x in g.groupby(g.index.year):
        if len(x) >= 120:
            n += 1
            won += float(np.prod(1 + x)) > float(np.prod(1 + b[x.index]))
    return [won, n] if n else None


def spark(day: np.ndarray) -> List[float]:
    """The growth of $1 in POINTS steps, for the small pictures."""
    v = np.concatenate([[1.0], np.cumprod(1 + day[1:])])
    return [float(f"{v[i]:.4g}") for i in np.linspace(0, len(v) - 1, POINTS).round().astype(int)]


def one(study: dict, rule: dict, trades: List[dict], position: Optional[list], closes, spy: Optional[pd.Series], published: bool = True,
        qqq: Optional[pd.Series] = None, keep: Optional[dict] = None) -> dict:
    """The rule's row in the list. `keep` collects its daily results {rule id: (index, result, held, hold)} for the growth chart."""
    out = {"study": study["id"], "rule": rule["id"], "name": rule.get("name") or rule["id"], "verdict": rule.get("verdict") if rule.get("status") == "judged" else None,
           "judged": rule.get("status") == "judged", "trades": len(trades), "cagr": None, "spy": None, "hold": None, "dd": None, "spy_dd": None, "qqq": None, "qqq_dd": None, "held": None, "from": None, "to": None,
           "minutes": db.minutes(study), "days": None, "avg": None, "win": None, "edge": None, "years": None, "years_qqq": None, "spark": None, "off": False}
    T = [t["net_return"] for t in trades if t.get("net_return") is not None] if not position else []
    if T:
        out.update({"avg": _r(np.mean(T)), "win": _r(np.mean(np.array(T) > 0))})
    st, P = rule.get("stats") or {}, study.get("periods") or []
    own = published and st.get("cagr") is not None and st.get("spy_cagr") is not None
    if published:
        out.update({k: _r(st[s]) for k, s in (("avg", "mean"), ("win", "win"), ("edge", "edge")) if st.get(s) is not None})
    if own:
        p = next((p for p in P if p.get("name") == "judged"), None) or (P[-1] if P else {})
        out.update({"cagr": _r(st["cagr"]), "spy": _r(st["spy_cagr"]), "hold": _r(st.get("hold_cagr")), "dd": _r(st.get("dd")), "held": _r(st.get("exposure")), "from": p.get("start"), "to": p.get("end"), "source": "study"})
        if st.get("n") is not None:
            out["trades"] = int(st["n"])
    sp = span(study, trades, position)
    if spy is None or not (sp or out["from"]):
        return out
    base = spy[sp[0][:10]:sp[1][:10]] if sp else spy[:0]
    if not own:
        out.update({"days": len(base), "from": sp[0][:10], "to": sp[1][:10]})
    line = basket(study, trades, position, closes, base) if len(base) >= SHORT else None      # a few weeks say nothing about a year
    if line:
        g, held, hold = line
        if keep is not None:
            keep[rule["id"]] = (base.index, g, held, hold)
        if not own:                                         # SPY started in 1993: older years cannot be compared
            out.update({"cagr": _r(_yearly(g)), "hold": _r(_yearly(hold)), "dd": _r(_drop(g)), "held": None if out["minutes"] else _r(float(held.mean())), "from": f"{base.index[0]:%Y-%m-%d}", "to": f"{base.index[-1]:%Y-%m-%d}", "source": "chart"})
    if out["cagr"] is None or not out["from"]:
        return out
    b = spy[out["from"]:out["to"]]                          # the days the numbers cover: for a published result only the judged ones
    if len(b) <= SHORT and own:
        return out
    day = b.pct_change().fillna(0)
    out["spy_dd"] = _r(_drop(day.to_numpy()))
    if not own:
        out["spy"] = _r(_yearly(day.to_numpy()))
    q = qqq[b.index[0]:b.index[-1]].reindex(b.index) if qqq is not None and qqq.index[0] <= b.index[0] else None      # QQQ started in 1999: no number for a rule that started earlier
    qday = q.ffill().pct_change().fillna(0) if q is not None and len(q) else None
    if qday is not None:
        out.update({"qqq": _r(_yearly(qday.to_numpy())), "qqq_dd": _r(_drop(qday.to_numpy()))})
    if line:
        s = pd.Series(g, base.index).reindex(b.index)
        if s.notna().all():
            x = s.to_numpy()
            out.update({"spark": spark(x), "years": years_won(s, day), "years_qqq": years_won(s, qday) if qday is not None else None,
                        "off": bool(own and (abs(_yearly(x) - out["cagr"]) > 0.01 or (out["dd"] is not None and abs(_drop(x) - out["dd"]) > 0.05)))})
    return out


def families(keep: dict) -> Dict[str, str]:
    """Rule id -> the first rule of its study that moves with it day by day (correlation of ALIKE or more). Versions of one idea
    that differ in a stop or an exit land together, so a list of ideas does not show the same one forty times."""
    if not keep:
        return {}
    C = pd.DataFrame({r: pd.Series(g, ix) for r, (ix, g, _, _) in keep.items()}).corr(min_periods=SHORT)
    first, out = [], {}
    for r in keep:
        best = max(((C.at[r, f], f) for f in first if C.at[r, f] >= ALIKE), default=None, key=lambda x: x[0])
        out[r] = best[1] if best else r
        if not best:
            first.append(r)
    return out


def _curve(ix, g, held, hold) -> dict:
    def line(day):                                          # $1 at the close of the first day
        return [float(f"{v:.5g}") for v in np.concatenate([[1.0], np.cumprod(1 + day[1:])])]
    return {"from": f"{ix[0]:%Y-%m-%d}", "rule": line(np.concatenate([[0.0], g[1:]])), "hold": line(hold), "held": [round(float(x), 3) for x in held]}


def compute(sid: str, published: bool = True) -> dict:
    """{"rows", "spans": SPY and QQQ for the small pictures, "curves": growth of $1 per rule} of one study."""
    from .web import data_end
    study = db.study(sid)
    if not study:
        return {"rows": [], "spans": {}, "curves": {}}
    end, mem, keep, spans = data_end(study), {}, {}, {}

    def closes(s: str) -> Optional[pd.Series]:
        if s not in mem:
            try:
                mem[s] = prices.for_study(study, s, end).close.astype(float)
            except Exception as e:                          # noqa: BLE001 - one stock without prices must not hide the rest
                logger.warning("score %s %s: %s", sid, s, e)
                mem[s] = None
        return mem[s]

    def index(s: str) -> Optional[pd.Series]:
        try:
            return prices.daily(s, "total", end=end).close.astype(float)
        except Exception as e:                              # noqa: BLE001
            logger.warning("score %s: no %s prices (%s)", sid, s, e)
            return None
    spy, qqq, out = index("SPY"), index("QQQ"), []
    for r in study["rules"]:
        d = db.rule(sid, r["id"])
        out.append(one(study, r, d["trades"], d["position"], closes, spy, published, qqq, keep))
    fam = families(keep)
    for r in out:
        r["family"] = fam.get(r["rule"], r["rule"])
        k = f"{r['from']}|{r['to']}"
        if r["spark"] and k not in spans:
            b = spy[r["from"]:r["to"]]
            q = qqq.reindex(b.index).ffill() if qqq is not None and qqq.index[0] <= b.index[0] else None
            spans[k] = {"spy": spark(b.pct_change().fillna(0).to_numpy()), "qqq": spark(q.pct_change().fillna(0).to_numpy()) if q is not None else None}
    own = {r["rule"]: r["cagr"] for r in out if r["off"]}    # the study published another number than its trades give: the chart says so
    return {"rows": out, "spans": spans, "curves": {k: {**_curve(*v), **({"own": own[k]} if k in own else {})} for k, v in keep.items()}}


def study_rows(sid: str, published: bool = True) -> List[dict]:
    return compute(sid, published)["rows"]


def _file(sid: str, kind: str = ""):
    return db.home() / "score" / f"{sid}{kind}.json"


def _read(fp) -> dict:
    try:
        return json.loads(fp.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def _saved(s: dict, kind: str = "") -> dict:
    """A study's numbers from the saved file, worked out again when the study or this module changed. Call with _LOCK held."""
    at, d = [VERSION, s["version"]], _read(_file(s["id"], kind))
    if d.get("at") == at:
        return d
    new = compute(s["id"])
    rows_, curves_ = {"at": at, "rows": new["rows"], "spans": new["spans"]}, {"at": at, "curves": new["curves"]}
    if any(r["cagr"] is not None or (r["days"] or SHORT) < SHORT for r in rows_["rows"]):       # without any price: try again next time
        _file(s["id"]).parent.mkdir(parents=True, exist_ok=True)
        for k, x in ((".curves", curves_), ("", rows_)):
            _file(s["id"], k).write_text(json.dumps(x, allow_nan=False, separators=(",", ":")), encoding="utf-8")
    return curves_ if kind else rows_


def curves(sid: str) -> Dict[str, dict]:
    """Growth of $1 of every rule of a study on SPY's trading days: {rule id: {from, rule, hold, held}}. The dates are those of market()."""
    s = next((s for s in db.studies() if s["id"] == sid), None)
    if not s:
        return {}
    key = (str(db.home()), sid, VERSION, s["version"])
    with _LOCK:
        if _CURVES.get("key") != key:                       # the last study asked for stays in memory: its file can be megabytes
            d = _saved(s, ".curves")
            _CURVES.update({"key": key if _file(sid, ".curves").exists() else None, "curves": d["curves"]})
        return _CURVES["curves"]


def market() -> dict:
    """SPY and QQQ with dividends, one row a trading day, up to the last day any study uses."""
    from .web import data_end
    ends = [e for e in (data_end(db.study(s["id"])) for s in db.studies()) if e]
    try:
        spy = prices.daily("SPY", "total", end=max(ends)).close.astype(float)
    except Exception as e:                                  # noqa: BLE001 - no study yet, or no prices: the page leaves the lines out
        logger.warning("no SPY prices (%s)", e)
        return {"dates": [], "spy": [], "qqq": []}
    try:
        qqq = prices.daily("QQQ", "total", end=max(ends)).close.astype(float).reindex(spy.index).ffill()
    except Exception as e:                                  # noqa: BLE001 - the chart still works with SPY alone
        logger.warning("no QQQ prices (%s)", e)
        qqq = spy * np.nan

    def col(s):
        return [None if v != v else float(f"{v:.6g}") for v in s]
    return {"dates": [f"{d:%Y-%m-%d}" for d in spy.index], "spy": col(spy), "qqq": col(qqq)}


def rows() -> Dict[str, list]:
    """All rules of all studies. Slow only for a study that is new or changed."""
    out, spans = [], {}
    with _LOCK:
        for s in db.studies():
            d = _saved(s)
            said = {r["id"]: why(r) for r in db.study(s["id"])["rules"]}      # words, not prices: never from the saved file
            out += [{**r, "title": s["title"], "why": said.get(r["rule"])} for r in d["rows"]]
            spans.update(d["spans"])
    return {"rows": out, "spans": spans, **totals(out)}


def totals(rs: List[dict]) -> dict:
    ok = [r for r in rs if r["cagr"] is not None and r["spy"] is not None]
    won = [r for r in ok if r["cagr"] > r["spy"]]
    return {"n": len(rs), "compared": len(ok), "beat_spy": len(won), "beat_both": sum(r["hold"] is not None and r["cagr"] > r["hold"] for r in won),
            "beat_unjudged": sum(not r["judged"] for r in won), "beat_borrowed": sum((r["held"] or 0) > 1.05 for r in won),
            "judged": sum(r["judged"] for r in rs), "passed": sum((r["verdict"] or "") == "PASS" for r in rs)}
