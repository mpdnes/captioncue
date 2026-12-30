"""AI for a class in progress: live notes and answers to students' questions, from a chat model
on an OpenAI-style server (RIT's GenAI, POST <base>/chat/completions).

Set in the server's environment (the AI_* names fall back to the TTS_* ones, which already point
at RIT's GenAI server on ciiics):
  CAPTIONIST_AI_BASE_URL   e.g. https://api.genai.gccis.rit.edu/v1
  CAPTIONIST_AI_API_KEY    the bearer key
  CAPTIONIST_AI_MODEL      default gemma4:latest

What is sent: the class's captions and what the room listener heard (with paragraph numbers and
times), the notes so far, and a student's question. The key stays on the server.

Notes are made once per class session, not per student: a NoteTaker thread watches the session
and, when enough new text has arrived, sends the notes so far plus the new paragraphs. The model
replies with only what the new text adds, and the server merges that in (merge_notes), so nothing
noted earlier can be lost to a model that forgets. The notes are kept on the session
(WebReader.set_notes) and every reader of that link sees the same notes. Math in notes and
answers is LaTeX between \\( and \\), which the page draws."""
import copy
import json
import re
import threading
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from . import settings

MAX_REPLY_BYTES = 400_000
ASK_TRANSCRIPT_CHARS = 60_000       # the newest part of the class goes with a question
MAX_QUESTION = 1000
MAX_HISTORY = 6
LIMITS = {'announcements': 30, 'terms': 60, 'examples': 30, 'questions': 60}
MAX_TOPICS = 30
MAX_POINTS = 60                     # in one topic
MAX_STEPS = 20                      # in one worked example
MAX_NOTE_TEXT = 500
MAX_TITLE = 100
MAX_SUMMARY = 240
EMPTY_NOTES = {'announcements': [], 'topics': [], 'terms': [], 'examples': [], 'questions': []}


class AIError(Exception):
    """The model could not be asked or gave nothing usable; the message is for the page."""


def available():
    return bool(settings.ai_base_url() and settings.ai_api_key())


def chat(messages, max_tokens=1200, json_mode=False, timeout=90, server=None):
    """The model's reply to `messages`, as text. `server` is (base URL, key, model); by default
    the AI_* settings. A thinking model's thinking counts against max_tokens."""
    base_url, api_key, model = server or (settings.ai_base_url(), settings.ai_api_key(), settings.ai_model())
    if not (base_url and api_key):
        raise AIError('AI is not set up on this server.')
    body = dict(model=model, messages=messages, temperature=0.2, max_tokens=max_tokens)
    if json_mode:
        body['response_format'] = {'type': 'json_object'}
    request = Request(base_url + '/chat/completions', data=json.dumps(body).encode('utf-8'),
                      headers={'Authorization': 'Bearer ' + api_key, 'Content-Type': 'application/json'},
                      method='POST')
    try:
        with urlopen(request, timeout=timeout) as response:
            reply = json.loads(response.read(MAX_REPLY_BYTES))
    except HTTPError as error:
        raise AIError(f'The AI server refused the request (HTTP {error.code}).') from None
    except (URLError, TimeoutError, OSError):
        raise AIError('The AI server could not be reached. Try again shortly.') from None
    except ValueError:
        raise AIError('The AI server sent a reply that could not be read.') from None
    try:
        text = reply['choices'][0]['message']['content'] or ''
    except (KeyError, IndexError, TypeError):
        raise AIError('The AI server sent a reply that could not be read.') from None
    text = re.sub(r'<think>.*?</think>', '', text, flags=re.S).strip()
    if not text:
        raise AIError('The AI gave an empty answer. Try again.')
    return text


def clock(seconds):
    return time.strftime('%H:%M', time.localtime(seconds)) if seconds else '--:--'


def class_lines(paragraphs, pieces, first=0):
    """The class as numbered lines, from paragraph index `first` on, with what the room listener
    heard placed after the paragraph it was said during."""
    heard = [p for p in pieces if p['source'] == 'listener']
    lines = []
    for i in range(first, len(paragraphs)):
        para = paragraphs[i]
        lines.append(f'[P{i + 1} {clock(para["time"])}] {para["text"]}')
        until = paragraphs[i + 1]['time'] if i + 1 < len(paragraphs) else None
        for piece in heard:
            if piece['start'] >= (para['time'] or 0) and (until is None or piece['start'] < until):
                lines.append(f'[Heard in the room, during P{i + 1}] {piece["text"]}')
    return lines


# ---------------------------------------------------------------------------- notes

NOTES_SYSTEM = r"""You keep live class notes for deaf and hard-of-hearing college students. Your source is the class's real-time captions (typed meaning-for-meaning by a captionist, in numbered paragraphs) and lines marked "Heard in the room", which a room microphone caught when the captionist missed something.

You are given the notes so far and the captions that came in since. The notes so far are kept as they are: reply with only what the new captions ADD, as one JSON object:
{"topics": [{"id": 2, "summary": "...", "points": [{"text": "...", "p": 41, "room": false}]},
            {"title": "...", "summary": "...", "p": 44, "points": [{"text": "...", "p": 44, "room": false}]}],
 "announcements": [{"text": "...", "p": 7, "room": true}],
 "terms": [{"term": "...", "definition": "...", "p": 2}],
 "examples": [{"id": 1, "steps": ["..."], "answer": "..."},
              {"title": "...", "problem": "...", "p": 30, "steps": ["..."], "answer": ""}],
 "questions": [{"id": 3, "answered": true, "answer": "..."},
               {"text": "...", "p": 52, "answered": false, "answer": ""}]}

Never repeat anything already in the notes. Leave out a list when there is nothing new for it.

- topics: the lesson grouped by subject. To add to a topic already in the notes, give its id and only the new points (and a new summary if the topic has moved on). When the class moves to a different subject, add a topic with no id: a title of a few words ("Glycolysis: the ten steps"), a one-sentence summary, p where it began, and its points. A 50-minute class usually has 4 to 10 topics; never put a whole class under one.
  - points: the main ideas in order, short and clear, one idea each.
- announcements: dates, exams, deadlines, homework, room changes. Only what was actually said.
- terms: subject vocabulary the instructor introduced, defined in plain words as the class used them.
- examples: problems the instructor works through. Each problem is its own example, even a short one done in a line or two. problem: the problem as stated. steps: each step, in order. answer: the result, once it is given. The captions may stop in the middle of a problem: to continue an example already in the notes, give its id and only its new steps, or its answer.
- questions: questions the instructor asks the class that invite students to answer ("What happens if we double the mass?", "Anyone know why?"). Include quick ones ("What's the derivative of x^5?"). Not rhetorical questions the instructor answers in the same breath, and not questions students ask. answered: true once a student or the instructor gives the answer, with answer: that answer, briefly. To mark a question already in the notes as answered, give its id.
- p is the paragraph number the item came from. room is true when it came from a "Heard in the room" line.
- Use only what the class said. Never invent facts, dates or numbers. Leave a list out rather than guess.
- Write for a student reading quickly: plain words, no filler, no "the professor said".
- Math: write it in LaTeX between \( and \), like \(x^2 + 3x - 4 = 0\), \(\frac{\Delta y}{\Delta x}\) or \(\theta_1\), with the words outside. Inside JSON strings every backslash is doubled: "\\(\\frac{a}{b}\\)"."""

LATEX_COMMANDS = set((
    'frac dfrac tfrac sqrt sum prod int iint oint lim log ln exp sin cos tan sec csc cot arcsin arccos arctan '
    'sinh cosh tanh max min det alpha beta gamma Gamma delta Delta epsilon varepsilon zeta eta theta Theta '
    'vartheta iota kappa lambda Lambda mu nu xi Xi pi Pi rho sigma Sigma tau upsilon phi Phi varphi chi psi '
    'Psi omega Omega times cdot div pm mp leq geq le ge neq ne approx equiv sim propto infty partial nabla to '
    'rightarrow leftarrow Rightarrow Leftarrow leftrightarrow iff implies mapsto left right big Big bigg Bigg '
    'langle rangle lfloor rfloor lceil rceil vert Vert mid text mathrm mathbf mathit mathbb mathcal '
    'operatorname boldsymbol vec hat bar overline underline tilde dot ddot prime in notin subset subseteq '
    'supset cup cap emptyset forall exists neg land lor oplus otimes begin end matrix pmatrix bmatrix '
    'vmatrix cases binom choose over quad qquad ldots cdots dots vdots ddots circ deg angle triangle perp '
    'parallel degree overrightarrow underbrace overbrace displaystyle').split())


def repair_latex(text):
    """The model's JSON with its LaTeX intact. Models often write "\\theta" with one backslash,
    which JSON would read as a tab and "heta" (and "\\frac" as a form feed and "rac"); a lone
    "\\(" is not JSON at all. Known commands and non-JSON escapes get their backslash doubled."""
    out, i = [], 0
    while i < len(text):
        c = text[i]
        if c != '\\':
            out.append(c)
            i += 1
            continue
        nxt = text[i + 1:i + 2]
        if nxt == '\\':
            out.append('\\\\')
            i += 2
            continue
        word = re.match(r'[A-Za-z]+', text[i + 1:])
        if word and word.group() in LATEX_COMMANDS:
            out.append('\\\\')
        elif re.match(r'u[0-9a-fA-F]{4}', text[i + 1:i + 6]) or (nxt and nxt in '"/bfnrt'):
            out.append('\\')
        else:
            out.append('\\\\')
        i += 1
    return ''.join(out)


def _paragraph(p, paragraph_count):
    return p if isinstance(p, int) and not isinstance(p, bool) and 1 <= p <= paragraph_count else None


def _id(value):
    return value if isinstance(value, int) and not isinstance(value, bool) and value > 0 else None


def tidy_math(text):
    r"""Math in the form the page draws (LaTeX between \( and \)), from what models write
    instead: $...$ (but not "$5 and $6"), "frac{" that lost its backslash, a stray "\-"."""
    text = re.sub(r'\$\$(.+?)\$\$', r'\\(\1\\)', text)
    text = re.sub(r'(?<![\\$])\$(?=\S)([^$\n]{1,200}?)(?<=\S)\$(?!\d)',
                  lambda m: m.group(0) if re.fullmatch(r'[\d.,\s-]+', m.group(1)) else '\\(' + m.group(1) + '\\)', text)
    text = re.sub(r'(?<![\\A-Za-z])(frac|sqrt)\{', r'\\\1{', text)
    text = re.sub(r'\\\((?!.*?\\\))', '', text, flags=re.S)        # an opening \( never closed
    return re.sub(r'(?<!\\)\\(?=[-+=0-9])', '', text)


def _text(value, limit):
    return tidy_math(value.strip())[:limit] if isinstance(value, str) else ''


def _key(text):
    """Text compared loosely, to spot the same note written twice."""
    return re.sub(r'[\W_]+', ' ', text.lower()).strip()


def _list(value):
    return value if isinstance(value, list) else []


def _points(items, paragraph_count, limit):
    out = []
    for item in _list(items):
        if isinstance(item, str):                   # models often send a point as its text alone
            item = {'text': item}
        if isinstance(item, dict) and _text(item.get('text'), MAX_NOTE_TEXT):
            out.append({'p': _paragraph(item.get('p'), paragraph_count), 'room': item.get('room') is True,
                        'text': _text(item.get('text'), MAX_NOTE_TEXT)})
    return out[:limit]


def clean_notes(raw, paragraph_count):
    """Notes (or the model's additions to them) made safe to use: known lists, short strings,
    real paragraph numbers. Items may carry the id of the note they add to (1 = the first).
    Notes in the older flat form ({"outline": [...]}) become a single topic."""
    data = raw if isinstance(raw, dict) else {}
    topics_in = data.get('topics')
    if not isinstance(topics_in, list) and isinstance(data.get('outline'), list):
        topics_in = [{'title': 'Class so far', 'points': data['outline']}]
    topics = []
    for item in _list(topics_in):
        if not isinstance(item, dict):
            continue
        points = _points(item.get('points'), paragraph_count, MAX_POINTS)
        title = _text(item.get('title'), MAX_TITLE)
        summary = _text(item.get('summary'), MAX_SUMMARY)
        item_id = _id(item.get('id'))
        if not title and not points and not (item_id and summary):
            continue
        p = _paragraph(item.get('p'), paragraph_count) or next((pt['p'] for pt in points if pt['p']), None)
        topic = {'title': title or ('' if item_id else 'Topic'), 'summary': summary, 'p': p, 'points': points}
        if item_id:
            topic['id'] = item_id
        topics.append(topic)
    terms = []
    for item in _list(data.get('terms')):
        if isinstance(item, dict) and _text(item.get('term'), 80):
            terms.append({'p': _paragraph(item.get('p'), paragraph_count), 'room': item.get('room') is True,
                          'term': _text(item.get('term'), 80), 'definition': _text(str(item.get('definition') or ''), MAX_NOTE_TEXT)})
    examples = []
    for item in _list(data.get('examples')):
        if not isinstance(item, dict):
            continue
        example = {'title': _text(item.get('title'), MAX_TITLE), 'problem': _text(item.get('problem'), MAX_NOTE_TEXT),
                   'p': _paragraph(item.get('p'), paragraph_count),
                   'steps': [s for s in (_text(step.get('text') if isinstance(step, dict) else step, MAX_NOTE_TEXT)
                                         for step in _list(item.get('steps'))) if s][:MAX_STEPS],
                   'answer': _text(item.get('answer'), MAX_NOTE_TEXT)}
        if _id(item.get('id')):
            example['id'] = _id(item.get('id'))
        elif not example['problem']:
            continue
        examples.append(example)
    questions = []
    for item in _list(data.get('questions')):
        if not isinstance(item, dict):
            continue
        question = {'text': _text(item.get('text'), MAX_NOTE_TEXT), 'p': _paragraph(item.get('p'), paragraph_count),
                    'room': item.get('room') is True, 'answered': item.get('answered') is True,
                    'answer': _text(item.get('answer'), MAX_NOTE_TEXT)}
        if _id(item.get('id')):
            question['id'] = _id(item.get('id'))
        elif not question['text']:
            continue
        questions.append(question)
    return {'announcements': _points(data.get('announcements'), paragraph_count, LIMITS['announcements']),
            'topics': topics[:MAX_TOPICS], 'terms': terms[:LIMITS['terms']],
            'examples': examples[:LIMITS['examples']], 'questions': questions[:LIMITS['questions']]}


def _add_unseen(into, items, key, limit):
    seen = {_key(key(item)) for item in into}
    for item in items:
        if len(into) < limit and _key(key(item)) not in seen:
            seen.add(_key(key(item)))
            into.append(item)


def _by_id(items, item_id):
    return items[item_id - 1] if item_id and item_id <= len(items) else None


def merge_notes(notes, update):
    """`notes` with the model's additions (as clean_notes gives them) put in. Nothing already in
    the notes is lost: the model only adds topics, points, steps and answers, and an item with an
    id goes into the note it names."""
    merged = copy.deepcopy(notes) if notes else {}
    for name in EMPTY_NOTES:
        merged.setdefault(name, [])
    topics = merged['topics']
    for item in update['topics']:
        topic = _by_id(topics, item.get('id'))
        if topic is None and item['title']:         # a "new" topic that is one already there
            topic = next((t for t in topics if _key(t['title']) == _key(item['title'])), None)
        if topic is None:
            if not item['points'] and not item['title']:
                continue
            if topics and ((item.get('id') and not item['title']) or len(topics) >= MAX_TOPICS):
                topic = topics[-1]          # more for a topic not in the notes: the latest
            else:
                topic = {'title': item['title'] or 'Topic', 'summary': '', 'p': item['p'], 'points': []}
                topics.append(topic)
        elif item['title']:
            topic['title'] = item['title']
        if item['summary']:
            topic['summary'] = item['summary']
        topic['p'] = topic['p'] or item['p']
        _add_unseen(topic['points'], item['points'], lambda n: n['text'], MAX_POINTS)
    _add_unseen(merged['announcements'], update['announcements'], lambda n: n['text'], LIMITS['announcements'])
    for item in update['terms']:
        same = next((t for t in merged['terms'] if _key(t['term']) == _key(item['term'])), None)
        if same is None and len(merged['terms']) < LIMITS['terms']:
            merged['terms'].append(item)
        elif same is not None and not same['definition']:
            same['definition'] = item['definition']
    for item in update['examples']:
        example = _by_id(merged['examples'], item.get('id'))
        if example is not None and item['problem'] and _key(item['problem']) != _key(example['problem']):
            example = None                          # models give new examples ids of their own
        if example is None and item['problem']:
            example = next((e for e in merged['examples'] if _key(e['problem']) == _key(item['problem'])), None)
        if example is None and not item['problem'] and merged['examples']:
            example = merged['examples'][-1]        # more steps for an example not in the notes: the latest
        if example is None:
            if not item['problem'] or len(merged['examples']) >= LIMITS['examples']:
                continue
            example = {'title': item['title'], 'problem': item['problem'], 'p': item['p'], 'steps': [], 'answer': ''}
            merged['examples'].append(example)
        for name in ('title', 'problem'):
            example[name] = example[name] or item[name]
        example['p'] = example['p'] or item['p']
        _add_unseen(example['steps'], item['steps'], lambda s: s, MAX_STEPS)
        example['answer'] = item['answer'] or example['answer']
    for item in update['questions']:
        question = _by_id(merged['questions'], item.get('id'))
        if question is not None and item['text'] and _key(item['text']) != _key(question['text']):
            question = None
        if question is None and item['text']:
            question = next((q for q in merged['questions'] if _key(q['text']) == _key(item['text'])), None)
        if question is None:
            if not item['text'] or len(merged['questions']) >= LIMITS['questions']:
                continue
            question = {'text': item['text'], 'p': item['p'], 'room': item['room'], 'answered': False, 'answer': ''}
            merged['questions'].append(question)
        question['answered'] = question['answered'] or item['answered'] or bool(item['answer'])
        question['answer'] = item['answer'] or question['answer']
    for name in ('topics', 'examples', 'questions'):          # in class order (the model's ids are positions
        merged[name].sort(key=lambda n: n['p'] or 10 ** 9)  # in this order, so this is safe between updates)
    return merged


def notes_for_prompt(notes):
    """The notes so far as the model sees them: numbered so it can add to them, with only the
    newest topics and examples in full, to keep the prompt short as the class goes on."""
    notes = notes or EMPTY_NOTES
    topics, examples = notes['topics'], notes['examples']
    return {
        'topics': [{'id': i + 1, 'title': t['title'], 'summary': t['summary'],
                    'points': [pt['text'] for pt in t['points']] if i >= len(topics) - 2 else f'({len(t["points"])} points)'}
                   for i, t in enumerate(topics)],
        'announcements': [n['text'] for n in notes['announcements']],
        'terms': [t['term'] for t in notes['terms']],
        'examples': [{'id': i + 1, 'problem': e['problem'], 'steps': e['steps'], 'answer': e['answer']}
                     if i >= len(examples) - 2 else {'id': i + 1, 'problem': e['problem']}
                     for i, e in enumerate(examples)],
        'questions': [{'id': i + 1, 'text': q['text'], 'answered': q['answered']} for i, q in enumerate(notes['questions'])],
    }


def parse_json_object(text):
    start, end = text.find('{'), text.rfind('}')
    if start < 0 or end <= start:
        raise AIError('The AI did not return notes.')
    try:
        return json.loads(repair_latex(text[start:end + 1]))
    except ValueError:
        raise AIError('The AI returned notes that could not be read.') from None


CONTEXT_PARAGRAPHS = 2      # already-noted paragraphs sent before the new ones, so the model knows where the class was


def update_notes(previous, paragraphs, pieces, first, *, chat_fn=None):
    """`previous` with what paragraphs[first:] add to it."""
    cut = paragraphs[first]['time'] if first < len(paragraphs) else None
    before = class_lines(paragraphs[:first], [p for p in pieces if cut is None or p['start'] < cut],
                         max(0, first - CONTEXT_PARAGRAPHS))
    prompt = ('Notes so far:\n' + json.dumps(notes_for_prompt(previous), ensure_ascii=False)
              + ('\n\nThe captions just before, already in the notes (for context only):\n' + '\n'.join(before) if before else '')
              + '\n\nNew captions (paragraph numbers continue through the class; the first may have been partly noted already, '
                'and the last may still be in progress):\n'
              + '\n'.join(class_lines(paragraphs, pieces, first))
              + '\n\nReply with only what these new captions add to the notes.')
    reply = (chat_fn or chat)([{'role': 'system', 'content': NOTES_SYSTEM}, {'role': 'user', 'content': prompt}],
                              max_tokens=2500, json_mode=True, timeout=120)
    update = clean_notes(parse_json_object(reply), len(paragraphs))
    locate(update, paragraphs, first)
    return merge_notes(previous, update)


def _words(text):
    return set(re.findall(r'\w+', text.lower()))


def locate(update, paragraphs, first):
    """Give items the model left without a paragraph number the new paragraph that shares the
    most words with them, so every note can still be shown in the transcript."""
    candidates = [(i + 1, _words(paragraphs[i]['text'])) for i in range(first, len(paragraphs))]

    def best(text):
        words = _words(text)
        score, p = max(((len(words & para), p) for p, para in candidates), default=(0, None))
        return p if score >= 2 else None

    items = [*update['announcements'], *update['terms'], *update['questions'],
             *(pt for t in update['topics'] for pt in t['points'])]
    for item in items:
        if item['p'] is None:
            item['p'] = best(item.get('text') or (item.get('term', '') + ' ' + item.get('definition', '')))
    for example in update['examples']:
        if example['p'] is None and example['problem']:
            example['p'] = best(example['problem'])
    for topic in update['topics']:
        topic['p'] = topic['p'] or next((pt['p'] for pt in topic['points'] if pt['p']), None)


def save_notes(host, started, notes):
    """Keep a copy of a class's notes on the server (CAPTIONIST_NOTES_DIR; off when unset), so a
    class can be looked back on. Only the host goes with them: the reader code is a secret."""
    folder = settings.notes_dir()
    if folder is None:
        return
    stamp = time.strftime('%Y-%m-%d-%H%M%S', time.localtime(started))
    path = folder / f'{stamp}-{re.sub(r"[^A-Za-z0-9.-]", "_", host)}.json'
    try:
        folder.mkdir(parents=True, exist_ok=True)
        temp = path.with_suffix('.tmp')
        temp.write_text(json.dumps({'host': host, 'started': started, 'updated': time.time(), 'notes': notes},
                                   ensure_ascii=False, indent=1), encoding='utf-8')
        temp.replace(path)
    except OSError as error:
        print(f'Notes: could not save a copy for {host}: {error}', flush=True)


def word_count(paragraphs):
    return sum(len(p['text'].split()) for p in paragraphs)


class NoteTaker:
    """Keeps one session's notes current while someone is reading it."""
    CHECK_SECONDS = 15
    MIN_NEW_WORDS = 50          # this much new text ...
    MIN_GAP = 60                # ... and this long since the last update, or
    FIRST_GAP = 30              # (sooner for a class's first notes)
    QUIET_GAP = 150             # any new text at all once this long has passed
    RETRY_GAP = 90

    def __init__(self, session, now=None):
        self.session = session
        self.stopped = threading.Event()
        self.notes = None
        self.done_words = 0
        self.done_paragraphs = 0        # paragraphs fully covered (the last one sent may have grown)
        self.class_number = getattr(session, 'class_number', None)
        self.started = time.time()      # when this class's notes began, for the saved copy's name
        self.last_try = time.monotonic() if now is None else now     # a new class waits for some text first

    def start(self):
        threading.Thread(target=self._run, daemon=True).start()

    def stop(self):
        self.stopped.set()

    def _run(self):
        while not self.stopped.wait(self.CHECK_SECONDS):
            if self.session.polling:
                try:
                    self.step(time.monotonic())
                except AIError as error:
                    # Try again later; the page keeps the notes it has.
                    print(f'Notes: the AI request failed for {self._where()}: {error}', flush=True)

    def _where(self):
        link = getattr(self.session, 'link', None)
        return link[0] if link else 'a class'          # the host only: the reader code is a secret

    def due(self, now, words):
        new = words - self.done_words
        if new <= 0:
            return False
        gap = now - self.last_try
        least = self.MIN_GAP if self.notes is not None else self.FIRST_GAP
        return (new >= self.MIN_NEW_WORDS and gap >= least) or gap >= self.QUIET_GAP

    def step(self, now):
        class_number = getattr(self.session, 'class_number', None)
        paragraphs, pieces = self.session.class_text()
        words = word_count(paragraphs)
        if words < self.done_words or class_number != self.class_number:    # cut back, or a new class
            self.notes, self.done_words, self.done_paragraphs = None, 0, 0
            self.class_number = class_number
            self.started = time.time()
        if not self.due(now, words):
            return False
        self.last_try = now
        first = max(0, self.done_paragraphs - 1)
        started = time.monotonic()
        notes = update_notes(self.notes, paragraphs, pieces, first)
        if self.stopped.is_set():
            return False
        print(f'Notes: updated for {self._where()} from {words} words in {time.monotonic() - started:.0f}s: '
              f'{len(notes["topics"])} topics, {sum(len(t["points"]) for t in notes["topics"])} points, {len(notes["terms"])} terms, '
              f'{len(notes["announcements"])} announcements, {len(notes["examples"])} examples, {len(notes["questions"])} questions', flush=True)
        self.notes, self.done_words, self.done_paragraphs = notes, words, len(paragraphs)
        self.session.set_notes(notes, class_number)     # dropped if a new class began meanwhile
        save_notes(self._where(), self.started, notes)
        return True


# ---------------------------------------------------------------------------- questions

ASK_SYSTEM = """You answer a deaf or hard-of-hearing student's questions about the class they are in right now. Your only source is the class transcript below: the captionist's captions in numbered paragraphs, and lines marked "Heard in the room" that a room microphone caught.

- Answer from the transcript only. If it has not come up, say so plainly; do not fill in from general knowledge unless the student asks you to explain something, and then say which part is your explanation.
- After each statement taken from the class, cite the paragraph like [P4]. Cite several like [P4][P9].
- Be brief: under 150 words. A few sentences, or a short list with "- " bullets (no nested lists). Plain text, no other formatting.
- Write math in LaTeX between \\( and \\), like \\(x^2 + 3x - 4 = 0\\) or \\(\\frac{a}{b}\\), with the words outside. Never use $ signs for math.
- Plain, friendly words. Times in the transcript are the class's local time."""


def ask(session, question, history=(), *, chat_fn=None):
    question = str(question or '').strip()[:MAX_QUESTION]
    if not question:
        raise ValueError('Type a question first.')
    paragraphs, pieces = session.class_text()
    if not paragraphs:
        return 'Nothing has been captioned in this class yet, so there is nothing to answer from.'
    transcript = '\n'.join(class_lines(paragraphs, pieces))
    if len(transcript) > ASK_TRANSCRIPT_CHARS:
        transcript = '…' + transcript[-ASK_TRANSCRIPT_CHARS:]
    messages = [{'role': 'system', 'content': ASK_SYSTEM + '\n\nTranscript so far (the time now is ' + clock(time.time()) + '):\n' + transcript}]
    for turn in list(history)[-MAX_HISTORY:]:
        if isinstance(turn, dict) and turn.get('role') in ('user', 'assistant') and isinstance(turn.get('content'), str):
            messages.append({'role': turn['role'], 'content': turn['content'][:2000]})
    messages.append({'role': 'user', 'content': question})
    return (chat_fn or chat)(messages, max_tokens=1500)
