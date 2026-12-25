"""Small, careful backtest for new studies. A study script describes its rules; this does the fills, costs, statistics and the export.

    from study_review.backtest import Study, ema, adr
    s = Study("qqq_dip", "QQQ dip under its 10 EMA", idea="...", symbols=["QQQ"], start="2005-01-01", judge_from="2016-01-01")
    s.rule("R1", "Dip and bounce", buy_text="close 1.6 ADR under the 10 EMA", sell_text="close back at the 10 EMA",
           buy=lambda b: b.close < ema(b.close, 10) * (1 - 1.6 * adr(b)), sell=lambda b: b.close >= ema(b.close, 10))
    s.save()

What it fixes in place, so every study is judged the same way:
- a signal uses the day's close; the buy or sell happens at the NEXT day's open (fill="close" buys at that same close, which is optimistic)
- every rule is recomputed on shortened price tables; if a past signal changes, it used future prices and the study stops
- one position at a time in each stock, long only, the same money in every trade
- a stop is set when buying, from what was known then; it fills at the stop, or at the open when the day opens below it
- a rule is judged only on the days from judge_from on; everything earlier is for choosing rules
- PASS needs 30 trades, a Sharpe of 0.7 and at least buy and hold's, and timing better than the same holding pattern
  shifted to random dates (p below 0.05 divided by the number of rules tried)
"""
from __future__ import annotations

import json
import re
from typing import Callable, Dict, List, Optional, Sequence

import numpy as np
import pandas as pd

from . import db, prices


# ---------------------------------------------------------------- indicators (each uses only the past)
def ema(x: pd.Series, n: int) -> pd.Series:
    return x.ewm(span=n, adjust=False).mean()


def sma(x: pd.Series, n: int) -> pd.Series:
    return x.rolling(n).mean()


def adr(b: pd.DataFrame, n: int = 20) -> pd.Series:
    """Average daily range as a fraction of price: 0.02 = 2%."""
    return (b.high / b.low - 1).rolling(n).mean()


def atr(b: pd.DataFrame, n: int = 14) -> pd.Series:
    p = b.close.shift()
    return pd.concat([b.high - b.low, (b.high - p).abs(), (b.low - p).abs()], axis=1).max(axis=1).ewm(alpha=1 / n, adjust=False).mean()


def rsi(x: pd.Series, n: int = 14) -> pd.Series:
    d = x.diff()
    up, dn = d.clip(lower=0).ewm(alpha=1 / n, adjust=False).mean(), (-d.clip(upper=0)).ewm(alpha=1 / n, adjust=False).mean()
    return 100 - 100 / (1 + up / dn)


def bands(x: pd.Series, n: int = 20, k: float = 2.0):
    """Bollinger Bands: lower, middle, upper."""
    m, s = x.rolling(n).mean(), x.rolling(n).std(ddof=0)
    return m - k * s, m, m + k * s


def crossed_above(a: pd.Series, b) -> pd.Series:
    b = b if isinstance(b, pd.Series) else pd.Series(b, a.index)
    return (a > b) & (a.shift() <= b.shift())


def _r(x, n=4):
    return None if x is None or not np.isfinite(x) else round(float(x), n)


def _sharpe(x: np.ndarray) -> float:
    return float(x.mean() / x.std() * 252 ** .5) if len(x) > 1 and x.std() > 0 else 0.0


class Study:
    def __init__(self, id: str, title: str, *, idea: str, symbols: Sequence[str], start: str, judge_from: str, end: Optional[str] = None,
                 costs: float = 0.10, adjust: str = "total", chart_lines: Sequence[str] = (), adr_days: Optional[int] = None, max_warmup: int = 250):
        if not re.fullmatch(r"[a-z0-9_]{3,60}", id):
            raise ValueError("a study id is 3 to 60 small letters, digits and underscores")
        if not start < judge_from:
            raise ValueError("judge_from must come after start: rules are chosen on the earlier part and judged on the later part")
        self.id, self.symbols, self.start, self.judge, self.cost, self.adjust = id, list(dict.fromkeys(symbols)), start, judge_from, costs / 100, adjust
        self.bars: Dict[str, pd.DataFrame] = {}
        for s in self.symbols:
            b = prices.daily(s, adjust, end=end)[prices.COLS].astype(float)
            b.index = pd.DatetimeIndex(b.index)
            i = int(b.index.searchsorted(pd.Timestamp(start)))
            self.bars[s] = b.iloc[max(0, i - max_warmup):]
        last = max(b.index[-1] for b in self.bars.values())
        if pd.Timestamp(judge_from) >= last:
            raise ValueError(f"judge_from is after the last price ({last:%Y-%m-%d})")
        jd = min(d for b in self.bars.values() for d in b.index if d >= pd.Timestamp(judge_from))
        bd = max((d for b in self.bars.values() for d in b.index if d < jd), default=jd)
        self.doc = dict(id=id, title=title, idea=idea, date=f"{pd.Timestamp.now():%Y-%m-%d}", symbols=self.symbols, timeframe="1d", price_adjust=adjust,
                        price_source=prices.SOURCES[prices.source()]["label"], chart_lines=list(chart_lines), costs=f"{costs:g}% a round trip", fills="signal at the close, filled at the next day's open",
                        periods=[dict(name="build", start=start, end=f"{bd:%Y-%m-%d}", note="used to choose rules"), dict(name="judged", start=f"{jd:%Y-%m-%d}", end=f"{last:%Y-%m-%d}", note="never looked at while choosing")])
        self.doc["last_close"] = {s: [f"{b.index[-1]:%Y-%m-%d}", _r(b.close.iloc[-1])] for s, b in self.bars.items()}
        if adr_days:
            self.doc["adr_days"] = adr_days
        self.rules: List[dict] = []

    def _no_peeking(self, name: str, fns: dict) -> None:
        """A signal on day t must be the same when the prices after t do not exist yet."""
        for sym, b in self.bars.items():
            first = min(max(60, int(b.index.searchsorted(pd.Timestamp(self.start)))), len(b) - 1)
            full = {k: f(b) for k, f in fns.items()}
            on = np.flatnonzero(full["buy"].fillna(False).to_numpy(bool))
            rng = np.random.default_rng(3)
            days = {*rng.integers(first, len(b), 12).tolist(), *(rng.choice(on, min(12, len(on)), replace=False).tolist() if len(on) else [])}
            for t in sorted(days):
                cut = b.iloc[:t + 1]
                for k, f in fns.items():
                    was, now = full[k].iloc[t], f(cut).iloc[-1]
                    same = bool(was == was and was) == bool(now == now and now) if k in ("buy", "sell") else (was != was and now != now) or abs(was - now) <= 1e-6 * max(1.0, abs(was))
                    if not same:
                        raise ValueError(f"{name}: the {k} rule uses future prices. On {b.index[t]:%Y-%m-%d} ({sym}) it says {was} with later days known and {now} without them")

    def _one(self, b, buy, sell, stop, max_days, fill, values):
        """Trades of one rule in one stock, and the day-by-day return of holding it."""
        o, h, l, c = (b[k].to_numpy() for k in ("open", "high", "low", "close"))
        n, first = len(b), int(b.index.searchsorted(pd.Timestamp(self.start)))
        B, S = (pd.Series(x, b.index).fillna(False).astype(bool).to_numpy() for x in (buy(b), sell(b) if sell else False))
        stops = stop(b).to_numpy() if stop else None
        vals = {k: (v(b) if callable(v) else v).to_numpy() for k, v in (values or {}).items()}
        at = lambda i: {k: _r(v[i], 3) for k, v in vals.items()}  # noqa: E731
        day, held, trades, i = np.zeros(n), np.zeros(n), [], first
        while i < n:
            if not B[i] or (fill == "open" and i + 1 >= n):
                i += 1
                continue
            e = i if fill == "close" else i + 1
            px = c[i] if fill == "close" else o[e]
            st = None if stops is None or not np.isfinite(stops[i]) or stops[i] >= px else float(stops[i])
            x = why = how = out = None
            for j in range(e, n):
                if st is not None and (j > e or fill == "open") and l[j] <= st:
                    x, out, how, why = j, min(st, o[j]), "stop", "stop hit" + (" (opened below it)" if o[j] < st else "")
                    break
                due = S[j] and j > i
                if due or (max_days and j - e + 1 >= max_days):
                    why, how = (None, "signal") if due else (f"{max_days} trading days are up", "time")
                    if fill == "close":
                        x, out = j, c[j]
                    elif j + 1 < n:
                        x, out = j + 1, o[j + 1]
                    break
            done = x is not None
            if not done:
                x, out, how, why = n - 1, c[-1], "open", "still open at the last price"
            mark = px
            for j in range(e, x + 1):
                p = out if j == x else c[j]
                day[j] += p / mark - 1
                mark = p
            # days counted for the luck test, on the same clock as the fills: open to open, or close to close
            if fill == "open":
                held[e:x if how in ("signal", "time") else x + 1] = 1.0
            else:
                held[e + 1:x + 1] = 1.0
            day[e] -= self.cost / 2
            day[x] -= self.cost / 2 if done else 0
            inside_l, inside_h = l[e:x] if e < x else l[:0], h[e:x] if e < x else h[:0]
            lo, hi = min([px, out, *inside_l]), max([px, out, *inside_h])
            trades.append(dict(entry_date=f"{b.index[e]:%Y-%m-%d}", entry_price=_r(px), entry_values=at(i), stop_price=_r(st) if st else None, size=1.0, side="long",
                               exit_date=f"{b.index[x]:%Y-%m-%d}" if done else None, exit_price=_r(out), exit_kind=how, exit_why=why, exit_values=at(max(e, x - 1) if how == "signal" and fill == "open" else x),
                               net_return=_r(out / px - 1 - (self.cost if done else self.cost / 2), 5), worst_dip=_r(lo / px - 1), best_gain=_r(hi / px - 1), days=int(x - e),
                               period="judged" if b.index[e] >= pd.Timestamp(self.judge) else "build"))
            i = max(x, i + 1) if how != "stop" else x + (0 if x > i else 1)
            if done and fill == "open" and how != "stop":
                i = x                                   # the sale was at x's open: a signal at x's close can buy again
            if not done:
                break
        return trades, day, held

    def rule(self, id: str, name: str, *, buy_text: str, sell_text: str, buy: Callable, sell: Optional[Callable] = None, stop: Optional[Callable] = None,
             stop_text: str = "none", max_days: Optional[int] = None, fill: str = "open", values: Optional[dict] = None, levels: Optional[dict] = None, explore: bool = False) -> dict:
        """buy / sell: function of the price table -> True on signal days. stop: function -> stop price on each day (read on the signal day).
        values: {"label": function} numbers to show with each trade. levels: {"buy": [[10, -1.6]], "sell": [[10, 0]]} draws an ADR band around that EMA.
        explore=True: shown on the page but never judged (rules you only looked at)."""
        if fill not in ("open", "close"):
            raise ValueError("fill is 'open' or 'close'")
        if sell is None and stop is None and not max_days:
            raise ValueError("a rule needs a way out: sell, stop or max_days")
        if stop is not None and stop_text == "none":
            raise ValueError("describe the stop in stop_text")
        if any(r["id"] == id for r in self.rules):
            raise ValueError(f"rule id {id!r} is used twice")
        self._no_peeking(name, {k: f for k, f in (("buy", buy), ("sell", sell), ("stop", stop)) if f})
        trades, days, holds, base, clock = [], [], [], [], []
        for s, b in self.bars.items():
            t, d, h = self._one(b, buy, sell, stop, max_days, fill, values)
            for x in t:
                x.update(symbol=s, entry_why=buy_text, exit_why=x["exit_why"] or sell_text)
            trades += t
            j = b.index >= pd.Timestamp(self.judge)
            days.append(pd.Series(d[j], b.index[j])); holds.append(pd.Series(h[j], b.index[j])); base.append(b.close.pct_change()[j].fillna(0))
            clock.append((b.open.shift(-1) / b.open - 1 if fill == "open" else b.close.pct_change())[j].fillna(0))
        D, H, R, K = (pd.concat(x, axis=1).fillna(0).to_numpy() for x in (days, holds, base, clock))
        K = K - K.mean(axis=0)
        got, hold = D.mean(axis=1), R.mean(axis=1)
        T = [t["net_return"] for t in trades if t["period"] == "judged"]
        r = dict(id=id, name=name, round=1, status="exploration" if explore else "judged", verdict=None, buy_text=buy_text, sell_text=sell_text, stop_text=stop_text, position=None, trades=sorted(trades, key=lambda t: (t["entry_date"], t["symbol"])))
        if levels:
            r["levels"] = {"buy": levels.get("buy", []), "sell": levels.get("sell", [])}
        if fill == "close":
            r["buy_text"] += " (bought at that same close)"
        if not explore:
            q, n = np.cumprod(1 + got), len(got)
            ex = float(H.mean())
            edge = float((H * K).mean())
            rng, k = np.random.default_rng(7), 2000
            sh = np.array([float((np.roll(H, int(g), axis=0) * K).mean()) for g in rng.integers(20, max(21, n - 20), k)]) if n > 60 else np.array([edge])
            r["stats"] = dict(n=len(T), mean=_r(np.mean(T), 5) if T else None, win=_r(np.mean(np.array(T) > 0)) if T else None, cagr=_r(max(q[-1], 1e-9) ** (252 / n) - 1), sharpe=_r(_sharpe(got), 3),
                              dd=_r(float((q / np.maximum.accumulate(np.maximum(q, 1)) - 1).min())), exposure=_r(ex), matched_cagr=_r(float(np.prod(1 + ex * hold)) ** (252 / n) - 1),
                              p=_r((1 + int((sh >= edge).sum())) / (1 + len(sh))), hold_sharpe=_r(_sharpe(hold), 3), hold_cagr=_r(float(np.prod(1 + hold)) ** (252 / n) - 1))
        self.rules.append(r)
        return r

    def judge_all(self) -> None:
        J = [r for r in self.rules if r["status"] == "judged"]
        bar = 0.05 / max(1, len(J))
        for r in J:
            s = r["stats"]
            fails = [t for bad, t in ((s["n"] < 30, f"only {s['n']} trades (30 needed)"), (s["sharpe"] < .7, f"Sharpe {s['sharpe']:.2f} (0.70 needed)"),
                                      (s["sharpe"] < s["hold_sharpe"], f"Sharpe below buy and hold's {s['hold_sharpe']:.2f}"), (s["p"] >= bar, f"timing no better than chance (p {s['p']:.3f}, below {bar:.3f} needed)")) if bad]
            r["verdict"] = "PASS" if not fails else "FAIL"
            r["finding"] = "Met every bar on days it had never seen. One good test is not proof: watch it on new days before using money." if not fails else "Did not pass: " + "; ".join(fails) + "."
        ok = [r["name"] for r in J if r["verdict"] == "PASS"]
        self.doc["verdict"] = f"{len(ok)} of {len(J)} rules PASS: {', '.join(ok)}" if ok else f"{'All ' + str(len(J)) + ' rules' if len(J) > 1 else 'The rule'} FAIL" if J else "Exploration only"

    def save(self, folder=None) -> None:
        self.judge_all()
        if not self.rules:
            raise ValueError("no rules to save")
        for s, b in self.bars.items():
            prices.save_copy(self.id, s, b)
        fp = (db.studies_dir() / self.id if folder is None else folder)
        fp.mkdir(parents=True, exist_ok=True)
        tmp = fp / "review_export.tmp"
        tmp.write_text(json.dumps(dict(format=db.FORMAT, study={**self.doc, "folder": fp.name}, rules=self.rules), separators=(",", ":"), allow_nan=False), encoding="utf-8")
        tmp.replace(fp / "review_export.json")
        for r in self.rules:
            st = r.get("stats") or {}
            print(f"{r['id']}: {r['verdict'] or 'exploration'} | {len(r['trades'])} trades ({st.get('n', 0)} judged) | average {st.get('mean') or 0:+.2%} | Sharpe {st.get('sharpe') or 0:.2f} against {st.get('hold_sharpe') or 0:.2f} | {r.get('finding', '')}")
        print(f"saved {fp / 'review_export.json'}")
