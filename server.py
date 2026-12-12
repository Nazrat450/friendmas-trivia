"""Local dev server for FriendMas Trivia.

Serves the site on your network (so phones on the same Wi-Fi can join) and lets the
admin page save trivia files straight into ./data/ instead of committing to GitHub.

    python server.py            # port 8080
    python server.py 9000       # custom port
"""
import http.server
import json
import os
import socket
import sys
from urllib.parse import urlparse, parse_qs

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(ROOT, 'data')
CONFIG = os.path.join(ROOT, 'js', 'config.js')  # changing the admin password rewrites its hash
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8080


def safe_data_path(rel):
    full = os.path.normpath(os.path.join(ROOT, rel))
    if not full.startswith(DATA + os.sep) and full != CONFIG:
        return None
    return full


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def log_message(self, fmt, *args):
        if '/api/' in self.path or args[1:2] and str(args[1])[0] in '45':
            super().log_message(fmt, *args)

    def _json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if urlparse(self.path).path == '/api/ping':
            return self._json(200, {'ok': True, 'lan': f'http://{lan_ip()}:{PORT}/'})
        return super().do_GET()

    def _target(self):
        u = urlparse(self.path)
        if u.path != '/api/file':
            return None
        rel = parse_qs(u.query).get('path', [''])[0]
        return safe_data_path(rel)

    def do_PUT(self):
        path = self._target()
        if not path:
            return self._json(400, {'error': 'bad path'})
        length = int(self.headers.get('Content-Length', 0))
        data = self.rfile.read(length)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'wb') as f:
            f.write(data)
        self._json(200, {'ok': True})

    def do_DELETE(self):
        path = self._target()
        if not path:
            return self._json(400, {'error': 'bad path'})
        if os.path.exists(path):
            os.remove(path)
            return self._json(200, {'ok': True})
        self._json(404, {'error': 'not found'})


def lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(('8.8.8.8', 80))
        return s.getsockname()[0]
    except OSError:
        return '127.0.0.1'
    finally:
        s.close()


if __name__ == '__main__':
    Handler.extensions_map.update({'.js': 'text/javascript', '.mjs': 'text/javascript'})
    httpd = http.server.ThreadingHTTPServer(('0.0.0.0', PORT), Handler)
    ip = lan_ip()
    print(f'FriendMas Trivia running:')
    print(f'  This PC:      http://localhost:{PORT}/')
    print(f'  Phones/Wi-Fi: http://{ip}:{PORT}/')
    print(f'  Host screen:  http://localhost:{PORT}/host.html   (use localhost on this PC - login needs it)')
    print(f'  Admin:        http://localhost:{PORT}/admin.html')
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
