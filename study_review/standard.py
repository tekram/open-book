"""What a rule must do to be called a PASS. One list for every study, the page that shows it and the agent that reads it.

In the open-source copy a reader can change it on the "Our standard" page (or in data/standard.json). Every study keeps the standard
it was judged by, so a result made with easier bars says so.
"""
from __future__ import annotations

import json
import math
import os
from typing import List

from . import db

DEFAULT = {"min_trades": 30, "min_sharpe": 0.7, "beat_hold": "risk", "beat_spy": "risk", "luck": 0.05, "max_drop": 0, "count_tries": True, "new_days_only": True}
HOW = {"risk": "Better return for the risk (Sharpe)", "return": "Higher yearly return", "both": "Both", "off": "Not needed"}
FIELDS = [      # id, name, why, kind, lowest, highest
    ("beat_spy", "Beats holding SPY", "Making money is not enough: most rules make money in a rising market. The easy choice is to buy SPY and do nothing, so a rule has to beat that.", "how", None, None),
    ("beat_hold", "Beats holding the same stocks", "A rule on a stock that went up tenfold looks great whatever it does. It has to beat just holding that stock.", "how", None, None),
    ("min_sharpe", "Lowest Sharpe ratio", "Return for each unit of risk. Holding SPY has been near 0.5 over the long run.", "number", 0, 5),
    ("min_trades", "Fewest trades", "Ten good trades can be luck.", "whole", 1, 10000),
    ("luck", "Largest chance that it was luck", "The same holding pattern is moved to random dates 2,000 times. This is the share of those that may do as well: 0.05 is 5%.", "number", 0.0001, 0.5),
    ("count_tries", "Count every version tried", "Try 50 versions and one will look good by luck. The limit above is divided by the number of versions ever tried in the study, failed ones included.", "yes", None, None),
    ("new_days_only", "Judge a new version on new days only", "Once the results on the later years have been seen, a changed rule can no longer be tested fairly on them. It can become a LEAD, not a PASS.", "yes", None, None),
    ("max_drop", "Largest drop from a high", "0.2 means the account may not fall more than 20% on the way. 0 means there is no limit.", "number", 0, 1),
]


def path():
    return db.home() / "standard.json"


def check(d: dict) -> dict:
    out = dict(DEFAULT)
    for k, name, _, kind, lo, hi in FIELDS:
        if k not in d:
            continue
        v = d[k]
        if kind == "how":
            ok = isinstance(v, str) and v in HOW
        elif kind == "yes":
            ok = isinstance(v, bool)
        else:
            ok = isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) and lo <= v <= hi
            v = int(v) if ok and kind == "whole" else v
        if not ok:
            raise ValueError(f"{name}: " + ("no value given" if v is None else f"{v!r} does not fit") + (f" (from {lo} to {hi})" if lo is not None else ""))
        out[k] = v
    return out


def load() -> dict:
    """Ours, or the reader's own in the open-source copy. A broken file stops the test instead of quietly using other bars."""
    if not db.STANDALONE or not path().exists():
        return dict(DEFAULT)
    try:
        d = json.loads(path().read_text(encoding="utf-8"))
        if not isinstance(d, dict):
            raise ValueError("expected a list of settings")
        return check(d)
    except (OSError, ValueError) as ex:
        raise ValueError(f"{path()} cannot be used: {ex}") from ex


def save(d: dict) -> dict:
    if not db.STANDALONE:
        raise ValueError("the standard is fixed here")
    new = check(d)
    db.home().mkdir(parents=True, exist_ok=True)
    tmp = path().with_suffix(".tmp")
    tmp.write_text(json.dumps(new, indent=1), encoding="utf-8")
    os.replace(tmp, path())
    return new


def changed(std: dict) -> List[str]:
    """Names of the bars that differ from the ones Open Book ships with."""
    return [name for k, name, *_ in FIELDS if std[k] != DEFAULT[k]]


def view(std: dict = None, error: str = "") -> dict:
    """For the page."""
    if std is None:
        try:
            std = load()
        except ValueError as ex:
            std, error = dict(DEFAULT), str(ex)
    return {"rows": [{"id": k, "name": n, "why": w, "kind": kind, "min": lo, "max": hi, "value": std[k], "ours": DEFAULT[k]} for k, n, w, kind, lo, hi in FIELDS],
            "how": HOW, "changed": changed(std), "edit": db.STANDALONE, "error": error}
