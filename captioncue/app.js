'use strict';
const $ = id => document.getElementById(id);
const offlineDemo = document.documentElement.hasAttribute('data-demo');
function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

// Only the local server polls Sign-Speak. This timer reports elapsed time, not an ETA.
function trackProgress(element, token, signal, translating) {
  const labels = {
    preparing: translating ? 'Preparing recording' : 'Preparing captions',
    sending: translating ? 'Sending video to IRIS 5' : 'Sending captions to Sign-Speak',
    resuming: 'Resuming Sign-Speak job',
    queued: 'Queued at Sign-Speak',
    in_progress: translating ? 'IRIS 5 is translating' : 'Sign-Speak is creating ASL',
    downloading: 'Downloading ASL video',
    converting: 'Preparing video for playback'
  };
  const label = make('span'), clock = make('span');
  label.setAttribute('role','status');
  clock.setAttribute('role','timer');
  element.replaceChildren(label, clock);
  element.hidden = false;
  label.textContent = labels.preparing;
  const started = performance.now(), poll = new AbortController();
  let waiting = false;
  const tick = async () => {
    const seconds = Math.floor((performance.now()-started)/1000);
    clock.textContent = Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
    if (waiting || !seconds) return;
    waiting = true;
    try {
      const response = await fetch('/api/progress', {method:'POST',signal:poll.signal,
        headers:{'Content-Type':'application/json'},body:JSON.stringify({token})});
      const {stage} = await response.json();
      if (labels[stage] && label.textContent !== labels[stage]) label.textContent = labels[stage];
    } catch { /* A missed status update must not interrupt the translation. */ }
    finally { waiting = false; }
  };
  tick();
  const timer = setInterval(tick,1000);
  function stop() {
    clearInterval(timer);
    poll.abort();
    signal.removeEventListener('abort',stop);
    if (element.firstChild === label) element.hidden = true;
  }
  signal.addEventListener('abort',stop,{once:true});
  element.scrollIntoView({block:'nearest'});
  return stop;
}

function download(text, name) {
  const link = make('a');
  link.href = URL.createObjectURL(new Blob([text], {type:'text/plain;charset=utf-8'}));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function blank() {
  return {id: crypto.randomUUID(), title:'', notes:'', saved:[], date:Date.now()};
}
// Compare against the version this tab actually opened, including legacy notebooks.
const stored = new WeakMap();
function readBooks() {
  const raw = localStorage.getItem('cue.books');
  const list = raw === null ? [] : JSON.parse(raw);
  if (!Array.isArray(list) || list.some(b => !b?.id || typeof b.title !== 'string' ||
      typeof b.notes !== 'string' || !Array.isArray(b.saved))) throw new Error('Invalid notebook data');
  for (const item of list) stored.set(item, JSON.stringify(item));
  return list;
}
let books, book;
try {
  books = readBooks();
  book = books.find(b => b.id === sessionStorage.getItem('cue.current')) ||
    books.find(b => b.id === localStorage.getItem('cue.current'));
} catch (_) { books = []; }
if (!books.length) books.push(blank());
book ||= books[0];

function nameOf(b) { return (b.title.trim() || 'Untitled notebook') + (b.copy ? ' (copy)' : ''); }
function rememberBook() {
  try { sessionStorage.setItem('cue.current', book.id); } catch {}
  try { localStorage.setItem('cue.current', book.id); } catch {}
}
function bookOptions() {
  $('books').replaceChildren(...books.map(b => new Option(nameOf(b), b.id)));
  $('books').value = book.id;
}
function syncBooks(latest) {
  // Leave the open editor, its transcript and any unsaved work untouched.
  const byId = new Map(books.map(b => [b.id,b]));
  const merged = latest.map(remote => {
    const local = byId.get(remote.id);
    byId.delete(remote.id);
    if (!local) return remote;
    if (local === book || stored.get(local) !== JSON.stringify(local) ||
        stored.get(local) === stored.get(remote)) return local;
    return remote;
  });
  const pending = [...byId.values()].filter(b => b === book || stored.get(b) !== JSON.stringify(b));
  books = [...pending, ...merged];
  bookOptions();
}
function checkForChanges() {
  try {
    const latest = readBooks();
    const remote = latest.find(b => b.id === book.id);
    if (stored.has(book) && stored.get(remote) !== stored.get(book)) {
      $('saveState').textContent = 'Changed in another tab. Your next edit will save a copy.';
    }
    syncBooks(latest);
  } catch {
    $('saveState').textContent = 'Cannot read saved notebooks. Export to keep your work.';
  }
}
window.addEventListener('storage', e => {
  if (e.key === 'cue.books' || e.key === null) checkForChanges();
});

// A navigation can cancel an outstanding Web Lock before its callback runs.
const pendingSaves = new Set();
window.addEventListener('pagehide', () => {
  for (const save of pendingSaves) {
    try { save(); } catch { /* Leave inaccessible storage untouched. */ }
  }
});
async function persist(removed = null) {
  const target = book;
  const save = () => {
    if (!pendingSaves.delete(save)) return true;
    const latest = readBooks();
    const index = latest.findIndex(b => b.id === target.id);
    const changed = stored.get(target) !== JSON.stringify(target);
    const conflict = stored.has(target) && stored.get(latest[index]) !== stored.get(target);
    let message = 'Saved in this browser';
    const saved = conflict && changed ? {...target, id:crypto.randomUUID(), copy:true} : target;
    if (changed) {
      if (index < 0 || conflict) latest.unshift(saved);
      else latest[index] = saved;
    }
    const deleted = removed && removeIfUnchanged(latest, removed);
    if (changed || deleted) localStorage.setItem('cue.books', JSON.stringify(latest));
    if (saved !== target) {
      if (transcripts.has(target.id)) transcripts.set(saved.id, transcripts.get(target.id));
      Object.assign(target, saved);
      message = 'Changed in another tab. Your edits were saved as a copy.';
    } else if (conflict) {
      message = 'Changed in another tab. Your next edit will save a copy.';
    } else if (removed && !deleted) {
      message = 'Another tab changed that notebook. Its latest version was kept.';
    }
    if (changed) stored.set(target, JSON.stringify(target));
    if (conflict || removed || !changed) syncBooks(latest);
    if (target === book) {
      if (saved !== target) rememberBook();
      $('saveState').textContent = message;
    }
    return true;
  };
  pendingSaves.add(save);
  $('saveState').textContent = 'Saving…';
  try {
    return navigator.locks ? await navigator.locks.request('cue.books', save) : save();
  } catch {
    pendingSaves.delete(save);
    if (target === book) $('saveState').textContent = 'Storage unavailable. Export to keep your work.';
    return false;
  }
}
function removeIfUnchanged(latest, removed) {
  const index = latest.findIndex(b => b.id === removed.id);
  if (index < 0 || stored.get(latest[index]) !== stored.get(removed)) return false;
  latest.splice(index, 1);
  return true;
}
// Unsaved transcripts stay in memory while moving between notebooks in this tab.
const transcripts = new Map();
let lines = [];
function showBook(next, keepSource = false, removed = null) {
  if (books.includes(book)) transcripts.set(book.id, {captionText, lines});
  else transcripts.delete(book.id);
  if (!keepSource) stopSource();
  for (const id of ['pasteText','file','link','feed']) $(id).value = '';
  book = next;
  // A reload immediately after switching should reopen the selected notebook.
  rememberBook();
  $('title').value = book.title;
  $('notes').value = book.notes;
  $('date').textContent = new Date(book.date).toLocaleDateString([], {month:'long', day:'numeric', year:'numeric'});
  bookOptions();
  lines = transcripts.get(book.id)?.lines || [];
  setCaptions(transcripts.get(book.id)?.captionText || '', '', true);
  $('sourceStatus').textContent = captionText ? 'Reviewing captions' : 'No source connected';
  document.dispatchEvent(new Event('bookchange'));
  persist(removed);
}
$('newBook').onclick = () => {
  books.unshift(blank());
  showBook(books[0]);
  $('title').focus();
};
$('books').onchange = () => showBook(books.find(b => b.id === $('books').value));
$('deleteBook').onclick = () => {
  if (!confirm('Delete this notebook, its notes and all its highlights?')) return;
  books = books.filter(b => b !== book);
  if (!books.length) books.push(blank());
  showBook(books[0], false, book);
};
$('title').oninput = () => {
  book.title = $('title').value;
  $('books').selectedOptions[0].textContent = nameOf(book);
  persist();
};
$('notes').oninput = () => { book.notes = $('notes').value; persist(); };
$('exportBook').onclick = () => {
  const highlights = book.saved.map(item => new Date(item.at).toLocaleString() + '\n' + item.text);
  download([nameOf(book), $('date').textContent, book.notes, ...studyExport(), 'HIGHLIGHTS', ...highlights,
    'CAPTIONS', captionText].join('\n\n'), 'CaptionCue-notebook.txt');
};

$('settings').onclick = () => $('preferences').showModal();
document.querySelectorAll('[data-close]').forEach(button => button.onclick = () => button.closest('dialog').close());

// Keep unchanged paragraphs and selections intact while new captions arrive.
const transcript = $('transcript');
let captionText = '', interim = '';
function atBottom() {
  return transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 50;
}
transcript.onscroll = () => { $('latest').hidden = atBottom(); };
$('latest').onclick = () => { transcript.scrollTop = transcript.scrollHeight; };
function setCaptions(text, draft = '', switching = false) {
  if (!switching && text === captionText && draft === interim) return;
  const follow = switching || ($('follow').checked && atBottom());
  const additions = text.startsWith(captionText) ? text.slice(captionText.length) : '';
  captionText = text;
  interim = draft;
  const now = Math.floor(Date.now()/1000);
  lines = text.split(/\n+/).filter(t => t.trim()).map((text, i) => ({
    text, time:lines[i]?.time || now
  }));
  renderTranscript(follow);
  if (!switching && additions && $('announce').checked) $('announcer').textContent = additions.slice(-1500);
  document.dispatchEvent(new Event('captionschanged'));
}
function append(text) {
  if (text.trim()) setCaptions([captionText, text.trim()].filter(Boolean).join('\n'));
}

function parseCaptions(text) {
  text = text.replace(/\r\n?/g, '\n').trim();
  if (!/^\s*(?:\d+:)?\d{2}:\d{2}[.,]\d+\s+-->/m.test(text)) return text;
  return text.split(/\n[ \t]*\n/).flatMap(block => {
    const lines = block.split('\n');
    const timing = lines.findIndex(line => line.includes('-->'));
    if (timing < 0) return [];
    return lines.slice(timing + 1).join(' ')
      .replace(/<v(?:\.[\w-]+)*\s+([^<>]+)>/gi, '$1: ')
      .replace(/<\/?(?:b|i|u|ruby|rt|c|v|lang)(?:\.[\w-]+)*>|<lang\s+[\w-]+>|<\/?font(?:\s+[^<>]*)?>|<(?:\d+:)?\d{2}:\d{2}\.\d{3}>/gi, '')
      .replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
  }).join('\n');
}
const demoText = 'The quiz is on Friday.';
let samplePending = false;
function finishSample() {
  if (!samplePending) return;
  samplePending = false;
  append(demoText);
}
$('sampleClass').onclick = () => {
  append('Today we’re looking at how plants turn light into energy.\nLeaves take in carbon dioxide through tiny openings. Roots absorb water from the soil.\nDuring photosynthesis, plants use sunlight to make sugar. Oxygen is released into the air. Bring your lab notebook tomorrow.');
  samplePending = true;
  document.dispatchEvent(new Event('sampleloaded'));
  $('sourceStatus').textContent = 'Sample class · Biology';
};

let active = null;
function stopSource(message = 'Stopped') {
  samplePending = false;
  const old = active;
  active = null;
  old?.close?.();
  setCaptions(captionText);
  $('sourceStatus').textContent = message;
  $('stop').hidden = true;
  $('addSource').hidden = false;
  $('sampleClass').hidden = false;
}
$('stop').onclick = () => stopSource();
window.addEventListener('pagehide', () => stopSource());

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
function microphone(source) {
  const recognizer = new Recognition();
  recognizer.lang = 'en-US';
  recognizer.interimResults = true;
  recognizer.continuous = true;
  source.close = () => recognizer.abort();
  recognizer.onstart = () => { if (active === source) $('sourceStatus').textContent = 'Listening · English'; };
  recognizer.onresult = event => {
    if (active !== source) return;
    let draft = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      if (result.isFinal) append(result[0].transcript);
      else draft += result[0].transcript;
    }
    setCaptions(captionText, draft);
  };
  recognizer.onerror = event => {
    if (active === source) stopSource('Speech recognition stopped (' + event.error + '). Check microphone access or use another source.');
  };
  recognizer.onend = () => {
    if (active === source) stopSource('Microphone session ended. Add a source to resume.');
  };
  recognizer.start();
}

function liveFeed(source) {
  const url = new URL($('feed').value.trim());
  const socket = ['wss:', 'ws:'].includes(url.protocol);
  if (!['wss:', 'https:'].includes(url.protocol) &&
      !(['ws:', 'http:'].includes(url.protocol) && ['localhost','127.0.0.1'].includes(url.hostname))) {
    throw new Error('Use HTTPS or WSS for remote feeds.');
  }
  const stream = socket ? new WebSocket(url) : new EventSource(url);
  source.close = () => stream.close();
  stream.onopen = () => { if (active === source) $('sourceStatus').textContent = 'Live · ' + url.hostname; };
  stream.onmessage = event => {
    if (active !== source || typeof event.data !== 'string') return;
    let data = event.data;
    try { data = JSON.parse(data); } catch (_) {}
    if (typeof data?.text === 'string') {
      if (data.final === false) setCaptions(captionText, data.text);
      else append(data.text);
    } else if (typeof data === 'string') append(data);
    else if (data === null || typeof data !== 'object') append(event.data);
  };
  stream.onerror = () => {
    if (active === source) stopSource('Feed unavailable. Check the URL and browser access.');
  };
  stream.onclose = () => { if (active === source) stopSource('Feed closed'); };
}

async function typewell(source) {
  async function call(action, data) {
    const response = await fetch('/api/typewell/' + action, {method:'POST',
      headers:{'Content-Type':'application/json'}, body:JSON.stringify(data), keepalive:action === 'stop'});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
  }
  const session = await call('start', {link:$('link').value.trim()});
  if (!$('sources').open && active === source) stopSource();
  $('link').value = '';
  let timer, number;
  const change = $('classChange');
  source.close = () => {
    clearTimeout(timer);
    if (change.open) change.close('stop');
    call('stop', session).catch(() => {});
  };
  if (active !== source) return source.close();
  let prefix = captionText;
  async function poll() {
    try {
      const data = await call('read', session);
      if (active !== source) return;
      if (number !== undefined && number !== data.classNumber) {
        // Hold the first snapshot outside the notebook until the student chooses.
        pauseAI();
        $('sourceStatus').textContent = 'New TypeWell class · Waiting for your choice';
        // Keep camera and speech controls accessible during an active question.
        if ($('questionMode').open) {
          await new Promise(resolve => $('questionMode').addEventListener('close', resolve, {once:true}));
          if (active !== source) return;
        }
        change.returnValue = 'stop';
        change.showModal();
        await new Promise(resolve => change.addEventListener('close', resolve, {once:true}));
        if (active !== source) return;
        if (change.returnValue === 'new') {
          books.unshift(blank());
          showBook(books[0], true);
        } else if (change.returnValue !== 'continue') {
          return stopSource();
        }
        prefix = captionText;
      }
      number = data.classNumber;
      $('sourceStatus').textContent = data.status;
      setCaptions([prefix, data.text].filter(Boolean).join('\n'));
      timer = setTimeout(poll, 600);
    } catch (_) {
      if (active === source) stopSource('TypeWell unavailable. Reconnect to resume.');
    }
  }
  poll();
}

function chooseKind() {
  const kind = $('kind').value;
  document.querySelectorAll('[data-kind]').forEach(el => el.hidden = el.dataset.kind !== kind);
  $('start').textContent = {mic:'Start microphone', paste:'Add captions', file:'Import', typewell:'Connect', stream:'Connect'}[kind];
  $('start').disabled = kind === 'mic' && !Recognition;
  $('micInfo').textContent = Recognition ? '' : 'Speech recognition is unavailable here. Try Chrome or choose another source.';
  $('sourceError').textContent = '';
}
$('kind').onchange = chooseKind;
$('addSource').onclick = () => { chooseKind(); $('sources').showModal(); };
$('sourceForm').onsubmit = async event => {
  event.preventDefault();
  const kind = $('kind').value;
  const current = book;
  $('start').disabled = true;
  try {
    if (samplePending) finishSample();
    if (kind === 'file' || kind === 'paste') {
      const file = $('file').files[0];
      if (kind === 'file' && (!file || file.size > 1000000)) throw new Error('Choose a file up to 1 MB.');
      const text = parseCaptions(kind === 'file' ? await file.text() : $('pasteText').value);
      if (!text) throw new Error('No caption text found.');
      if (current !== book || !$('sources').open) return;
      append(text);
      $('sourceStatus').textContent = kind === 'file' ? 'Imported · ' + file.name : 'Pasted captions';
      $('file').value = $('pasteText').value = '';
    } else {
      const source = active = {};
      $('stop').hidden = false;
      $('addSource').hidden = $('sampleClass').hidden = true;
      $('sourceStatus').textContent = 'Connecting…';
      await ({typewell, mic:microphone, stream:liveFeed})[kind](source);
      if (source !== active) return;
    }
    $('sources').close();
  } catch (error) {
    if (current !== book) return;
    if (active) stopSource();
    $('sourceError').textContent = error.message;
  } finally {
    $('start').disabled = false;
  }
};
