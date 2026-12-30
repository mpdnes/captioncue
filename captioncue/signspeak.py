"""On-demand English caption excerpts to ASL. No transcript or video cache on disk."""
import io
import json
import os
import threading
import time
from http.client import HTTPException
from urllib.error import HTTPError
from urllib.parse import quote, urlsplit
from urllib.request import Request, urlopen

GENERATIONS = 'https://api.sign-speak.com/v1/sign/generations'
MAX_CHARS = 500
MAX_BYTES = 64 * 1024 * 1024
_lock = threading.Lock()
_active = set()


class GenerationError(Exception):
    pass


def browser_video(video, webm=False):
    """Convert Sign-Speak's H.264 4:4:4 to 4:2:0 without writing class media to disk."""
    try:
        import av
    except ImportError:
        raise GenerationError('Install the video dependency with python -m pip install av and restart CaptionCue.') from None

    result = io.BytesIO()
    try:
        with av.open(io.BytesIO(video), format='mp4') as source, av.open(
                result, mode='w', format='webm' if webm else 'mp4') as target:
            track = source.streams.video[0]
            out = target.add_stream('libvpx' if webm else 'libx264', rate=track.average_rate or 40)
            out.width, out.height = track.width, track.height
            out.pix_fmt = 'yuv420p'
            if webm:
                out.bit_rate = 2_500_000
                out.options = {'deadline': 'realtime', 'cpu-used': '5'}
            else:
                out.options = {'profile': 'baseline', 'preset': 'veryfast', 'crf': '18'}
            for frame in source.decode(track):
                converted = frame.reformat(format='yuv420p')
                converted.pict_type = 0
                target.mux(out.encode(converted))
            target.mux(out.encode())
    except (av.error.FFmpegError, ValueError, IndexError, OverflowError):
        raise GenerationError('Could not convert the ASL clip for playback. Try another passage.') from None
    if not result.tell():
        raise GenerationError('Sign-Speak returned an empty video.')
    return result.getvalue()


def _job(key, path='', body=None):
    headers = {'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json'}
    request = Request(GENERATIONS + path, body, headers)
    with urlopen(request, timeout=15) as response:
        return json.load(response)


def generate(text, key):
    body = json.dumps({'model': 'slg.3.md', 'avatar': 'default-female',
                       'input': {'text': text}}).encode()
    job = _job(key, body=body)
    deadline = time.monotonic() + 100
    while job['status'] in ('queued', 'in_progress'):
        if time.monotonic() >= deadline:
            raise GenerationError('Signing took too long. Try a shorter passage.')
        time.sleep(1.5)
        job = _job(key, '/' + quote(job['id'], safe=''))
    if job['status'] != 'completed':
        raise GenerationError('Sign-Speak could not sign this passage. Try a shorter selection.')

    # The short-lived file URL needs no API credentials. Never forward the bearer header.
    url = job['output']['url']
    if urlsplit(url).scheme != 'https':
        raise GenerationError('Invalid Sign-Speak video link.')
    with urlopen(url, timeout=35) as response:
        video = response.read(MAX_BYTES + 1)
    if len(video) > MAX_BYTES:
        raise GenerationError('Video is too large. Select a shorter passage.')
    if video[4:8] != b'ftyp':
        raise GenerationError('Sign-Speak returned an unreadable video.')
    return video


def api_key(data):
    key = data.get('key', '')
    if not isinstance(key, str) or len(key) > 4096 or (key and (not key.isascii() or not key.isprintable())):
        raise ValueError('Check the Sign-Speak API key.')
    return key.strip() or os.getenv('SIGNSPEAK_API_KEY', '').strip()


def replay(handler, data):
    """At most one generation per local client."""
    if handler.client_address[0] not in ('127.0.0.1', '::1', '::ffff:127.0.0.1'):
        return handler.send(dict(error='ASL requires localhost.'), 403)
    if handler.headers.get_content_type() != 'application/json' or handler.headers.get('Sec-Fetch-Site') == 'cross-site':
        return handler.send(dict(error='Use the reader to request ASL.'), 403)
    text = data.get('text') if isinstance(data, dict) else None
    if not isinstance(text, str) or not 0 < len(text.strip()) <= MAX_CHARS:
        raise ValueError(f'Select between 1 and {MAX_CHARS} characters.')
    key = api_key(data)
    if not key:
        return handler.send(dict(error='Open Sign-Speak settings to add an API key for ASL.'), 503)
    user = handler.client_address[0]
    with _lock:
        if user in _active:
            return handler.send(dict(error='ASL generation is busy. Try again in a moment.'), 429)
        _active.add(user)
    try:
        webm = handler.headers.get('Accept') == 'video/webm'
        video = browser_video(generate(text.strip(), key), webm)
    except HTTPError as error:
        if error.code == 429:
            return handler.send(dict(error='Sign-Speak usage limit reached. Try again later.'), 429)
        if error.code in (401, 403):
            return handler.send(dict(error='Check your Sign-Speak v1 API access.'), 503)
        return handler.send(dict(error='Sign-Speak could not process this passage.'), 502)
    except GenerationError as error:
        return handler.send(dict(error=str(error)), 502)
    except (OSError, HTTPException, ValueError, KeyError, TypeError):
        return handler.send(dict(error='Could not retrieve the ASL video. Try again.'), 502)
    finally:
        with _lock:
            _active.discard(user)
    handler.send_body(video, 'video/webm' if webm else 'video/mp4')
