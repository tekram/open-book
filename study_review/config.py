"""The reader's own settings (price source, coding agent), in config.json next to the notes. Keys never leave this computer
and are never sent back to the page: it only learns whether one is saved."""
from __future__ import annotations

import json
import os
import threading

from . import db

_LOCK = threading.Lock()
DEFAULT = {"source": "", "keys": {}, "csv_dir": "", "agent": "", "command": "", "auto": False, "daily_max": 12, "paper_url": ""}


def path():
    return db.home() / "config.json"


def load() -> dict:
    try:
        return {**DEFAULT, **json.loads(path().read_text(encoding="utf-8"))}
    except (OSError, ValueError):
        return dict(DEFAULT)


def save(**changes) -> dict:
    with _LOCK:
        cfg = load()
        keys = {**cfg["keys"], **{k: v for k, v in (changes.pop("keys", None) or {}).items() if v}}      # an empty box keeps the saved key
        cfg.update({k: v for k, v in changes.items() if k in DEFAULT}, keys=keys)
        db.home().mkdir(parents=True, exist_ok=True)
        tmp = path().with_suffix(".tmp")
        tmp.touch(mode=0o600)
        tmp.write_text(json.dumps(cfg, indent=1), encoding="utf-8")
        os.replace(tmp, path())
    return cfg


def key(name: str) -> str:
    """A saved key, or the environment variable of the same name."""
    return (load()["keys"].get(name) or os.environ.get(name) or "").strip()
