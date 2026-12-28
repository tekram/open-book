"""Small, careful backtest for new studies. A study script describes its rules; this does the fills, costs, statistics and the export.

    from study_review.backtest import Study, ema, adr
    s = Study("qqq_dip", "QQQ dip under its 10 EMA", idea="...", symbols=["QQQ"], start="2005-01-01", judge_from="2016-01-01")
    s.rule("R1", "Dip and bounce", buy_text="close 1.6 ADR under the 10 EMA", sell_text="close back at the 10 EMA",
           buy=lambda b: b.close < ema(b.close, 10) * (1 - 1.6 * adr(b)), sell=lambda b: b.close >= ema(b.close, 10))
    s.save()

Intraday: Study(..., timeframe="10m") reads 10-minute bars (5m, 15m, 30m, 1h work too). The rules then see one row a bar, a signal at
a bar's close fills at the next bar's open, and every trade is sold by the end of the day unless overnight=True.

What it fixes in place, so every study is judged the same way:
- a signal uses the day's close; the buy or sell happens at the NEXT day's open (fill="close" buys at that same close, which is optimistic)
- every rule is recomputed on shortened price tables; if a past signal changes, it used future prices and the study stops
- one position at a time in each stock, long only, the same money in every trade
- a stop is set when buying, from what was known then; it fills at the stop, or at the open when the day opens below it
- a rule is judged only on the days from judge_from on; everything earlier is for choosing rules
- PASS is decided by standard.py: enough trades, a Sharpe of 0.7, better than holding SPY and than holding the same stocks, and
  timing better than the same holding pattern shifted to random dates (p below 0.05 divided by the number of versions tried)
- every version that was ever saved is kept in tries.json next to the study. A version first tried after the judged days had
  been seen can be a LEAD at best: it needs new days
"""
from __future__ import annotations

import hashlib
import json
import re
from typing import Callable, Dict, List, Optional, Sequence

import numpy as np
import pandas as pd

from . import db, prices, standard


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


def vwap(b: pd.DataFrame) -> pd.Series:
    """Average price paid since the open, weighted by volume. Intraday bars only."""
    from .web import vwap as f
    return f(b)


def crossed_above(a: pd.Series, b) -> pd.Series:
    b = b if isinstance(b, pd.Series) else pd.Series(b, a.index)
    return (a > b) & (a.shift() <= b.shift())


SHORT = 60          # judged days an intraday rule needs before it can pass or get a yearly number


def _r(x, n=4):
    return None if x is None or not np.isfinite(x) else round(float(x), n)


def _sharpe(x: np.ndarray) -> float:
    return float(x.mean() / x.std() * 252 ** .5) if len(x) > 1 and x.std() > 0 else 0.0


class Study:
    def __init__(self, id: str, title: str, *, idea: str, symbols: Sequence[str], start: str, judge_from: str, end: Optional[str] = None,
                 costs: float = 0.10, adjust: str = "total", chart_lines: Sequence[str] = (), adr_days: Optional[int] = None, max_warmup: int = 250,
                 timeframe: str = "1d", overnight: bool = False):
        self.minutes = db.minutes({"timeframe": timeframe})
        if self.minutes is None and timeframe != "1d":
            raise ValueError("timeframe is '1d' for daily bars, or bars such as '10m' or '1h'")
        self.flat = bool(self.minutes) and not overnight        # every trade is sold by the end of its day
        if not re.fullmatch(r"[a-z0-9_]{3,60}", id):
            raise ValueError("a study id is 3 to 60 small letters, digits and underscores")
        if not start < judge_from:
            raise ValueError("judge_from must come after start: rules are chosen on the earlier part and judged on the later part")
        self.id, self.symbols, self.start, self.judge, self.cost, self.adjust = id, list(dict.fromkeys(symbols)), start, judge_from, costs / 100, adjust
        self.bars: Dict[str, pd.DataFrame] = {}
        for s in self.symbols:
            b = (prices.intraday(s, self.minutes, end=end) if self.minutes else prices.daily(s, adjust, end=end))[prices.COLS].astype(float)
            b.index = pd.DatetimeIndex(b.index)
            now = pd.Timestamp.now("America/New_York").tz_localize(None)
            if self.minutes and now < now.normalize() + pd.Timedelta(hours=16):
                b = b[b.index < now.normalize()]                # a day that is still going on is not a day yet
            i = int(b.index.searchsorted(pd.Timestamp(start)))
            self.bars[s] = b.iloc[max(0, i - max_warmup):]
        last = max(b.index[-1] for b in self.bars.values())
        if pd.Timestamp(judge_from) >= last:
            raise ValueError(f"judge_from is after the last price ({last:%Y-%m-%d})")
        jd = min(d for b in self.bars.values() for d in b.index if d >= pd.Timestamp(judge_from))
        bd = max((d for b in self.bars.values() for d in b.index if d < jd), default=jd)
        self.doc = dict(id=id, title=title, idea=idea, date=f"{pd.Timestamp.now():%Y-%m-%d}", symbols=self.symbols, timeframe=timeframe, price_adjust="split" if self.minutes else adjust,
                        price_source=prices.SOURCES[prices.source()]["label"], chart_lines=list(chart_lines), costs=f"{costs:g}% a round trip", fills="signal at the close, filled at the next day's open" if not self.minutes else "signal at a bar's close, filled at the next bar's open" + (", sold by the end of the day" if self.flat else ""),
                        periods=[dict(name="build", start=start, end=f"{bd:%Y-%m-%d}", note="used to choose rules"), dict(name="judged", start=f"{jd:%Y-%m-%d}", end=f"{last:%Y-%m-%d}", note="never looked at while choosing")])
        self.doc["last_close"] = {s: [f"{b.index[-1]:%Y-%m-%d}", _r(b.close.iloc[-1])] for s, b in self.bars.items()}
        if adr_days:
            self.doc["adr_days"] = adr_days
        self.rules: List[dict] = []
        self._paper: Dict[str, dict] = {}
        self.std = standard.load()
        self.spy = None
        try:
            c = self.bars["SPY"].close if "SPY" in self.bars and not self.minutes else prices.daily("SPY", adjust, end=end).close.astype(float)
            c.index = pd.DatetimeIndex(c.index)
            self.spy = c.pct_change()
        except Exception as ex:  # noqa: BLE001  a price source without SPY: say so in the verdict
            self.spy_error = f"{type(ex).__name__}: {str(ex)[:120]}"

    def _at(self, ts) -> str:
        return f"{ts:%Y-%m-%d %H:%M}" if self.minutes else f"{ts:%Y-%m-%d}"

    def _daily(self, x: pd.Series) -> pd.Series:
        """Bar by bar returns -> one a day."""
        return (1 + x).groupby(x.index.normalize()).prod() - 1 if self.minutes else x

    def _clock(self, b: pd.DataFrame, fill: str) -> pd.Series:
        """What holding for one bar earns, on the same clock as the fills."""
        if fill != "open":
            return b.close.pct_change()
        nxt = b.open.shift(-1)
        return (nxt.where(~self._last(b), b.close) if self.flat else nxt) / b.open - 1

    @staticmethod
    def _last(b: pd.DataFrame) -> pd.Series:
        """True on the last bar of each day."""
        d = pd.Series(b.index.normalize(), b.index)
        return d != d.shift(-1)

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

    def _one(self, b, buy, sell, stop, max_days, fill, values, marks=None):
        """Trades of one rule in one stock, and the day-by-day return of holding it."""
        o, h, l, c = (b[k].to_numpy() for k in ("open", "high", "low", "close"))
        n, first = len(b), int(b.index.searchsorted(pd.Timestamp(self.start)))
        B, S = (pd.Series(x, b.index).fillna(False).astype(bool).to_numpy() for x in (buy(b), sell(b) if sell else False))
        stops = stop(b).to_numpy() if stop else None
        vals = {k: (v(b) if callable(v) else v).to_numpy() for k, v in (values or {}).items()}
        at = lambda i: {k: _r(v[i], 3) for k, v in vals.items()}  # noqa: E731
        drawn = {k: f(b).to_numpy(float) for k, f in (marks or {}).items()}
        last, sess = self._last(b).to_numpy(), pd.factorize(b.index.normalize())[0]
        day, held, trades, i = np.zeros(n), np.zeros(n), [], first
        while i < n:
            if not B[i] or (fill == "open" and i + 1 >= n) or (self.flat and last[i]):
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
                if self.flat and last[j]:
                    x, out, how, why = j, c[j], "time", "end of the day"
                    break
                due = S[j] and j > i
                if due or (max_days and j - e + 1 >= max_days):
                    why, how = (None, "signal") if due else (f"{max_days} {'bars' if self.minutes else 'trading days'} are up", "time")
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
                held[e:x if how in ("signal", "time") and why != "end of the day" else x + 1] = 1.0
            else:
                held[e + 1:x + 1] = 1.0
            day[e] -= self.cost / 2
            day[x] -= self.cost / 2 if done else 0
            inside_l, inside_h = l[e:x] if e < x else l[:0], h[e:x] if e < x else h[:0]
            lo, hi = min([px, out, *inside_l]), max([px, out, *inside_h])
            trades.append(dict(entry_date=self._at(b.index[e]), entry_price=_r(px), entry_values=at(i), stop_price=_r(st) if st else None, size=1.0, side="long",
                               exit_date=self._at(b.index[x]) if done else None, exit_price=_r(out), exit_kind=how, exit_why=why, exit_values=at(max(e, x - 1) if how == "signal" and fill == "open" else x),
                               net_return=_r(out / px - 1 - (self.cost if done else self.cost / 2), 5), worst_dip=_r(lo / px - 1), best_gain=_r(hi / px - 1), days=int(sess[x] - sess[e]),
                               period="judged" if b.index[e] >= pd.Timestamp(self.judge) else "build"))
            if drawn:
                trades[-1]["marks"] = [[k, _r(v[i])] for k, v in drawn.items() if np.isfinite(v[i])]
            i = max(x, i + 1) if how != "stop" else x + (0 if x > i else 1)
            if done and fill == "open" and how != "stop":
                i = x                                   # the sale was at x's open: a signal at x's close can buy again
            if not done:
                break
        return trades, day, held

    def rule(self, id: str, name: str, *, buy_text: str, sell_text: str, buy: Callable, sell: Optional[Callable] = None, stop: Optional[Callable] = None,
             stop_text: str = "none", filter_text: str = "none", max_days: Optional[int] = None, fill: str = "open", values: Optional[dict] = None, levels: Optional[dict] = None, marks: Optional[dict] = None, explore: bool = False, paper_from: Optional[str] = None) -> dict:
        """buy / sell: function of the price table -> True on signal days. stop: function -> stop price on each day (read on the signal day).
        values: {"label": function} numbers to show with each trade. levels: {"buy": [[10, -1.6]], "sell": [[10, 0]]} draws an ADR band around that EMA.
        marks: {"Support": function -> price} lines drawn on the chart when a trade is open, read on the signal day.
        filter_text: what the whole market must do before the rule buys ("QQQ above its rising 21 EMA"). It only describes: the condition itself belongs in buy.
        explore=True: shown on the page but never judged (rules you only looked at).
        max_days counts bars in an intraday study.
        paper_from="YYYY-MM-DD": from that day on the rule also runs as a paper test, on prices that did not exist when it was frozen."""
        if fill not in ("open", "close"):
            raise ValueError("fill is 'open' or 'close'")
        if sell is None and stop is None and not max_days:
            raise ValueError("a rule needs a way out: sell, stop or max_days")
        if stop is not None and stop_text == "none":
            raise ValueError("describe the stop in stop_text")
        if any(r["id"] == id for r in self.rules):
            raise ValueError(f"rule id {id!r} is used twice")
        self._no_peeking(name, {k: f for k, f in (("buy", buy), ("sell", sell), ("stop", stop)) if f} | {f"line {k!r}": f for k, f in (marks or {}).items()})
        trades, days, holds, base, clock = [], [], [], [], []
        for s, b in self.bars.items():
            t, d, h = self._one(b, buy, sell, stop, max_days, fill, values, marks)
            for x in t:
                x.update(symbol=s, entry_why=buy_text, exit_why=x["exit_why"] or sell_text)
            trades += t
            j = b.index >= pd.Timestamp(self.judge)
            days.append(pd.Series(d[j], b.index[j])); holds.append(pd.Series(h[j], b.index[j])); base.append(b.close.pct_change()[j].fillna(0))
            clock.append(self._clock(b, fill)[j].fillna(0))
        days, base = [self._daily(x) for x in days], [self._daily(x) for x in base]
        step = 1 if not self.minutes else -(-390 // self.minutes)       # the luck test moves the holding pattern by whole days
        D, H, R, K = (pd.concat(x, axis=1).fillna(0).to_numpy() for x in (days, holds, base, clock))
        K = K - K.mean(axis=0)
        got, hold = D.mean(axis=1), R.mean(axis=1)
        T = [t["net_return"] for t in trades if t["period"] == "judged"]
        r = dict(id=id, name=name, round=1, status="exploration" if explore else "judged", verdict=None, buy_text=buy_text, sell_text=sell_text, stop_text=stop_text, filter_text=filter_text, position=None, trades=sorted(trades, key=lambda t: (t["entry_date"], t["symbol"])))
        if levels:
            r["levels"] = {"buy": levels.get("buy", []), "sell": levels.get("sell", [])}
        if fill == "close":
            r["buy_text"] += " (bought at that same close)"
        if not explore:
            q, n = np.cumprod(1 + got), len(got)
            ex = float(H.mean())
            edge = float((H * K).mean())
            days_ = pd.concat(days, axis=1).index
            spy = None if self.spy is None or self.spy.index[-1] < days_[-1] or self.spy.index[0] >= days_[0] else self.spy.reindex(days_).fillna(0).to_numpy()
            rng, k = np.random.default_rng(7), 2000
            sh = np.array([float((np.roll(H, int(g) * step, axis=0) * K).mean()) for g in rng.integers(20, max(21, n - 20), k)]) if n > 60 else np.array([edge])
            r["stats"] = dict(n=len(T), mean=_r(np.mean(T), 5) if T else None, win=_r(np.mean(np.array(T) > 0)) if T else None, cagr=_r(max(q[-1], 1e-9) ** (252 / n) - 1), sharpe=_r(_sharpe(got), 3),
                              dd=_r(float((q / np.maximum.accumulate(np.maximum(q, 1)) - 1).min())), exposure=_r(ex), matched_cagr=_r(float(np.prod(1 + ex * hold)) ** (252 / n) - 1),
                              p=_r((1 + int((sh >= edge).sum())) / (1 + len(sh))), hold_sharpe=_r(_sharpe(hold), 3), hold_cagr=_r(float(np.prod(1 + hold)) ** (252 / n) - 1),
                              spy_sharpe=None if spy is None else _r(_sharpe(spy), 3), spy_cagr=None if spy is None else _r(float(np.prod(1 + spy)) ** (252 / n) - 1))
            if self.minutes and n < SHORT:                              # a few weeks of minute bars: count trades, claim nothing about a year
                r["stats"].update({k: None for k in ("cagr", "sharpe", "matched_cagr", "hold_sharpe", "hold_cagr", "spy_sharpe", "spy_cagr", "p")}, judged_days=n)
        if paper_from:
            self._paper[id] = self._forward(paper_from, r, buy, sell, stop, max_days, fill)
        self.rules.append(r)
        return r

    def _forward(self, since, r, buy, sell, stop, max_days, fill) -> dict:
        """The rule again, but with no buy signal before `since`: trades and account of the paper test alone."""
        day0, trades, days = pd.Timestamp(since), [], []
        for s, b in self.bars.items():
            t, d, _ = self._one(b, lambda x: buy(x).fillna(False).astype(bool) & (x.index >= day0), sell, stop, max_days, fill, None)
            trades += t
            days.append(self._daily(pd.Series(d, b.index)[b.index >= day0]))
        got = pd.concat(days, axis=1).fillna(0).mean(axis=1)
        spy = None if self.spy is None or not len(got) or self.spy.index[-1] < got.index[-1] else self.spy.reindex(got.index).fillna(0)
        done = [t["net_return"] for t in trades if t["exit_date"]]
        n_open = len(trades) - len(done)
        return dict(name=r["name"], url=f"#/{self.id}/{r['id']}", note=self.doc["title"], since=f"{day0:%Y-%m-%d}", updated=max(f"{b.index[-1]:%Y-%m-%d}" for b in self.bars.values()),
                    ret=_r((1 + got).prod() - 1) if len(got) else None, bench=None if spy is None else _r((1 + spy).prod() - 1), bench_name="SPY",
                    closed=len(done), need=self.std["min_trades"], open=n_open, won=_r(np.mean(np.array(done) > 0)) if done else None, avg=_r(np.mean(done), 5) if done else None, rule=r["id"])

    def _save_paper(self, fp) -> None:
        """A paper test starts on days nobody has seen, and its rule may not change afterwards."""
        if not self._paper and not fp.exists():
            return
        try:
            old = {t["rule"]: t for t in json.loads(fp.read_text(encoding="utf-8"))["tests"]} if fp.exists() else {}
        except (ValueError, KeyError, TypeError) as ex:
            raise ValueError(f"{fp} is damaged, so the paper tests cannot go on: {ex}") from ex
        last, rules, out = max(b.index[-1] for b in self.bars.values()), {r["id"]: r for r in self.rules}, []
        for rid, t in self._paper.items():
            was = old.get(rid)
            if was is None:
                if pd.Timestamp(t["since"]) <= last:
                    raise ValueError(f"{rid}: a paper test starts on days nobody has seen. The last price is from {last:%Y-%m-%d}, so paper_from must be later")
                t["frozen"] = dict(until=f"{last:%Y-%m-%d}", mark=self._mark(rules[rid], f"{last:%Y-%m-%d}"), symbols=self.symbols)
            else:
                if was["since"] != t["since"]:
                    raise ValueError(f"{rid}: this paper test began on {was['since']}. Do not move it; give a new rule its own id")
                t["frozen"] = was["frozen"]
            z = t["frozen"]
            changed = bool(was) and (z["symbols"] != self.symbols or self._mark(rules[rid], z["until"]) != z["mark"])       # clears again when the frozen rule is back
            t["status"], t["status_label"] = (("changed", "Rule or prices changed") if changed else ("waiting", "No trade yet") if not t["closed"] and not t["open"]
                                              else ("ready", "Ready to judge") if t["closed"] >= t["need"] else ("running", "Running"))
            out.append(t)
        out += [{**t, "status": "stopped", "status_label": "Stopped"} for rid, t in old.items() if rid not in self._paper]        # never dropped in silence
        tmp = fp.with_suffix(".tmp")
        tmp.write_text(json.dumps(dict(format="paper-tests/1", tests=out), indent=1, allow_nan=False), encoding="utf-8")
        tmp.replace(fp)

    @staticmethod
    def _mark(r: dict, until: str) -> str:
        """Fingerprint of a version: its symbols and dates of every trade finished by `until`. New prices do not change it; a changed rule does."""
        t = sorted((x["symbol"], x["entry_date"], x["exit_date"]) for x in r["trades"] if x["exit_date"] and x["exit_date"][:10] <= until)
        return hashlib.sha256(json.dumps(t).encode()).hexdigest()[:16]

    def _count_tries(self, fp) -> None:
        """Adds this run's versions to tries.json and marks the ones that came after the judged days had been seen."""
        try:
            self.tries = json.loads(fp.read_text(encoding="utf-8")) if fp.exists() else []
        except ValueError as ex:
            raise ValueError(f"{fp} is damaged, so the versions tried cannot be counted: {ex}") from ex
        seen = max((t["until"] for t in self.tries), default="")
        until = max(p["end"] for p in self.doc["periods"])
        judged = next(p["start"] for p in self.doc["periods"] if p["name"] == "judged")
        for r in self.rules:
            old = next((t for t in self.tries if t["symbols"] == self.symbols and t["mark"] == self._mark(r, t["until"])), None)
            if old is None:
                old = dict(rule=r["id"], name=r["name"], first=f"{pd.Timestamp.now():%Y-%m-%d}", until=until, symbols=self.symbols, mark=self._mark(r, until), late=judged <= seen)
                self.tries.append(old)
            r["late"] = bool(old["late"]) and judged <= old["until"]
        self.doc["tries"] = len(self.tries)

    def judge_all(self) -> None:
        J, S = [r for r in self.rules if r["status"] == "judged"], self.std
        n_tries = max(len(J), len(getattr(self, "tries", []))) if S["count_tries"] else 1
        bar = S["luck"] / max(1, n_tries)

        def beats(how, s, who, label):
            if how == "off":
                return []
            if s.get(who + "_sharpe") is None:
                return [f"{label} could not be compared ({getattr(self, 'spy_error', 'its prices do not cover the judged days')})"]
            out = [f"Sharpe {s['sharpe']:.2f} against {s[who + '_sharpe']:.2f} for {label}"] if how in ("risk", "both") and s["sharpe"] <= s[who + "_sharpe"] else []
            return out + ([f"{s['cagr']:.1%} a year against {s[who + '_cagr']:.1%} for {label}"] if how in ("return", "both") and s["cagr"] <= s[who + "_cagr"] else [])
        for r in J:
            s = r["stats"]
            if s.get("judged_days"):
                r["verdict"] = "FAIL"
                r["finding"] = f"Did not pass: only {s['judged_days']} judged days ({SHORT} needed)" + (f"; only {s['n']} trades ({S['min_trades']} needed)" if s["n"] < S["min_trades"] else "") + "." + (f" Average trade {s['mean']:+.2%} after costs." if s["mean"] is not None else "")
                continue
            fails = [t for bad, t in ((s["n"] < S["min_trades"], f"only {s['n']} trades ({S['min_trades']} needed)"), (s["sharpe"] < S["min_sharpe"], f"Sharpe {s['sharpe']:.2f} ({S['min_sharpe']:.2f} needed)"),
                                      (s["p"] >= bar, f"timing no better than chance (p {s['p']:.4f}, below {bar:.4f} needed" + (f" after {n_tries} versions)" if n_tries > 1 else ")")),
                                      (S["max_drop"] and -s["dd"] > S["max_drop"], f"fell {-s['dd']:.0%} from its high ({S['max_drop']:.0%} allowed)")) if bad]
            fails += beats(S["beat_spy"], s, "spy", "holding SPY") + (beats(S["beat_hold"], s, "hold", "holding the same stocks") if self.symbols != ["SPY"] or S["beat_spy"] == "off" else [])
            late = S["new_days_only"] and r.get("late")
            r["verdict"] = "FAIL" if fails else "LEAD" if late else "PASS"
            r["finding"] = ("Did not pass: " + "; ".join(fails) + "." if fails else "Met every bar, but this version was made after the judged days had been seen. That is a lead, not proof: it needs new days." if late
                            else "Met every bar on days it had never seen. One good test is not proof: watch it on new days before using money.")
            if s.get("spy_cagr") is not None:
                r["finding"] += f" Made {s['cagr']:.1%} a year on the judged days; holding SPY made {s['spy_cagr']:.1%}."
        ok, lead = ([r["name"] for r in J if r["verdict"] == v] for v in ("PASS", "LEAD"))
        self.doc["verdict"] = (f"{len(ok)} of {len(J)} rules PASS: {', '.join(ok)}" if ok else f"LEAD, needs new days: {', '.join(lead)}" if lead else
                               f"{'All ' + str(len(J)) + ' rules' if len(J) > 1 else 'The rule'} FAIL" if J else "Exploration only")
        self.doc["standard"] = S
        own = standard.changed(S)
        if own and J:
            self.doc["verdict"] += " (own standard)"
            self.doc["standard_note"] = "Judged by a changed standard: " + ", ".join(own)

    def save(self, folder=None) -> None:
        if not self.rules:
            raise ValueError("no rules to save")
        fp = (db.studies_dir() / self.id if folder is None else folder)
        self._count_tries(fp / "tries.json")
        fp.mkdir(parents=True, exist_ok=True)
        self._save_paper(fp / "paper_tests.json")
        self.judge_all()
        for s, b in self.bars.items():
            prices.save_copy(self.id, s, b)
        fp.mkdir(parents=True, exist_ok=True)
        tmp = fp / "review_export.tmp"
        tmp.write_text(json.dumps(dict(format=db.FORMAT, study={**self.doc, "folder": fp.name}, rules=self.rules), separators=(",", ":"), allow_nan=False), encoding="utf-8")
        tmp.replace(fp / "review_export.json")
        tmp.write_text(json.dumps(self.tries, indent=1), encoding="utf-8")
        tmp.replace(fp / "tries.json")
        for r in self.rules:
            st = r.get("stats") or {}
            print(f"{r['id']}: {r['verdict'] or 'exploration'} | {len(r['trades'])} trades ({st.get('n', 0)} judged) | average {st.get('mean') or 0:+.2%} | Sharpe {st.get('sharpe') or 0:.2f} against {st.get('hold_sharpe') or 0:.2f} held and {st.get('spy_sharpe') or 0:.2f} for SPY | {r.get('finding', '')}")
        print(f"saved {fp / 'review_export.json'}")
