"""Run a personal CaptionCue instance on loopback with python -m captioncue."""
import argparse
import json
import os
import secrets
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from dotenv import load_dotenv

from . import assistant, jobs, questions, signspeak

ROOT = Path(__file__).resolve().parent
FILES = {'/': ('index.html', 'text/html'), '/app.js': ('app.js', 'text/javascript'),
         '/asl.js': ('asl.js', 'text/javascript'), '/style.css': ('style.css', 'text/css')}
_sessions = {}
_lock = threading.Lock()
for script in ('reading.js', 'study.js', 'editor.js', 'guide.js', 'questions.js'):
    FILES['/' + script] = (script, 'text/javascript')
for extension in ('mp4', 'webm'):
    FILES['/example.' + extension] = ('example.' + extension, 'video/' + extension)
    FILES['/question.' + extension] = ('question.' + extension, 'video/' + extension)
WEB = ROOT.parent / 'web'
for family in ('atkinson-hyperlegible', 'lexend', 'opendyslexic'):
    for weight in (400, 700):
        path = f'fonts/{family}-{weight}.woff2'
        FILES['/' + path] = (WEB / path, 'font/woff2')
for asset in (WEB / 'vendor/katex').rglob('*'):
    kind = {'.woff2':'font/woff2', '.js':'text/javascript', '.css':'text/css'}.get(asset.suffix)
    if kind:
        FILES['/' + asset.relative_to(WEB).as_posix()] = (asset, kind)


def typewell(action, data):
    # Optional adapter. Notes, ASR, imports and other streams never load the campus application.
    from captionist.web_reader_source import WebReader

    now = time.monotonic()
    with _lock:
        for key, (source, seen) in list(_sessions.items()):
            if now - seen > 180:
                source.stop()
                del _sessions[key]
        if action == 'start':
            link = data.get('link')
            if not isinstance(link, str) or len(_sessions) >= 12:
                raise ValueError('Unable to open a new reader.')
            source = WebReader()
            source.start(link)
            key = secrets.token_urlsafe(24)
            _sessions[key] = source, now
            return {'session': key}
        key = data.get('session')
        if not isinstance(key, str) or key not in _sessions:
            raise ValueError('Reader expired. Connect again.')
        source, _ = _sessions[key]
        if action == 'stop':
            source.stop()
            del _sessions[key]
            return {}
        _sessions[key] = source, now
        snap = source.snapshot()
        return {'text': ''.join(run['text'] for run in snap['runs']), 'status': snap['status'],
                'classNumber': snap['classNumber']}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def send_body(self, body, content_type, status=200):
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('X-Frame-Options', 'DENY')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.end_headers()
        self.wfile.write(body)

    def send(self, data, status=200):
        self.send_body(json.dumps(data).encode(), 'application/json', status)

    def do_GET(self):
        if self.path == '/api/signing':
            return self.send({'configured': bool(os.getenv('SIGNSPEAK_API_KEY', '').strip())})
        if self.path == '/api/providers':
            return self.send(assistant.providers())
        if self.path not in FILES:
            return self.send({}, 404)
        name, kind = FILES[self.path]
        self.send_body((ROOT / name).read_bytes(), kind + ('; charset=utf-8' if kind.startswith('text/') else ''))

    def do_POST(self):
        port = self.server.server_port
        if (self.headers.get('Host') not in (f'localhost:{port}', f'127.0.0.1:{port}')
                or self.headers.get_content_type() != 'application/json'
                or self.headers.get('Sec-Fetch-Site', 'same-origin') != 'same-origin'):
            return self.send({'error': 'Open CaptionCue on localhost.'}, 403)
        try:
            size = int(self.headers.get('Content-Length', 0))
            ai_request = self.path in ('/api/ask', '/api/notes')
            limit = 5000000 if ai_request else 8192
            if self.path in ('/api/translate', '/api/speech'):
                limit = questions.REQUEST_LIMIT if self.path == '/api/translate' else 65536
            if not 0 < size <= limit:
                raise ValueError('Invalid request size.')
            data = json.loads(self.rfile.read(size))
            if not isinstance(data, dict):
                raise ValueError('Expected an object.')
            if ai_request:
                return self.send(assistant.respond(self.path[5:], data))
            if self.path == '/api/progress':
                return self.send({'stage': jobs.progress(data.get('token'))})
            if self.path in ('/api/asl', '/api/translate'):
                with jobs.tracking(self.headers.get('Idempotency-Key')):
                    if self.path == '/api/asl':
                        return signspeak.replay(self, data)
                    return questions.respond(self, data, False)
            if self.path == '/api/speech':
                return questions.respond(self, data, True)
            if self.path in ('/api/typewell/start', '/api/typewell/read', '/api/typewell/stop'):
                return self.send(typewell(self.path.split('/')[-1], data))
            self.send({}, 404)
        except assistant.ai.AIError as error:
            self.send({'error': str(error)}, 502)
        except (UnicodeError, RecursionError):
            self.send({'error': 'Invalid input.'}, 400)
        except ValueError as error:
            self.send({'error': str(error)}, 400)


def main():
    parser = argparse.ArgumentParser(description='CaptionCue personal notebook')
    parser.add_argument('--port', type=int, default=8770)
    parser.add_argument('--open', action='store_true', help='Open the notebook in your browser')
    args = parser.parse_args()
    load_dotenv(ROOT / '.env')
    load_dotenv(ROOT.parent / '.env')
    with ThreadingHTTPServer(('127.0.0.1', args.port), Handler) as server:
        url = f'http://127.0.0.1:{server.server_port}/'
        print(f'CaptionCue: {url}', flush=True)
        if args.open:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    main()
