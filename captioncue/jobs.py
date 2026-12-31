"""Resume Sign-Speak jobs without retaining credentials, captions or recording bytes."""
import hashlib
import json
import threading
import time
import uuid
from collections import OrderedDict
from contextlib import contextmanager
from urllib.parse import quote
from urllib.request import Request, build_opener

from .assistant import NoRedirect

ROOT = 'https://api.sign-speak.com/v1'
_client = build_opener(NoRedirect())
_lock = threading.Lock()
_recent = OrderedDict()
_stages = {}


@contextmanager
def tracking(token):
    """Expose only a short stage name, only while the local request is running."""
    with _lock:
        owner = bool(token) and token not in _stages
        if owner:
            _stages[token] = 'preparing'
    try:
        yield
    finally:
        if owner:
            with _lock:
                _stages.pop(token, None)


def report(token, stage):
    with _lock:
        if token in _stages:
            _stages[token] = stage


def progress(token):
    if not isinstance(token, str):
        raise ValueError('Invalid request identifier.')
    with _lock:
        return _stages.get(token)


class FailedJob(Exception):
    """The job ended without a result. A retry needs a new job."""


def remaining(deadline, maximum):
    seconds = deadline - time.monotonic()
    if seconds <= 0:
        raise TimeoutError()
    return min(maximum, seconds)


def run(key, path, payload, token, deadline, interval=1):
    """Use GET on a known job. After a lost POST response, replay the same create key."""
    if token is None:
        token = str(uuid.uuid4())
    if not isinstance(token, str) or len(token) != 36 or str(uuid.UUID(token)) != token.lower():
        raise ValueError('Invalid request identifier.')

    body = json.dumps(payload).encode()
    fingerprint = hashlib.sha256(json.dumps([key, path, token]).encode())
    fingerprint.update(body)
    identity = fingerprint.digest()
    with _lock:
        job_id = _recent.get(identity)

    report(token, 'resuming' if job_id else 'sending')
    while True:
        headers = {'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json'}
        url = ROOT + path
        if job_id:
            url += '/' + quote(job_id, safe='')
        else:
            headers['Idempotency-Key'] = token
        req = Request(url, None if job_id else body, headers)
        with _client.open(req, timeout=remaining(deadline, 15 if job_id else 35)) as response:
            job = json.load(response)
        if not isinstance(job, dict):
            raise ValueError('Invalid Sign-Speak response.')
        if not job_id and isinstance(job.get('id'), str) and job['id']:
            job_id = job['id']
            with _lock:
                _recent[identity] = job_id
                if len(_recent) > 128:
                    _recent.popitem(last=False)
        if job['status'] not in ('queued', 'in_progress'):
            return job
        report(token, job['status'])
        if not job_id:
            raise ValueError('Missing Sign-Speak job ID.')
        time.sleep(remaining(deadline, interval))
