"""The page on this computer: python -m study_review. Only this computer can open it."""
from __future__ import annotations

import socket
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import agent, db, web

MAX_BODY = 200_000


class Handler(BaseHTTPRequestHandler):
    def _go(self, method: str) -> None:
        if self.path in ("/", ""):
            self.send_response(302)
            self.send_header("Location", "/studies")
            self.end_headers()
            return
        n = int(self.headers.get("Content-Length") or 0)
        if n > MAX_BODY:
            r = (b'{"error": "too large"}', "application/json", 413)
        else:
            r = web.handle(method, self.path, self.headers, self.rfile.read(n) if n else b"") or (b"Not found", "text/plain", 404)
        body, ctype, code = r
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self._go("GET")

    def do_POST(self):
        self._go("POST")

    def log_message(self, *a):
        pass


class Server(ThreadingHTTPServer):
    request_queue_size = 64
    allow_reuse_address = False          # on Windows a second copy would otherwise share the port in silence


def serve(port: int = 8790, browser: bool = True) -> None:
    for p in range(port, port + 10):
        with socket.socket() as s:
            if s.connect_ex(("127.0.0.1", p)) == 0:
                continue
        try:
            srv = Server(("127.0.0.1", p), Handler)
            break
        except OSError:
            continue
    else:
        raise SystemExit(f"ports {port} to {port + 9} are all in use")
    if db.get_meta("starter") is None:
        db.load_starter()
    agent.start()
    url = f"http://127.0.0.1:{p}/studies"
    print(f"Open {url}\nLeave this window open. Close it, or press Ctrl+C, to stop.", flush=True)
    if browser:
        threading.Timer(0.6, webbrowser.open, (url,)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("Stopped.")
