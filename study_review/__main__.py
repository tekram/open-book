"""Study review: python -m study_review [command]   (inside a larger project: python -m study_review)

serve                    open the page in the browser (also what no command at all does)
waiting                  notes and ideas with no answer yet
show ID                  the whole conversation around note ID
reply ID "text"          answer note ID (or: reply ID --file answer.txt)
                         for an idea add --status working | question | done, and with done --study <study id>
idea "text"              add an idea to test, as if typed on the page
watch                    print each new note, one line each (for a coding session that is already open)
import                   load new or changed review_export.json files now
remove STUDY             take a study off the page, once its folder is deleted (notes are kept)
paper                    bring your own paper tests up to date (run it once a day, after the market closes)
example                  build the example study with your own price source
"""
import argparse
import sys
import time
from pathlib import Path

from . import db

try:
    from . import legacy            # notes of an older page; not part of the public repo
except ImportError:
    legacy = None

STATES = {"working": "Working", "question": "Needs you", "done": "Done"}


def line(n: dict) -> str:
    where = " | ".join(x for x in (n["study_id"], n["rule_id"], n["symbol"], n["date"], n["scope"]) if x)
    said = (f"[{n['tag'] or 'tag removed'}] " if n["tag"] is not None else "") + " ".join(n["text"].split())
    return f"#{n['id']} {where} :: {said[:600]}"


def threads(rows):
    out = {}
    for n in rows:
        out.setdefault((n["study_id"], n["scope"], n["rule_id"], n["symbol"], n["date"]), []).append(n)
    return out


def waiting() -> list:
    """Last written message of every thread that ends with the owner. A tag alone does not ask for an answer."""
    last = [[n for n in t if n["text"]][-1:] for t in threads(db.notes()).values()]
    return [x[0] for x in last if x and x[0]["author"] == "owner"]


def thread_of(n: dict) -> list:
    k = ("study_id", "scope", "rule_id", "symbol", "date")
    return [m for m in db.notes(n["study_id"]) if all(m[x] == n[x] for x in k)]


def find(nid: int) -> dict:
    n = next((n for n in db.notes() if n["id"] == nid), None)
    if not n:
        raise SystemExit(f"no note {nid}")
    return n


def copy_old() -> int:
    return legacy.sync() if legacy else 0


def watch() -> None:
    copy_old()
    seen = db.last_note_id()
    print(f"watching owner notes after #{seen}; {len(waiting())} waiting for an answer", flush=True)
    while True:
        db.set_meta("watcher", str(time.time()))
        copy_old()
        for n in db.notes(after=seen):
            seen = max(seen, n["id"])
            if n["author"] == "owner" and n["tag"] not in db.SHARING:
                print("NEW NOTE " + line(n), flush=True)
        time.sleep(3)


def main(argv=None) -> None:
    ap = argparse.ArgumentParser(prog=f"python -m {__package__}", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd")
    for c in ("watch", "waiting", "import", "example", "paper"):
        sub.add_parser(c)
    r = sub.add_parser("reply")
    r.add_argument("id", type=int)
    r.add_argument("text", nargs="?")
    r.add_argument("--file")
    r.add_argument("--status", choices=sorted(STATES))
    r.add_argument("--study", help="the finished study's id")
    sub.add_parser("show").add_argument("id", type=int)
    sub.add_parser("idea").add_argument("text")
    sub.add_parser("remove").add_argument("study")
    s = sub.add_parser("serve")
    s.add_argument("--port", type=int, default=8790)
    s.add_argument("--no-browser", action="store_true")
    a = ap.parse_args(argv)
    if a.cmd in (None, "serve"):
        from .serve import serve
        serve(getattr(a, "port", 8790), not getattr(a, "no_browser", False))
    elif a.cmd == "watch":
        try:
            watch()
        finally:
            db.set_meta("watcher", "0")
    elif a.cmd == "waiting":
        for n in waiting():
            print(line(n))
    elif a.cmd == "reply":
        text = Path(a.file).read_text(encoding="utf-8") if a.file else a.text
        if not text:
            ap.error("give the answer as text or with --file")
        n, tag = find(a.id), None
        if n["scope"] == "idea":
            tag = STATES[a.status or "question"]
            if a.status == "done" and a.study:
                db.scan()
                if not db.study(a.study):
                    ap.error(f"study {a.study!r} is not on the page. {db.IMPORT_ERRORS or 'Did the script save its review_export.json?'}")
                tag += ":" + a.study
        print("saved as", db.reply(a.id, text, tag))
    elif a.cmd == "show":
        n = find(a.id)
        print(line({**n, "text": "", "tag": None}))
        for m in thread_of(n):
            print(f"\n#{m['id']} {'Owner' if m['author'] == 'owner' else 'Agent'} {m['ts'][:16]}{' [' + m['tag'] + ']' if m['tag'] else ''}\n{m['text']}")
    elif a.cmd == "remove":
        print(db.remove(a.study))
    elif a.cmd == "idea":
        print("saved as", db.add_note(db.IDEAS, "idea", rule_id=f"i{int(time.time() * 1000):x}", text=a.text))
    elif a.cmd == "paper":
        from .paper import rerun
        print("\n".join(rerun()) or "no paper tests with a study.py")
        db.scan()
    elif a.cmd == "example":
        from .example import build
        build()
        db.scan()
    else:
        print("imported:", ", ".join(db.scan()) or "nothing new", "| notes copied:", copy_old())
        for f, e in db.IMPORT_ERRORS.items():
            print("NOT LOADED", f, e)


if __name__ == "__main__":
    for s in filter(None, (sys.stdout, sys.stderr)):       # both are None under pythonw
        s.reconfigure(encoding="utf-8", errors="replace")
    main()
