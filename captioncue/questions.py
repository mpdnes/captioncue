"""ASL questions and optional speech. Keep webcam data in memory only."""
import base64
import io
import json
import threading
import time
from http.client import HTTPException
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import Request, build_opener

from .assistant import NoRedirect
from .signspeak import api_key

ROOT = 'https://api.sign-speak.com/v1'
MAX_VIDEO = 16 * 1024 * 1024
REQUEST_LIMIT = 4 * ((MAX_VIDEO + 2) // 3) + 65536
LIMIT = threading.BoundedSemaphore(2)
_client = build_opener(NoRedirect())


class QuestionError(Exception):
    pass


def request(key, path, payload=None):
    audio = path == '/audio/speech'
    headers = {'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json',
               'Accept': 'audio/mpeg' if audio else 'application/json'}
    body = json.dumps(payload).encode() if payload is not None else None
    with _client.open(Request(ROOT + path, body, headers), timeout=35) as response:
        if audio:
            sound = response.read(8 * 1024 * 1024 + 1)
            if (not sound or len(sound) > 8 * 1024 * 1024
                    or response.headers.get_content_type() != 'audio/mpeg'):
                raise QuestionError('No playable audio returned. Try the device voice.')
            return sound
        return json.load(response)


def finalize_video(raw, mime):
    """MediaRecorder can omit duration and seek tables. Remux just the video track."""
    import av

    result = io.BytesIO()
    container = 'webm' if mime == 'video/webm' else 'mp4'
    try:
        with av.open(io.BytesIO(raw), format=container) as source, av.open(
                result, mode='w', format=container) as dest:
            track = source.streams.video[0]
            output = dest.add_stream_from_template(track)
            frames = 0
            for packet in source.demux(track):
                if packet.dts is None:
                    continue
                if packet.dts * packet.time_base > 50:
                    raise ValueError()
                packet.stream = output
                dest.mux(packet)
                frames += 1
            if frames < 2:
                raise ValueError()
    except (av.error.FFmpegError, ValueError, IndexError, OverflowError):
        raise ValueError('Could not read this recording. Try recording again.') from None
    return base64.b64encode(result.getvalue()).decode('ascii')


def translate(key, data):
    clip, mime, context = data.get('video'), data.get('mime'), data.get('context', '')
    if not isinstance(context, str) or len(context) > 1500:
        raise ValueError('Keep the context under 1,501 characters.')
    if mime not in ('video/mp4', 'video/webm') or not isinstance(clip, str):
        raise ValueError('Record an MP4 or WebM video.')
    try:
        raw = base64.b64decode(clip, validate=True)
    except ValueError:
        raise ValueError('Invalid camera recording.') from None
    signature = raw[4:8] == b'ftyp' if mime == 'video/mp4' else raw.startswith(b'\x1aE\xdf\xa3')
    if not signature or len(raw) > MAX_VIDEO:
        raise ValueError('Record a shorter clip in MP4 or WebM format (16 MB maximum).')
    payload = {'model': 'iris.5.glance', 'input': {'data': finalize_video(raw, mime), 'mime_type': mime}}
    if context.strip():
        payload['hint'] = context.strip()
    path = '/sign/translations'
    job = request(key, path, payload)
    deadline = time.monotonic() + 100
    while job['status'] in ('queued', 'in_progress'):
        if time.monotonic() >= deadline:
            raise QuestionError('Translation timed out. Try a shorter question.')
        time.sleep(1)
        job = request(key, path + '/' + quote(job['id'], safe=''))
    if job['status'] != 'completed':
        raise QuestionError('IRIS 5 could not translate this clip. Please sign again or type your question.')
    text = job.get('text')
    if not isinstance(text, str) or not text.strip():
        raise QuestionError('No signing recognized. Check that your face and hands are visible.')
    return text.strip()


def speech(key, data):
    voice, text = data.get('voice'), data.get('text')
    if voice not in ('default-female', 'default-male'):
        raise ValueError('Choose a Sign-Speak voice.')
    if not isinstance(text, str) or not 0 < len(text.strip()) <= 4096:
        raise ValueError('Enter a question of up to 4,096 characters.')
    return request(key, '/audio/speech', {'model': 'tts.1', 'input': text.strip(), 'voice': voice})


def respond(handler, data, audio):
    key = api_key(data)
    if not key:
        return handler.send({'error': 'Open Sign-Speak settings to enter a v1 key.'}, 503)
    if not LIMIT.acquire(blocking=False):
        return handler.send({'error': 'Another request is running. Try again shortly.'}, 429)
    try:
        if audio:
            return handler.send_body(speech(key, data), 'audio/mpeg')
        return handler.send({'text': translate(key, data)})
    except HTTPError as exc:
        message = {401: 'Check your Sign-Speak v1 key.', 403: 'Check your Sign-Speak access.',
                   429: 'Sign-Speak usage limit reached. Try again later.',
                   413: 'The recording is too large. Try a shorter question.'}.get(exc.code)
        return handler.send({'error': message or 'Sign-Speak declined this request. Check your input and try again.'},
                            429 if exc.code == 429 else 502)
    except QuestionError as exc:
        return handler.send({'error': str(exc)}, 502)
    except (OSError, HTTPException, KeyError, TypeError, json.JSONDecodeError):
        return handler.send({'error': 'Could not complete the Sign-Speak request. Please try again.'}, 502)
    finally:
        LIMIT.release()
