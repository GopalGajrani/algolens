"""Local dev server for AlgoLens: static files with caching disabled.

    python serve.py          # then open http://localhost:8765
"""
import http.server
import os
import sys


class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


if __name__ == "__main__":
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    print(f"AlgoLens on http://localhost:{port}")
    http.server.ThreadingHTTPServer(("", port), NoCache).serve_forever()
