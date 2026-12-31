'use strict';
// Keep credentials, question history and transcript positions out of browser storage.
let connection = null, pending = null, providers;
const sessions = new WeakMap();
function session() {
  if (!sessions.has(book)) sessions.set(book,{history:[],covered:[]});
  return sessions.get(book);
}
const aiStatus = text => { $('aiStatus').textContent = text; };
function busy(controller) {
  pending = controller;
  $('generate').disabled = $('sendAsk').disabled = $('clearOutline').disabled = !!controller;
}
function pauseAI() {
  $('liveNotes').checked = false;
  pending?.abort();
  busy(null);
  aiStatus('');
}
function setProvider(config) {
  pauseAI();
  connection = config;
  $('chooseProvider').textContent = config ? config.provider+' · '+config.model : 'Choose AI provider';
  $('configure').lastChild.textContent = config?.provider || 'AI provider';
  $('providerDialog').close(config ? 'connected' : '');
}
function providerFields() {
  const name = $('provider').value;
  const [url,model] = providers[name];
  const local = name === 'Ollama local';
  $('destination').textContent = url;
  $('model').value = connection?.provider === name ? connection.model : model;
  $('keyField').hidden = local;
  $('apiKey').required = !local;
  $('apiKey').value = connection?.provider === name ? connection.key : '';
}
$('provider').onchange = providerFields;
$('configure').onclick = $('chooseProvider').onclick = () => openProvider();
async function openProvider(setup = false) {
  $('providerStep').hidden = $('backSign').hidden = !setup;
  $('forget').hidden = setup;
  $('providerForm').querySelector('.primary').textContent = setup ? 'Use provider & finish' : 'Use provider';
  try {
    providers ||= await fetch('/api/providers').then(r => r.json());
    $('provider').replaceChildren(...Object.keys(providers).map(name => new Option(name,name)));
    if (connection) $('provider').value = connection.provider;
    $('forget').disabled = !connection;
    providerFields();
    $('providerDialog').returnValue = '';
    $('providerDialog').showModal();
  } catch { alert('Cannot load providers. Restart CaptionCue and refresh this page.'); }
};
$('forget').onclick = () => setProvider(null);
$('providerDialog').onclose = () => { $('apiKey').value = ''; };
$('providerForm').onsubmit = e => {
  e.preventDefault();
  setProvider({provider:$('provider').value,model:$('model').value.trim(),key:$('apiKey').value.trim()});
};

function citation(n) {
  const link = make('button','cite','P'+n);
  link.title = 'Show caption paragraph '+n;
  link.onclick = () => revealParagraph(n);
  return link;
}
function noteSections() {
  const notes = book.ai;
  if (!notes) return [];
  return [
    ['Announcements',notes.announcements],
    ['Questions to the class',notes.questions.map(q => ({...q,extra:[q.answer || (q.answered ? 'Answered' : 'Open question')]}))],
    ['Topics',notes.topics.map(t => ({...t,text:t.title,extra:[t.summary,...t.points]}))],
    ['Worked examples',notes.examples.map(e => ({...e,text:e.title || e.problem,
      extra:[e.title && e.problem,...e.steps.map((s,i) => (i+1)+'. '+s),e.answer]}))],
    ['Key terms',notes.terms.map(t => ({...t,text:t.term,extra:[t.definition]}))]
  ].filter(([,items]) => items.length);
}
function studyExport() {
  const sections = noteSections();
  return sections.length ? ['AI NOTES', ...sections.map(([name,items]) => '## '+name+'\n'+items.map(item =>
    ['• '+item.text,...(item.extra || []).filter(Boolean).map(x => '  '+(x.text || x))].join('\n')).join('\n'))] : [];
}
function renderStudy() {
  const outline = $('outline');
  outline.replaceChildren();
  $('studyActions').hidden = !book.ai;
  const covered = session().covered;
  $('generate').lastChild.textContent = covered.length ? 'Update notes' : 'Generate notes';
  function add(parent,item) {
    drawText(parent,item.text);
    if (item.p && lines[item.p-1] && lines[item.p-1].text === covered[item.p-1]?.text) parent.append(citation(item.p));
  }
  for (const [name,items] of noteSections()) {
    outline.append(make('h3','',name));
    for (const item of items) {
      const row = make('div','note');
      add(row,item);
      for (const extra of item.extra || []) {
        if (!extra) continue;
        const p = make('p');
        add(p,typeof extra === 'string' ? {text:extra} : extra);
        row.append(p);
      }
      outline.append(row);
    }
  }
  if (!outline.childElementCount && book.ai) outline.append(make('p','hint','No new points found.'));
}
function renderThread() {
  const thread = $('thread');
  thread.replaceChildren();
  for (const turn of session().history) {
    const row = make('div','turn '+turn.role);
    row.append(make('strong','hint',turn.role === 'user' ? 'You' : 'AI answer'));
    if (turn.role === 'user') row.append(turn.content);
    else for (const part of turn.content.split(/(\[P\d+\])/g)) {
      const n = Number(part.match(/^\[P(\d+)\]$/)?.[1]);
      if (n && lines[n-1]) row.append(citation(n));
      else drawText(row,part);
    }
    thread.append(row);
  }
  thread.scrollTop = thread.scrollHeight;
}
function refreshStudy() {
  renderStudy();
  appearanceVersion++;
  renderTranscript(atBottom() && $('follow').checked);
}
$('addOutline').onclick = () => {
  openPane('editor');
  previewMode(false);
  insertText((book.notes ? '\n\n' : '')+studyExport().join('\n\n'),book.notes.length,book.notes.length);
};
$('clearOutline').onclick = () => {
  if (!confirm('Clear the generated notes for this notebook?')) return;
  pauseAI();
  delete book.ai;
  session().covered = [];
  persist();
  refreshStudy();
};

async function requestAI(action, auto = false) {
  if (pending) return;
  if (!connection) {
    $('liveNotes').checked = false;
    return $('configure').click();
  }
  if (!lines.length) return aiStatus('Add captions first or try the sample class.');
  const state = session();
  const data = {...connection,lines};
  if (action === 'ask') {
    data.question = $('question').value.trim();
    if (!data.question) return;
    data.history = state.history.slice(-6);
  } else {
    if (book.ai && !state.covered.length) {
      $('liveNotes').checked = false;
      if (auto || !confirm('The original captions have cleared. Replace the previous AI notes with notes from this transcript?')) return;
    }
    let first = 0;
    while (first < state.covered.length && lines[first]?.text === state.covered[first].text) first++;
    if (first === lines.length && first === state.covered.length) return aiStatus('AI notes are up to date.');
    if (first < state.covered.length && (first < state.covered.length-1 ||
        !lines[first]?.text.startsWith(state.covered[first].text))) {
      if (auto || !confirm('Earlier captions changed. Regenerate the AI notes from this transcript?')) {
        $('liveNotes').checked = false;
        return aiStatus('Captions changed. Update notes to regenerate.');
      }
      first = 0;
    }
    // Bound each update, retaining paragraph numbering for source links.
    let end = first, length = 0;
    while (end < lines.length && length < 16000) length += lines[end++].text.length;
    if (length > 60000) {
      $('liveNotes').checked = false;
      return aiStatus('Split very long paragraphs into shorter paragraphs before generating notes.');
    }
    data.lines = lines.slice(0,end);
    data.first = first;
    data.previous = first || state.covered.length === 1 && lines[0].text.startsWith(state.covered[0].text)
      ? book.ai : undefined;
  }
  const controller = new AbortController();
  busy(controller);
  aiStatus(action === 'ask' ? 'Reading captions…' : 'Updating AI notes…');
  try {
    const response = await fetch('/api/'+action,{method:'POST',headers:{'Content-Type':'application/json'},
      signal:controller.signal,body:JSON.stringify(data)});
    const result = await response.json();
    if (controller.signal.aborted) return;
    if (!response.ok) throw new Error(result.error || 'Check your AI provider settings.');
    if (action === 'ask') {
      state.history.push({role:'user',content:data.question},{role:'assistant',content:result.answer});
      if ($('question').value.trim() === data.question) $('question').value = '';
      renderThread();
      aiStatus('');
    } else {
      state.covered = data.lines;
      book.ai = result;
      refreshStudy();
      const savedHere = await persist();
      if (controller.signal.aborted) return;
      aiStatus(!savedHere ? 'Could not save. Export your notes.' : data.lines.length < lines.length
        ? 'More captions available. Update again to continue.' : 'AI notes saved in this browser.');
    }
  } catch (error) {
    if (!controller.signal.aborted) {
      $('liveNotes').checked = false;
      aiStatus(error.message);
    }
  } finally {
    if (pending === controller) busy(null);
  }
}
$('generate').onclick = () => requestAI('notes');
$('liveNotes').onchange = () => { if ($('liveNotes').checked) requestAI('notes'); };
setInterval(() => { if ($('liveNotes').checked) requestAI('notes',true); },60000);
$('askForm').onsubmit = e => { e.preventDefault(); requestAI('ask'); };
for (const b of $('prompts').children) b.onclick = () => {
  $('question').value = b.textContent;
  $('askForm').requestSubmit();
};
document.addEventListener('bookchange', () => {
  pauseAI();
  $('question').value = '';
  refreshStudy();
  renderThread();
});
document.addEventListener('appearance', () => { renderStudy(); renderThread(); });
renderStudy();
