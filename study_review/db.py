"""Storage for the study review dashboard: studies, rules, trades (replaced on import) and notes (only ever added to).

SQLite review.db in the data/ folder of the public repo, or in ~/study-review when this package lives inside a larger project
(outside that repo, so git cannot lose notes). STUDY_REVIEW_DIR overrides.

An idea to test is a conversation like any other: scope "idea", study_id "ideas", rule_id = the idea's own id.
"""
from __future__ import annotations

import gzip
import json
import shutil
import os
import re
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, Iterator, List, Optional

_PKG = Path(__file__).resolve().parent
STANDALONE = _PKG.parent.name != "lib"
ROOT = _PKG.parent if STANDALONE else _PKG.parents[1]
FORMAT = "study-review/1"
SCOPES = ("study", "rule", "trade", "day", "idea")
IDEAS = "ideas"
IDEA_STATES = ("Working", "Needs you", "Done")            # set by the agent; Done may carry the study: "Done:<study id>"
SUGGESTED = "[Suggested by a visitor]"
AUTHORS = ("owner", "claude")
TAGS = ("Good", "Bad", "Missed")

SCHEMA = """
CREATE TABLE IF NOT EXISTS studies(id TEXT PRIMARY KEY, title TEXT, date TEXT, verdict TEXT, doc TEXT, source TEXT, sig TEXT, imported_at TEXT);
CREATE TABLE IF NOT EXISTS rules(study_id TEXT, id TEXT, ord INTEGER, status TEXT, doc TEXT, position TEXT, passed TEXT,
  n INTEGER, avg REAL, win REAL, worst REAL, PRIMARY KEY(study_id, id));
CREATE TABLE IF NOT EXISTS trades(study_id TEXT, rule_id TEXT, symbol TEXT, entry_date TEXT, doc TEXT,
  PRIMARY KEY(study_id, rule_id, symbol, entry_date));
CREATE TABLE IF NOT EXISTS notes(id INTEGER PRIMARY KEY AUTOINCREMENT, study_id TEXT NOT NULL, scope TEXT NOT NULL, rule_id TEXT NOT NULL DEFAULT '',
  symbol TEXT NOT NULL DEFAULT '', date TEXT NOT NULL DEFAULT '', author TEXT NOT NULL, ts TEXT NOT NULL, text TEXT NOT NULL DEFAULT '',
  tag TEXT, read_at TEXT, source TEXT UNIQUE);
CREATE INDEX IF NOT EXISTS notes_thread ON notes(study_id, scope, rule_id, symbol, date);
CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);
"""
_SCAN_LOCK = threading.Lock()
_BACKUP_LOCK = threading.Lock()
IMPORT_ERRORS: Dict[str, str] = {}      # export file -> why it could not be loaded (shown on the page)
_BAD_SIG: Dict[str, str] = {}


def home() -> Path:
    return Path(os.environ.get("STUDY_REVIEW_DIR") or (ROOT / "data" if STANDALONE else Path.home() / "study-review"))


def studies_dir() -> Path:
    """Each study has its own folder here, with a review_export.json in it."""
    return ROOT / ("studies" if STANDALONE else "research")


def now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


@contextmanager
def connect() -> Iterator[sqlite3.Connection]:
    """One connection per use (the server is threaded). Commits on success, rolls back on error."""
    home().mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(home() / "review.db", timeout=15)
    try:
        con.row_factory = sqlite3.Row
        con.execute("PRAGMA journal_mode=WAL")
        con.executescript(SCHEMA)
        with con:
            yield con
    finally:
        con.close()


# ---------------------------------------------------------------- import
def minutes(study: dict) -> Optional[int]:
    """Length of the study's price bars in minutes ("10m", "1h"), or None for daily bars. A study with minute bars is an intraday study."""
    m = re.fullmatch(r"(\d{1,3})(m|h)", str(study.get("timeframe") or ""))
    return int(m[1]) * (60 if m[2] == "h" else 1) if m else None


def signature(path: Path) -> str:
    st = path.stat()
    return f"{st.st_mtime_ns}:{st.st_size}"


def import_doc(con: sqlite3.Connection, doc: dict, source: str = "", sig: str = "") -> str:
    """Replace one study's rows with this export. Never touches notes. Raises ValueError on a bad export (nothing changes)."""
    if doc.get("format") != FORMAT:
        raise ValueError(f"format is {doc.get('format')!r}, expected {FORMAT!r}")
    study, sid = doc["study"], doc["study"]["id"]
    symbols = study.get("symbols") or []
    row = con.execute("SELECT source FROM studies WHERE id=?", (sid,)).fetchone()
    if row and source and row["source"] and row["source"] != source and (ROOT / row["source"]).exists():
        raise ValueError(f"study id {sid!r} is already used by {row['source']}")
    rules, trades, seen = [], [], set()
    stamp = re.compile(r"\d{4}-\d\d-\d\d \d\d:\d\d" if minutes(study) else r"\d{4}-\d\d-\d\d")
    for i, r in enumerate(doc["rules"]):
        ts = r.get("trades") or []
        for t in ts:
            sym = t.get("symbol") or (symbols[0] if len(symbols) == 1 else None)
            if not sym:
                raise ValueError(f"rule {r['id']}: trade {t['entry_date']} has no symbol and the study has {len(symbols)}")
            for k in ("entry_date", "exit_date"):
                if t.get(k) and not stamp.fullmatch(t[k]):
                    raise ValueError(f"rule {r['id']}: {k} {t[k]!r} should look like " + ("2026-01-05 10:30, the New York start time of its bar" if minutes(study) else "2026-01-05"))
            key = (sid, r["id"], sym, t["entry_date"])
            if key in seen:
                raise ValueError(f"rule {r['id']}: two trades for {sym} on {t['entry_date']}")
            seen.add(key)
            trades.append((*key, json.dumps({**t, "symbol": sym})))
        ret = [t["net_return"] for t in ts if t.get("net_return") is not None]
        meta = {k: v for k, v in r.items() if k not in ("trades", "position", "passed")}
        rules.append((sid, r["id"], i, r.get("status"), json.dumps(meta), json.dumps(r["position"]) if r.get("position") else None,
                      json.dumps(r["passed"]) if r.get("passed") else None, len(ts), sum(ret) / len(ret) if ret else None,
                      sum(x > 0 for x in ret) / len(ret) if ret else None, min(ret) if ret else None))
    con.execute("DELETE FROM trades WHERE study_id=?", (sid,))
    con.execute("DELETE FROM rules WHERE study_id=?", (sid,))
    con.executemany("INSERT INTO rules VALUES(?,?,?,?,?,?,?,?,?,?,?)", rules)
    con.executemany("INSERT INTO trades VALUES(?,?,?,?,?)", trades)
    con.execute("INSERT OR REPLACE INTO studies VALUES(?,?,?,?,?,?,?,?)",
                (sid, study.get("title"), study.get("date"), study.get("verdict"), json.dumps(study), source, sig, now()))
    return sid


def remove(sid: str) -> str:
    """Take a study off the page. Its notes stay. Refused while its export still exists, because the next scan would bring it back."""
    with _SCAN_LOCK, connect() as con:
        row = con.execute("SELECT source FROM studies WHERE id=?", (sid,)).fetchone()
        if not row:
            return f"no study {sid!r}"
        if row["source"] and (ROOT / row["source"]).exists():
            return f"delete {Path(row['source']).parent.as_posix()} first, then run this again"
        for t, k in (("trades", "study_id"), ("rules", "study_id"), ("studies", "id")):
            con.execute(f"DELETE FROM {t} WHERE {k}=?", (sid,))
    return f"removed {sid}"


STARTER = _PKG.parent / "starter"               # finished studies that come with the public repo


def load_starter() -> List[str]:
    """Copy the studies that came with the program into the studies folder, where they are the reader's own to change or delete."""
    done = []
    for fp in sorted(STARTER.glob("*.json.gz")) if STANDALONE else []:
        to = studies_dir() / fp.name[:-8]
        if not to.exists():
            to.mkdir(parents=True)
            (to / "review_export.json").write_bytes(gzip.decompress(fp.read_bytes()))
            done.append(to.name)
    set_meta("starter", "loaded")
    return done


def start_fresh() -> str:
    """Clear every study, note and idea. Settings and keys stay. Everything is moved to data/old first, so a mistake can be undone."""
    if not STANDALONE:
        raise ValueError("only for a copy of its own, not inside a larger project")
    old = home() / "old" / now()[:19].replace(":", "-")
    old.mkdir(parents=True)
    with _SCAN_LOCK:
        with connect() as con:
            to = sqlite3.connect(old / "review.db")
            con.backup(to)
            to.close()
        (old / "studies").mkdir()
        for d in [p for p in studies_dir().glob("*") if p.is_dir()]:
            shutil.move(str(d), str(old / "studies" / d.name))
        if (home() / "study_prices").exists():
            shutil.move(str(home() / "study_prices"), str(old / "study_prices"))
        with connect() as con:
            for t in ("trades", "rules", "studies", "notes"):
                con.execute(f"DELETE FROM {t}")
            con.execute("DELETE FROM meta WHERE k LIKE 'agent_%'")
        for x in (IMPORT_ERRORS, _BAD_SIG):
            x.clear()
    set_meta("starter", "cleared")
    return str(old)


def scan(root: Optional[Path] = None) -> List[str]:
    """Import every research/*/review_export.json that is new or changed. A broken or half-written file keeps the old rows."""
    root = root or ROOT
    done = []
    with _SCAN_LOCK, connect() as con:
        have = {r["source"]: r["sig"] for r in con.execute("SELECT source, sig FROM studies")}
        for fp in sorted((root / studies_dir().name).glob("*/review_export.json")):
            src = fp.relative_to(root).as_posix()
            sig = signature(fp)
            if have.get(src) == sig:
                IMPORT_ERRORS.pop(src, None)
                continue
            if _BAD_SIG.get(src) == sig:
                continue
            try:
                doc = json.loads(fp.read_text(encoding="utf-8"))
                con.execute("BEGIN IMMEDIATE")          # take the write lock before reading: a write in between would fail the import at once
                try:
                    done.append(import_doc(con, doc, src, sig))
                    con.commit()
                except Exception:
                    con.rollback()
                    raise
                IMPORT_ERRORS.pop(src, None)
                _BAD_SIG.pop(src, None)
            except sqlite3.OperationalError as ex:      # the database is busy, the file is fine: try again at the next scan
                IMPORT_ERRORS[src] = f"{type(ex).__name__}: {str(ex)[:200]}"
            except Exception as ex:                     # one bad file must not hide the other studies
                IMPORT_ERRORS[src] = f"{type(ex).__name__}: {str(ex)[:200]}"
                _BAD_SIG[src] = sig
    return done


# ---------------------------------------------------------------- notes
SHARING = ("Public", "Private")      # the owner's switch on one conversation; without it a conversation is public
_KEEP_IN = re.compile(r"[\w.+-]+@[\w-]+\.\w{2,}|(?<![\w-])(sk-|sk_|pk_|ghp_|xkeysib-|AKIA)[-\w]{12,}|[A-Za-z]:[\\/]Users[\\/]|postgres(ql)?://", re.I)


def public_notes(rows: List[dict]) -> List[dict]:
    """What visitors may read: every conversation on a study, unless the owner made it private. Without verdicts, tags or read marks.
    Ideas are never public. A message with an email address, a key or a folder of this computer in it is left out."""
    key = ("study_id", "scope", "rule_id", "symbol", "date")
    closed = {}
    for n in rows:
        if n["tag"] in SHARING and n["author"] == "owner":
            closed[tuple(n[k] for k in key)] = n["tag"] == "Private"
    return [{**{k: n[k] for k in ("id", *key, "author", "ts", "text")}, "tag": None, "read_at": n["ts"], "gone": n.get("gone")}
            for n in rows if n["scope"] != "idea" and n["text"] and not closed.get(tuple(n[k] for k in key)) and not _KEEP_IN.search(n["text"])]


def clean_note(study_id, scope, *, rule_id=None, symbol=None, date=None, text=None, tag=None, author="owner") -> dict:
    """Checked fields of a note, or ValueError. Used by the laptop and by the website."""
    if scope not in SCOPES:
        raise ValueError("unknown scope")
    if scope == "idea" and tag is not None and not (author == "claude" and tag.split(":")[0] in IDEA_STATES):
        raise ValueError("only the agent sets the state of an idea")
    if scope != "idea" and tag is not None and tag != "" and tag not in TAGS and not (author == "owner" and not text and tag in SHARING):
        raise ValueError(f"tag must be one of {TAGS}")
    out = dict(study_id=str(study_id or ""), scope=scope, rule_id=str(rule_id or ""), symbol=str(symbol or ""), date=str(date or ""), text=str(text or "").strip(), tag=tag)
    if (scope == "idea") != (out["study_id"] == IDEAS):
        raise ValueError("ideas and studies are kept apart")
    if not out["study_id"] or (not out["text"] and tag is None):
        raise ValueError("a note needs a study and some text or a tag")
    if (scope != "study" and not out["rule_id"]) or (scope in ("trade", "day") and not (out["symbol"] and out["date"])):
        raise ValueError(f"a {scope} note needs a rule" + (", a symbol and a date" if scope in ("trade", "day") else ""))
    if len(out["text"]) > 20000:
        raise ValueError("note is longer than 20,000 characters")
    if any(len(out[k]) > 200 for k in ("study_id", "rule_id", "symbol", "date")):
        raise ValueError("study, rule, symbol or date is too long")
    return out


def add_note(study_id: str, scope: str, *, rule_id: str = "", symbol: str = "", date: str = "", author: str = "owner", text: str = "",
             tag: Optional[str] = None, ts: Optional[str] = None, source: Optional[str] = None, read: bool = False,
             con: Optional[sqlite3.Connection] = None) -> Optional[int]:
    """Append a note (or a tag change: tag '' clears it). Returns its id, or None when `source` was copied before."""
    if author not in AUTHORS:
        raise ValueError("unknown author")
    text = clean_note(study_id, scope, rule_id=rule_id, symbol=symbol, date=date, text=text, tag=tag, author=author)["text"]
    ts = ts or now()

    def put(c: sqlite3.Connection) -> Optional[int]:
        cur = c.execute("INSERT OR IGNORE INTO notes(study_id, scope, rule_id, symbol, date, author, ts, text, tag, read_at, source) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                        (study_id, scope, rule_id, symbol, date, author, ts, text, tag, ts if read or author == "owner" else None, source))
        return cur.lastrowid if cur.rowcount else None
    if con is not None:
        return put(con)
    with connect() as c:
        nid = put(c)
    backup()
    return nid


def reply(note_id: int, text: str, tag: Optional[str] = None) -> int:
    """The agent's answer in the same thread as note `note_id`. tag: the new state, for an idea."""
    with connect() as con:
        n = con.execute("SELECT * FROM notes WHERE id=?", (note_id,)).fetchone()
    if not n:
        raise ValueError(f"no note {note_id}")
    return add_note(n["study_id"], n["scope"], rule_id=n["rule_id"], symbol=n["symbol"], date=n["date"], author="claude", text=text, tag=tag)


def set_idea(note: dict, state: str) -> None:
    add_note(IDEAS, "idea", rule_id=note["rule_id"], author="claude", tag=state, read=True)


def notes(study_id: Optional[str] = None, after: int = 0) -> List[dict]:
    """Notes, oldest first. `gone` = the trade (or rule) it was written on is not in the current version of the study."""
    with connect() as con:
        rows = con.execute("""SELECT n.*, CASE WHEN n.scope='idea' THEN 0 WHEN n.scope='trade' THEN NOT EXISTS(SELECT 1 FROM trades t WHERE t.study_id=n.study_id AND t.rule_id=n.rule_id
                 AND t.symbol=n.symbol AND t.entry_date=n.date) WHEN n.rule_id<>'' THEN NOT EXISTS(SELECT 1 FROM rules r WHERE r.study_id=n.study_id AND r.id=n.rule_id)
                 ELSE 0 END AS gone FROM notes n WHERE (? IS NULL OR n.study_id=?) AND n.id>? ORDER BY n.ts, n.id""", (study_id, study_id, after)).fetchall()
    return [{k: r[k] for k in r.keys() if k != "source"} for r in rows]


def mark_read(ids: List[int]) -> None:
    with connect() as con:
        con.executemany("UPDATE notes SET read_at=? WHERE id=? AND read_at IS NULL", [(now(), int(i)) for i in ids])


def backup() -> Path:
    """Today's JSON copy of every note, rewritten after each save; earlier days are kept."""
    with _BACKUP_LOCK:
        with connect() as con:
            rows = [dict(r) for r in con.execute("SELECT * FROM notes ORDER BY id")]
        d = home() / "backups"
        d.mkdir(parents=True, exist_ok=True)
        fp = d / f"notes_{datetime.now():%Y-%m-%d}.json"
        tmp = fp.with_suffix(".tmp")
        tmp.write_text(json.dumps(rows, indent=1, ensure_ascii=False), encoding="utf-8")
        tmp.replace(fp)
    return fp


# ---------------------------------------------------------------- reads
INDEXES = {"QQQ", "SPY", "^GSPC", "^NDX", "^IXIC"}
LONG_AVERAGE = re.compile(r"\b(200|225|250)[- ]day|\b200 EMA|\b10-month average")


def market_filter(rule: dict, symbols: List[str]) -> dict:
    """What the rule asks of the whole market before it buys. Studies say it in filter_text; for older ones, look for a market word in the buy rule.
    When the study trades an index itself, a long average of that index is the market filter."""
    said = rule.get("filter_text")
    if said:
        return {"text": said, "on": not re.match(r"none\b", said, re.I)}
    buy, own = rule.get("buy_text") or "", " ".join(symbols)
    hit = [name for find, name, mine in ((r"\bSPY\b|S&P 500", "S&P 500", r"SPY|GSPC"), (r"\bVIX", "VIX", r"VIX"), (r"(?i)breadth|McClellan|new highs|stocks above", "breadth", None))
           if re.search(find, buy) and not (mine and re.search(mine, own))]
    if symbols and set(symbols) <= INDEXES and LONG_AVERAGE.search(buy) and "S&P 500" not in hit:
        hit.append("long-term average of " + " / ".join(symbols))
    return {"text": f"part of the buy rule ({', '.join(hit)})", "on": True} if hit else {"text": "none", "on": False}


def studies() -> List[dict]:
    with connect() as con:
        rows = con.execute("""SELECT s.*, (SELECT COUNT(*) FROM rules r WHERE r.study_id=s.id) AS rules, (SELECT COUNT(*) FROM trades t WHERE t.study_id=s.id) AS trades
                              FROM studies s ORDER BY s.date DESC, s.id""").fetchall()
        docs = {r["id"]: json.loads(r["doc"]) for r in rows}
        filtered = dict.fromkeys(docs, 0)
        for r in con.execute("SELECT study_id, doc FROM rules"):
            if r["study_id"] in docs:
                filtered[r["study_id"]] += market_filter(json.loads(r["doc"]), docs[r["study_id"]].get("symbols") or [])["on"]
    return [{**docs[r["id"]], "n_filtered": filtered[r["id"]], "n_rules": r["rules"], "n_trades": r["trades"], "version": r["imported_at"]} for r in rows]


def study(sid: str) -> Optional[dict]:
    with connect() as con:
        s = con.execute("SELECT * FROM studies WHERE id=?", (sid,)).fetchone()
        if not s:
            return None
        rules = con.execute("SELECT id, doc, n, avg, win, worst, position IS NOT NULL AS pos FROM rules WHERE study_id=? ORDER BY ord", (sid,)).fetchall()
    doc = json.loads(s["doc"])
    return {**doc, "version": s["imported_at"],
            "rules": [{**json.loads(r["doc"]), "market": market_filter(json.loads(r["doc"]), doc.get("symbols") or []), "n": r["n"], "avg": r["avg"], "win": r["win"], "worst": r["worst"], "has_position": bool(r["pos"])} for r in rules]}


def rule(sid: str, rid: str) -> Optional[dict]:
    """One rule's trades, position steps and passed days (one rule at a time: a whole study is several MB)."""
    with connect() as con:
        r = con.execute("SELECT * FROM rules WHERE study_id=? AND id=?", (sid, rid)).fetchone()
        if not r:
            return None
        ts = con.execute("SELECT doc FROM trades WHERE study_id=? AND rule_id=? ORDER BY entry_date, symbol", (sid, rid)).fetchall()
    return {"id": rid, "trades": [json.loads(t["doc"]) for t in ts], "position": json.loads(r["position"]) if r["position"] else None,
            "passed": json.loads(r["passed"]) if r["passed"] else []}


def last_note_id() -> int:
    with connect() as con:
        return con.execute("SELECT COALESCE(MAX(id),0) FROM notes").fetchone()[0]


def set_meta(k: str, v: str) -> None:
    with connect() as con:
        con.execute("INSERT OR REPLACE INTO meta VALUES(?,?)", (k, v))


def get_meta(k: str) -> Optional[str]:
    with connect() as con:
        r = con.execute("SELECT v FROM meta WHERE k=?", (k,)).fetchone()
    return r["v"] if r else None
