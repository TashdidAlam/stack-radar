"""A small local server with made-up feeds and facts. It logs every request."""

import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from xml.sax.saxutils import escape


def rss(*items: dict) -> bytes:
    """A made-up RSS feed. Each item is a dict of element name to text."""
    body = "".join(
        "<item>" + "".join(f"<{k}>{escape(v)}</{k}>" for k, v in item.items()) + "</item>"
        for item in items
    )
    return f'<?xml version="1.0"?><rss version="2.0"><channel>{body}</channel></rss>'.encode()


class FeedServer:
    def __init__(self):
        self.routes = {}  # path -> (status, headers, body) or a function(handler)
        self.log = []  # (path with query, headers, time)
        self.stopping = threading.Event()
        owner = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                owner.log.append((self.path, dict(self.headers), time.monotonic()))
                route = owner.routes.get(self.path) or owner.routes.get(self.path.split("?")[0])
                if route is None:
                    self.reply(404)
                elif callable(route):
                    route(self)
                else:
                    self.reply(*route)

            def reply(self, status, headers=None, body=b""):
                self.send_response(status)
                for name, value in (headers or {}).items():
                    self.send_header(name, value)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args):
                pass

        class Server(ThreadingHTTPServer):
            daemon_threads = True

            def handle_error(self, request, client_address):
                pass  # the client hangs up on purpose

        self.server = Server(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_port}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def paths(self):
        return [path.split("?")[0] for path, _, _ in self.log]

    def close(self):
        self.stopping.set()
        self.server.shutdown()
        self.server.server_close()
