"""Read the formatted stream exposed by a TypeWell web-reader session."""
import re
import subprocess
import threading
import time
import urllib.parse
import uuid
from collections import deque, namedtuple

from . import settings

MAX_ERASURES = 20_000      # per stream: about the deletions of a long class
Erasure = namedtuple('Erasure', 'time index removed followed')


def parse_link(value):
    value = value.strip()
    if not re.match(r'^https?://', value, re.I):
        value = 'https://' + value
    u = urllib.parse.urlsplit(value)
    if u.scheme != 'https' or not re.fullmatch(r'[a-z0-9-]+\.typewell\.com', u.hostname or '') or u.port or u.username or u.password:
        raise ValueError('Enter an HTTPS TypeWell reader link, such as east.typewell.com/abcdefgh.')
    code = u.path.strip('/').lower()
    if not re.fullmatch(r'[a-z0-9]{8}', code):
        raise ValueError('Enter the reader link ending in its eight-character code.')
    return u.hostname, code


class Decoder:
    """TypeWell's edit stream as a list of (character, style, arrival time) tuples.

    The arrival time (time.time(), seconds) is when the captionist typed that character; an edited
    character takes the time of the edit. It lets other sources (the room listener) line their
    words up against the captionist's.

    `erasures` keeps the newest deletions as Erasure(time, index, removed text, whether
    finished text followed it), which the evaluator turns into a count of visible fixes."""

    def __init__(self, clock=time.time):
        self.clock = clock
        self.characters = []
        self.cursor = 0
        self.style = 0
        self.pending = bytearray()
        self.low = None         # lowest character index changed since take_low()
        self.returns = 0        # byte 13 (Return) count; its character is dropped
        self.erasures = deque(maxlen=MAX_ERASURES)

    def touch(self, index):
        if self.low is None or index < self.low:
            self.low = index

    def take_low(self):
        """The lowest index edited since last asked (None if untouched), so a reader
        can re-read the text from there instead of from the start."""
        low, self.low = self.low, None
        return low

    def feed(self, data):
        self.pending.extend(data)
        pos = 0
        now = self.clock()

        def byte():
            nonlocal pos
            if pos >= len(self.pending):
                raise EOFError
            n = self.pending[pos]
            pos += 1
            return n

        def integer():
            n = shift = 0
            while True:
                b = byte()
                n |= (b & 127) << shift
                shift += 7
                if b >= 128:
                    return -(n & ~(1 << (shift - 1))) if n & (1 << (shift - 1)) else n
                if shift > 35:
                    raise ValueError('Invalid edit command')

        while pos < len(self.pending):
            start = pos
            try:
                b = byte()
                if b == 250:
                    flags = byte()
                    if flags & 128:
                        while byte() not in (0, 254):
                            pass
                    self.style = flags
                elif b == 255:
                    move, count = integer(), integer()
                    self.cursor = max(0, min(len(self.characters), self.cursor + move))
                    if count > 0:
                        self.touch(self.cursor)
                        self.erased(now, self.cursor, count)
                        del self.characters[self.cursor:self.cursor + count]
                elif b == 8:
                    if self.cursor:
                        self.cursor -= 1
                        self.touch(self.cursor)
                        self.erased(now, self.cursor, 1)
                        del self.characters[self.cursor]
                elif b == 249:
                    self.characters.clear()
                    self.cursor = 0
                    self.touch(0)
                elif b == 13:
                    self.returns += 1
                elif b in (0, 248, 251, 252, 253, 254):
                    pass
                else:
                    raw = bytearray([b])
                    length = 2 if 192 <= b <= 223 else 3 if 224 <= b <= 239 else 4 if 240 <= b <= 247 else 1
                    for _ in range(length - 1):
                        next_byte = byte()
                        if next_byte == 251:
                            next_byte = byte()
                        raw.append(next_byte)
                    ch = raw.decode('utf-8', errors='replace')
                    self.touch(self.cursor)
                    self.characters.insert(self.cursor, (ch, self.style, now))
                    self.cursor += 1
            except EOFError:
                pos = start
                break
        del self.pending[:pos]

    def erased(self, now, index, count):
        """Note a deletion of `count` characters at `index`, before it happens."""
        end = index + count
        removed = ''.join(c for c, *_ in self.characters[index:end])
        followed = any(not c.isspace() for c, *_ in self.characters[end:end + 40])
        if removed:
            self.erasures.append(Erasure(now, index, removed, followed))

    def runs(self):
        out = []
        for ch, style, _ in self.characters:
            if out and out[-1]['style'] == style:
                out[-1]['text'] += ch
            else:
                out.append({'text': ch, 'style': style})
        return out

    def words(self):
        """The text as [{'text', 'time'}] words, each timed by its first character."""
        out = []
        word = []
        for ch, _, typed in self.characters:
            if ch.isspace():
                if word:
                    out.append({'text': ''.join(c for c, _ in word), 'time': word[0][1]})
                    word = []
            else:
                word.append((ch, typed))
        if word:
            out.append({'text': ''.join(c for c, _ in word), 'time': word[0][1]})
        return out


def paragraphs_of(characters):
    """Timed (ch, style, time) characters as [{'text', 'time'}] paragraphs: split at line breaks,
    blank ones dropped (as the reader page splits them), each timed by its first letter (None
    when that letter came in the backlog, before this server was watching)."""
    out = []
    text, first, started = [], None, False
    for ch, _, typed in [*characters, ('\n', 0, None)]:
        if ch == '\n':
            joined = ''.join(text).strip()
            if joined:
                out.append({'text': joined, 'time': first})
            text, first, started = [], None, False
            continue
        text.append(ch)
        if not started and not ch.isspace():
            first, started = typed, True
    return out


def new_reader_id():
    return str(uuid.uuid4().int % 10**15)


def fetch_lines(host, code, position, session, rid, attempt):
    """One poll of a reader link. Lines: position, session id, transcriber status,
    then one "<stream id> <hex bytes>" line per stream that has new bytes."""
    query = urllib.parse.urlencode({'c': code, 'pos': position, 'sid': session, 'rid': rid, 'try': attempt})
    # TypeWell's servers omit their intermediate certificate; Linux curl
    # needs it supplied (CAPTIONIST_CA_BUNDLE = system CAs + that intermediate).
    bundle = settings.ca_bundle()
    result = subprocess.run(['curl', '--silent', '--show-error', '--fail', '--max-time', '18',
                             *(['--cacert', bundle] if bundle else []),
                             f'https://{host}/getbytes?{query}'], capture_output=True, timeout=20, check=True)
    lines = result.stdout.decode('utf-8').splitlines()
    if len(lines) < 2:
        raise ValueError('Invalid response from TypeWell')
    return lines


CHAT_NAME = 'Speed Drills'
MAX_CHAT = 500      # characters; TypeWell's limit is unknown, so results stay short


def send_chat(host, code, text, name=CHAT_NAME):
    """Post one line to a reader link's chat, which the captionist sees in TypeWell.
    The web reader sends `[name] text`; the bracketed part shows as the sender. TypeWell keeps
    line breaks and blank lines, so a message may have several lines, and each one ends with a
    blank line to keep it apart from the next. Blank lines inside it and stray spaces are dropped;
    there is no known way to clear the chat short of a new TypeWell session. Other control
    characters (backspace, delete) don't edit anything: TypeWell draws them as boxes, so they go."""
    text = ''.join(c for c in str(text) if c == '\n' or c.isprintable() or c.isspace())
    lines = (' '.join(line.split()) for line in text.splitlines())
    text = '\n'.join(line for line in lines if line)[:MAX_CHAT] + '\n\n'
    query = urllib.parse.urlencode({'c': code, 'msg': f'[{name}] {text}'}, quote_via=urllib.parse.quote)
    bundle = settings.ca_bundle()
    subprocess.run(['curl', '--silent', '--show-error', '--fail', '--max-time', '10',
                    *(['--cacert', bundle] if bundle else []),
                    f'https://{host}/sendchat?{query}'], capture_output=True, timeout=12, check=True)

IDLE_SECONDS = 300      # stop polling TypeWell once no page has asked for this long
SOURCES = ('listener', 'ai')    # who else may add pieces next to the captionist's text
MAX_PIECES = 5000               # per session; the oldest go first
MAX_PIECE_LENGTH = 4000
PIECES_PER_SNAPSHOT = 200
BACKLOG_WAIT = 1.5              # seconds: an answer slower than this waited for typing
BACKLOG_BYTES = 256             # an answer smaller than this is typing, not the backlog
NEW_CLASS_DROP = 200            # characters: the text shrinking by this much (to under half) may be a new class
SAME_START = 200                # ... unless, once TypeWell has resent it, it still starts the same way


def is_new_class(before, text):
    """Whether `text` is a different class from `before`, the text it replaced: it does not begin as
    `before` did. TypeWell resends the whole text when its session changes, so a class carrying on
    begins the same; a cleared screen or a new class does not."""
    n = min(len(before), SAME_START)
    return text[:n] != before[:n]


class WebReader:
    """One class meeting: a reader link polled in a background thread, plus pieces other sources
    (the room listener, AI) add beside the captionist's text.

    The captionist's text is `runs` (styled, for display) and `words` (timed, for lining other
    sources up against it). A piece is {id, source, text, start, end}: times are time.time()
    seconds and ids only grow, so a page asks for the pieces after the last id it has.
    snapshot() is how a page reads it; a reader nobody has read for IDLE_SECONDS stops polling
    and resumes on the next snapshot().

    The same link serves class after class. When the captionist's text is cleared or replaced by
    a different text (a new TypeWell session), a new class has begun: class_number goes up, the
    last class's pieces and notes are dropped, and each of on_new_class is called (the chat)."""

    def __init__(self):
        self.lock = threading.Lock()
        self.generation = 0
        self.class_number = 1
        self.on_new_class = []  # callables, called (without the lock) when a new class begins
        self.status = 'Not connected'
        self.runs = []
        self.words = []
        self.paragraphs = []
        self.pieces = []
        self.last_piece = 0
        self.notes = None       # the AI's notes on this class (class_ai.NoteTaker), shared by its readers
        self.notes_version = 0
        self.link = None        # (host, code) while connected, even when paused
        self.polling = False
        self.seen = time.monotonic()

    def start(self, link):
        host, code = parse_link(link)
        with self.lock:
            self.link = host, code
            self._clear()
            self._begin('Connecting to TypeWell…')

    def _begin(self, status):
        """Start a poll thread for self.link. Call with the lock held."""
        self.generation += 1
        self.polling = True
        self.status = status
        self.seen = time.monotonic()
        threading.Thread(target=self._poll, args=(*self.link, self.generation), daemon=True).start()

    def stop(self):
        with self.lock:
            self.generation += 1
            self.link = None
            self.polling = False
            self._clear()
            self.status = 'Not connected'

    def _clear(self):
        self.runs = []
        self.words = []
        self.paragraphs = []
        self.pieces = []
        self.notes = None
        self.notes_version += 1

    def add_piece(self, source, text, start, end=None):
        """Add a piece from another source; returns it. Ignored (None) while not connected."""
        if source not in SOURCES:
            raise ValueError(f'Unknown source: {source}')
        text = str(text).strip()[:MAX_PIECE_LENGTH]
        start = float(start)
        end = start if end is None else max(start, float(end))
        with self.lock:
            if not self.link or not text:
                return None
            self.last_piece += 1
            piece = {'id': self.last_piece, 'source': source, 'text': text, 'start': start, 'end': end}
            self.pieces.append(piece)
            del self.pieces[:-MAX_PIECES]
            return dict(piece)

    def snapshot(self, after=None):
        """What a page shows. With `after` (a piece id), also the pieces added since it."""
        with self.lock:
            self.seen = time.monotonic()
            if self.link and not self.polling:
                self._begin('Reconnecting to TypeWell…')
            snap = {'status': self.status, 'runs': self.runs, 'generation': self.generation,
                    'connected': self.link is not None, 'host': self.link[0] if self.link else '',
                    'paraTimes': [p['time'] for p in self.paragraphs], 'notes': self.notes_version,
                    'classNumber': self.class_number}
            if after is not None:
                newer = [dict(p) for p in self.pieces if p['id'] > after]
                snap['pieces'] = newer[-PIECES_PER_SNAPSHOT:]
            return snap

    def class_text(self):
        """(paragraphs, pieces) as they are now: the captionist's [{'text', 'time'}] and the others' pieces."""
        with self.lock:
            return [dict(p) for p in self.paragraphs], [dict(p) for p in self.pieces]

    def set_notes(self, notes, class_number=None):
        """Replace the AI's notes (ignored once disconnected, or when written for an earlier class)."""
        with self.lock:
            if self.link and class_number in (None, self.class_number):
                self.notes = notes
                self.notes_version += 1

    def get_notes(self):
        with self.lock:
            return self.notes_version, self.notes

    def captionist_words(self):
        """The captionist's text as timed words: [{'text', 'time'}]."""
        with self.lock:
            return list(self.words)

    def _idle(self, generation):
        """True (and polling marked stopped) when no page has read this reader for a while."""
        with self.lock:
            if generation != self.generation:
                return True
            if time.monotonic() - self.seen > IDLE_SECONDS:
                self.polling = False
                self.status = 'Paused while no page is open'
                return True
            return False

    def _poll(self, host, code, generation):
        position, session = '0', '0'
        rid = new_reader_id()
        decoders = {}
        attempt = 0
        # Text typed before we started watching has no time we could know. TypeWell sends that
        # backlog at once, in a few large answers; once an answer had to wait, or brought only
        # a little, we have caught up and what arrives is being typed now.
        backlog = [True]

        def clock():
            return None if backlog[0] else time.time()
        had = ''            # the captionist's text after the last answer
        before = None       # the text before it shrank a lot, until we know whether this is a new class
        while True:
            if self._idle(generation):
                return
            attempt += 1
            try:
                asked = time.monotonic()
                lines = fetch_lines(host, code, position, session, rid, attempt)
                waited = time.monotonic() - asked
                if session != lines[1]:
                    decoders.clear()
                    backlog[0] = True
                position, session = lines[:2]
                streams = [line.split(' ', 1) for line in lines[3:] if line]
                size = sum(len(encoded) // 2 for _, encoded in streams)
                backlog[0] = backlog[0] and waited < BACKLOG_WAIT and size >= BACKLOG_BYTES
                for ident, encoded in streams:
                    decoders.setdefault(ident, Decoder(clock)).feed(bytes.fromhex(encoded))
                characters = [c for decoder in decoders.values() for c in decoder.characters]
                text = ''.join(ch for ch, _, _ in characters)
                if before is None and len(had) - len(text) >= NEW_CLASS_DROP and len(text) < len(had) / 2:
                    before = had
                new_class = False
                if before is not None and not backlog[0]:      # whatever TypeWell resends has arrived
                    new_class, before = is_new_class(before, text), None
                had = text
                with self.lock:
                    if generation != self.generation:
                        return
                    if new_class:
                        self.class_number += 1
                        self.pieces = []
                        self.notes = None
                        self.notes_version += 1
                    self.runs = [run for decoder in decoders.values() for run in decoder.runs()]
                    self.words = [word for decoder in decoders.values() for word in decoder.words()]
                    self.paragraphs = paragraphs_of(characters)
                    self.status = 'Connected to TypeWell' if len(lines) >= 3 and lines[2].strip() else 'Waiting for transcriber'
                if new_class:
                    print(f'Reader: a new class began on {host}', flush=True)    # never the code: it is a secret
                    for callback in list(self.on_new_class):
                        callback()
            except (OSError, subprocess.SubprocessError, UnicodeError, ValueError):
                with self.lock:
                    if generation != self.generation:
                        return
                    self.status = 'Connection problem; retrying…'
                time.sleep(2)
