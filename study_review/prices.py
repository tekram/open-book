"""Prices for the charts and for new studies, from the source chosen on the Setup page.

daily(symbol, adjust, start, end) -> DataFrame open/high/low/close/volume, dates as index, oldest first.
adjust: "total" = splits and dividends, "split" = splits only. Sources that cannot say how they adjust are marked in SOURCES.
intraday(symbol, minutes, end) -> the same table with one row a bar, regular hours only, index = New York start time of the bar.
"""
from __future__ import annotations

import importlib.util
import re
import threading
import time
from pathlib import Path
from typing import Callable, Dict, Optional

import pandas as pd

from . import config, db

COLS = ["open", "high", "low", "close", "volume"]
_LOCK = threading.Lock()
_MEM: Dict[tuple, tuple] = {}
KEEP = 12 * 3600


def has_store() -> bool:
    try:
        return importlib.util.find_spec("lib.datastore.api") is not None
    except (ImportError, ValueError):
        return False


def _frame(rows, unit: Optional[str] = None) -> pd.DataFrame:
    """[[time, o, h, l, c, v], ...] -> one row a day."""
    df = pd.DataFrame(rows, columns=["t", *COLS])
    t = pd.to_datetime(df.pop("t"), unit=unit, utc=True)
    df.index = pd.DatetimeIndex(t.dt.tz_convert("America/New_York").dt.date if unit else t.dt.date)
    return df


def _yahoo(symbol: str, adjust: str) -> pd.DataFrame:
    import yfinance as yf
    df = yf.Ticker(symbol).history(period="max", interval="1d", auto_adjust=adjust == "total", actions=False)
    if df is None or not len(df):
        raise ValueError(f"Yahoo has no prices for {symbol}")
    df = df.rename(columns=str.lower)[COLS]
    df.index = pd.DatetimeIndex([d.date() for d in df.index])
    return df


def _aries(symbol: str, adjust: str) -> pd.DataFrame:
    import requests
    base = "https://api.aries.com"
    r = requests.post(f"{base}/v1/oauth2/token", timeout=20, json={"grant_type": "client_credentials", "client_id": config.key("ARIES_CLIENT_ID"), "client_secret": config.key("ARIES_CLIENT_SECRET")})
    if r.status_code != 200:
        raise ValueError(f"Aries refused the sign-in (HTTP {r.status_code}). Check the client ID and secret.")
    now = int(time.time())
    r = requests.get(f"{base}/v1/chart/history", timeout=30, allow_redirects=False, headers={"Authorization": f"Bearer {r.json()['access_token']}"},
                     params={"symbol": symbol.replace("-", "."), "resolution": "1D", "from": now - 30 * 365 * 86400, "to": now})
    if r.status_code != 200:
        raise ValueError(f"Aries refused the price request (HTTP {r.status_code})")
    j = r.json()
    return _frame(list(zip(*[j.get(k) or [] for k in "tohlcv"])), "s")


def _public(symbol: str, adjust: str) -> pd.DataFrame:
    import requests
    base = "https://api.public.com"
    r = requests.post(f"{base}/userapiauthservice/personal/access-tokens", timeout=20, json={"validityInMinutes": 15, "secret": config.key("PUBLIC_API_SECRET")})
    if r.status_code != 200:
        raise ValueError(f"Public.com refused the sign-in (HTTP {r.status_code}). Check the secret key.")
    r = requests.get(f"{base}/userapigateway/historicdata/EQUITY/{symbol}/ALL/ONE_DAY", timeout=30, allow_redirects=False,
                     params={"tradingSessionToggle": "REGULAR_HOURS"}, headers={"Authorization": f"Bearer {r.json()['accessToken']}"})
    if r.status_code != 200:
        raise ValueError(f"Public.com refused the price request (HTTP {r.status_code})")
    rows = [[b["timestamp"], *(b.get(k) for k in COLS)] for b in (r.json().get("regularMarket") or {}).get("bars") or []]
    unit = None if not rows or isinstance(rows[0][0], str) and not rows[0][0].isdigit() else "ms" if float(rows[0][0]) > 1e11 else "s"
    return _frame([[float(x[0]) if unit else x[0], *x[1:]] for x in rows], unit)


def csv_dir() -> Path:
    return Path(config.load()["csv_dir"] or db.home() / "prices")


def _csv(symbol: str, adjust: str) -> pd.DataFrame:
    fp = csv_dir() / f"{symbol}.csv"
    if not fp.exists():
        raise ValueError(f"no file {fp}")
    df = pd.read_csv(fp)
    df.columns = [str(c).strip().lower() for c in df.columns]
    miss = [c for c in ("date", *COLS[:4]) if c not in df.columns]
    if miss:
        raise ValueError(f"{fp.name} has no column named {', '.join(miss)}")
    if "volume" not in df:
        df["volume"] = 0
    df.index = pd.DatetimeIndex(pd.to_datetime(df["date"]))
    return df[COLS]


def _store(symbol: str, adjust: str) -> pd.DataFrame:
    from lib.datastore import api
    df = api.bars(symbol, adjust=adjust).get(symbol)
    if df is None or not len(df):
        raise ValueError(f"no stored prices for {symbol}")
    return df


SOURCES: Dict[str, dict] = {
    "store": {"label": "Local price store", "help": "The price history already on this computer.", "fields": [], "get": _store},
    "yahoo": {"label": "Yahoo Finance", "help": "Free, no account, decades of history. Unofficial and for personal use: it can be slow or refuse for a while.", "fields": [], "get": _yahoo},
    "public": {"label": "Public.com", "help": "Needs a Public account and a secret key from its API settings. Public does not say whether its history is adjusted for splits.", "fields": [["PUBLIC_API_SECRET", "Secret key"]], "get": _public, "unknown_adjust": True},
    "aries": {"label": "Aries", "help": "Needs an Aries developer account. Its terms do not allow storing or passing on prices, so they are kept in memory only.", "fields": [["ARIES_CLIENT_ID", "Client ID"], ["ARIES_CLIENT_SECRET", "Client secret"]], "get": _aries, "unknown_adjust": True, "memory_only": True},
    "csv": {"label": "My own CSV files", "help": "One file per stock, such as QQQ.csv, with the columns date, open, high, low, close and, if you have it, volume.", "fields": [], "get": _csv},
}


def source() -> str:
    s = config.load()["source"]
    return s if s in SOURCES and (s != "store" or has_store()) else "store" if has_store() else "yahoo"


def clean(df: pd.DataFrame) -> pd.DataFrame:
    df = df[COLS].apply(pd.to_numeric, errors="coerce").sort_index()
    df = df[~df.index.duplicated(keep="last")].dropna(subset=COLS[:4])
    return df[(df[COLS[:4]] > 0).all(axis=1)]


def daily(symbol: str, adjust: str = "total", start: Optional[str] = None, end: Optional[str] = None, fresh: bool = False) -> pd.DataFrame:
    if not re.fullmatch(r"[A-Za-z0-9.^=\-]{1,15}", symbol or ""):
        raise ValueError(f"{symbol!r} is not a stock symbol")
    src = source()
    if src == "store":                       # adjusted as of the end date, so an old study keeps its own prices
        from lib.datastore import api
        df = api.bars(symbol, adjust=adjust, as_of=end, end=end).get(symbol) if end else _store(symbol, adjust)
        if df is None or not len(df):
            raise ValueError(f"no stored prices for {symbol}")
        return df.loc[start:] if start else df
    k = (src, symbol, adjust)
    with _LOCK:
        hit = _MEM.get(k)
        if fresh or not hit or time.time() - hit[0] > KEEP:
            df = clean(SOURCES[src]["get"](symbol, adjust))
            if not len(df):
                raise ValueError(f"{SOURCES[src]['label']} sent no prices for {symbol}")
            hit = _MEM[k] = (time.time(), df)
            while len(_MEM) > 60:
                _MEM.pop(next(iter(_MEM)))
    return hit[1].loc[start:end]


def _minute_rows(symbol: str, minutes: int) -> pd.DataFrame:
    """Raw bars of the chosen source, at most `minutes` long, indexed by New York time."""
    src, short = source(), minutes % 60 != 0
    if src == "store":
        from lib.datastore import api
        return api.intraday(symbol, "5m" if short else "1h")
    if src == "yahoo":
        import yfinance as yf
        df = yf.Ticker(symbol).history(period="60d" if short else "730d", interval="5m" if short else "1h", auto_adjust=False, actions=False)
        return df.rename(columns=str.lower)[COLS] if df is not None and len(df) else pd.DataFrame(columns=COLS)
    if src == "csv":
        fp = csv_dir() / f"{symbol}_{'5m' if short else '1h'}.csv"
        if not fp.exists():
            raise ValueError(f"no file {fp}. It needs the columns date (with the time, New York), open, high, low, close and volume")
        df = pd.read_csv(fp)
        df.columns = [str(c).strip().lower() for c in df.columns]
        df.index = pd.DatetimeIndex(pd.to_datetime(df["date"]))
        return df.reindex(columns=COLS).fillna({"volume": 0})
    raise ValueError(f"{SOURCES[src]['label']} gives daily prices only here. For an intraday study choose Yahoo Finance or your own CSV files on the Set up page")


def to_bars(df: pd.DataFrame, minutes: int) -> pd.DataFrame:
    """Shorter bars -> bars of `minutes`, counted from 09:30, regular hours only."""
    df = clean(df)
    if df.index.tz is not None:
        df.index = df.index.tz_convert("America/New_York").tz_localize(None)
    at = df.index.hour * 60 + df.index.minute - 570
    df, at = df[(at >= 0) & (at < 390)], at[(at >= 0) & (at < 390)]
    start = df.index.normalize() + pd.to_timedelta(570 + (at // minutes) * minutes, unit="min")
    return df.groupby(start).agg({"open": "first", "high": "max", "low": "min", "close": "last", "volume": "sum"})


def intraday(symbol: str, minutes: int, end: Optional[str] = None) -> pd.DataFrame:
    if not re.fullmatch(r"[A-Za-z0-9.^=\-]{1,15}", symbol or ""):
        raise ValueError(f"{symbol!r} is not a stock symbol")
    if minutes % 5 or not 5 <= minutes <= 195:
        raise ValueError("intraday bars are 5, 10, 15, 30 or 60 minutes long, or another multiple of 5 up to 195")
    k = (source(), symbol, minutes)
    with _LOCK:
        hit = _MEM.get(k)
        if not hit or time.time() - hit[0] > KEEP:
            df = to_bars(_minute_rows(symbol, minutes), minutes)
            if not len(df):
                raise ValueError(f"{SOURCES[source()]['label']} has no intraday prices for {symbol}")
            hit = _MEM[k] = (time.time(), df)
            while len(_MEM) > 60:
                _MEM.pop(next(iter(_MEM)))
    return hit[1].loc[:end] if end else hit[1]


def save_copy(study_id: str, symbol: str, df: pd.DataFrame) -> None:
    """The exact prices a study used, so its chart always matches its trades. Kept on this computer only."""
    if source() == "store" or SOURCES[source()].get("memory_only"):
        return
    d = db.home() / "study_prices" / study_id
    d.mkdir(parents=True, exist_ok=True)
    df.to_csv(d / f"{symbol}.csv", index_label="date")


def for_study(study: dict, symbol: str, end: Optional[str]) -> pd.DataFrame:
    fp = db.home() / "study_prices" / study["id"] / f"{symbol}.csv"
    if fp.exists():
        return pd.read_csv(fp, index_col="date", parse_dates=True)
    m = db.minutes(study)
    df = intraday(symbol, m, end=end) if m else daily(symbol, study.get("price_adjust") or "split", end=end)
    ref = (study.get("last_close") or {}).get(symbol)
    if ref and pd.Timestamp(ref[0]) in df.index:         # a dividend or split since the study moves every old price by one factor; undo it, so trades sit on their candles
        k = float(ref[1]) / float(df.at[pd.Timestamp(ref[0]), "close"])
        if abs(k - 1) > 1e-4:
            df = df.copy()
            df[COLS[:4]] = df[COLS[:4]] * k
    return df


def test() -> str:
    df = daily("QQQ", "total", fresh=True) if source() != "csv" else daily(next((p.stem for p in sorted(csv_dir().glob("*.csv"))), "QQQ"), fresh=True)
    return f"Works. {len(df):,} days of prices, {df.index[0]:%b %Y} to {df.index[-1]:%b %d, %Y}. Last close ${df['close'].iloc[-1]:,.2f}."
