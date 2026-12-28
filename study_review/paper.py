"""Paper tests: rules that keep running on days nobody had seen when they were frozen.

Two sources, one format, {"format": "paper-tests/1", "tests": [...]}:
- <studies>/<study>/paper_tests.json, written by Study.save() for a rule with paper_from="YYYY-MM-DD", or by any other tool;
- an address you fill in on the Set up page, for tests that run somewhere else.
A test is a dict: name, url, note, since, updated, status, status_label, closed, need, open, and the fractions ret, bench,
won, avg, lead (0.05 = 5%). Everything but the name may be missing. AGENTS.md explains each one.
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
import threading
import time
import urllib.request
from datetime import date
from typing import List, Tuple
from urllib.parse import urljoin, urlparse

from . import config, db

FORMAT = "paper-tests/1"
FILE = "paper_tests.json"
MAX_BYTES, TTL, OLD_DAYS = 2_000_000, 180, 6
NUMBERS = ("ret", "bench", "won", "avg", "lead", "closed", "need", "open")
TEXTS = ("name", "note", "since", "updated", "status", "status_label", "bench_name")
_FEED: dict = {}
_LOCK = threading.Lock()


def check_url(url: str) -> str:
    url = (url or "").strip()
    u = urlparse(url)
    if url and not (u.hostname and (u.scheme == "https" or (u.scheme == "http" and u.hostname in ("127.0.0.1", "localhost")))):
        raise ValueError("the address must start with https://")
    return url


def clean(doc: dict, base: str = "") -> List[dict]:
    """Only the fields the page shows, with the right types: a file or a website may hold anything."""
    if not isinstance(doc, dict) or doc.get("format") != FORMAT or not isinstance(doc.get("tests"), list):
        raise ValueError(f"not a {FORMAT} file")
    out = []
    for t in doc["tests"][:500]:
        if not isinstance(t, dict) or not t.get("name"):
            continue
        r = {k: t[k] if isinstance(t.get(k), (int, float)) and not isinstance(t[k], bool) and abs(t[k]) < 1e9 else None for k in NUMBERS}
        r.update({k: str(t[k])[:200] if t.get(k) else None for k in TEXTS})
        url = str(t.get("url") or "")
        url = urljoin(base, url) if base else url
        r["url"] = url if re.match(r"https?://|#/", url) else None
        out.append(r)
    return out


def mine() -> Tuple[List[dict], List[str]]:
    rows, errors = [], []
    for fp in sorted(db.studies_dir().glob(f"*/{FILE}")):
        try:
            for r in clean(json.loads(fp.read_text(encoding="utf-8"))):
                try:
                    old = r["updated"] and r["status"] in ("running", "waiting") and (date.today() - date.fromisoformat(r["updated"][:10])).days > OLD_DAYS
                except ValueError:
                    old = False
                rows.append({**r, "source": "mine", **({"status": "silent", "status_label": f"Not updated since {r['updated'][:10]}"} if old else {})})
        except (OSError, ValueError) as ex:
            errors.append(f"{fp.parent.name}/{FILE}: {str(ex)[:200]}")
    return rows, errors


def _fetch(url: str) -> List[dict]:
    req = urllib.request.Request(url, headers={"User-Agent": "open-book", "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=20) as r:
        check_url(r.geturl())                       # a redirect may not leave https either
        body = r.read(MAX_BYTES + 1)
    if len(body) > MAX_BYTES:
        raise ValueError("the answer is too large")
    return clean(json.loads(body), url)


def feed() -> Tuple[List[dict], List[str]]:
    url = config.load().get("paper_url") or ""
    if not url:
        return [], []
    with _LOCK:
        hit = _FEED.get(url)
        if hit and time.time() - hit[0] < TTL:
            return hit[1], hit[2]
        try:
            rows, errors = [{**r, "source": urlparse(url).hostname} for r in _fetch(check_url(url))], []
        except Exception as ex:  # noqa: BLE001  any failure of the other side keeps the last good list
            rows, errors = hit[1] if hit else [], [f"{urlparse(url).hostname} did not answer ({type(ex).__name__}: {str(ex)[:120]})" + (". Showing the last list it sent." if hit else "")]
        _FEED.clear()
        _FEED[url] = (time.time(), rows, errors)
        return rows, errors


def tests() -> dict:
    (a, ea), (b, eb) = mine(), feed()
    return {"tests": a + b, "errors": ea + eb}


def rerun() -> List[str]:
    """Run study.py again in every study with its own paper test, so the new days are counted."""
    said = []
    for fp in sorted(db.studies_dir().glob(f"*/{FILE}")):
        script = fp.parent / "study.py"
        if not script.exists():
            continue
        try:
            q = subprocess.run([sys.executable, str(script)], cwd=db.ROOT, capture_output=True, text=True, timeout=1200, creationflags=0x08000000 if sys.platform == "win32" else 0)
            said.append(f"{fp.parent.name}: " + ("updated" if q.returncode == 0 else "FAILED " + (q.stderr.strip().splitlines() or ["no message"])[-1][:300]))
        except subprocess.TimeoutExpired:
            said.append(f"{fp.parent.name}: FAILED, still running after 20 minutes")
    return said
