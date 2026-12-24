"""Serve only the app and synthetic fixtures for one short Zen test."""
import http.server
import mimetypes
import sys
import threading
from pathlib import Path

root = Path(__file__).resolve().parent.parent
fixtures = Path(sys.argv[1])
done = threading.Event()
files = {"/" + name: root / name for name in (
    "index.html", "style.css", "tracker.js", "timeline.js", "review.js", "export.js", "app.js", "tests/browser.html"
)}
files["/"] = files["/index.html"]
for name in ("swing.mp4", "rotated.mp4", "fast.mp4"):
    files["/" + name] = fixtures / name


class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/wait":
            done.wait(45)
            self.send_error(404)
            return
        path = files.get(self.path)
        if not path or not path.is_file():
            self.send_error(404)
            return
        body = path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", mimetypes.guess_type(str(path))[0] or "application/octet-stream")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        if self.path != "/done":
            self.send_error(404)
            return
        result = self.rfile.read(min(4096, int(self.headers["Content-Length"]))).decode()
        print(result, flush=True)
        self.send_response(204)
        self.end_headers()
        done.set()


with http.server.ThreadingHTTPServer(("127.0.0.1", 18765), Handler) as server:
    server.timeout = 1
    for _ in range(120):
        server.handle_request()
        if done.is_set():
            break
