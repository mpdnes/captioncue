'use strict';
const preferences = [...$('preferences').querySelectorAll('input,select'), $('view')];
const defaults = new Map(preferences.map(el => [el, el.type === 'checkbox' ? el.checked : el.value]));
const fonts = {system:'"Segoe UI",system-ui', atkinson:'Atkinson', lexend:'Lexend', opendyslexic:'OpenDyslexic', serif:'Georgia,serif', mono:'monospace'};
const darkDevice = matchMedia('(prefers-color-scheme:dark)');
let appearanceVersion = 0;
function luminance(hex) {
  return hex.slice(1).match(/../g).reduce((total, pair, index) => {
    const n = parseInt(pair,16)/255;
    return total + [0.2126,0.7152,0.0722][index] * (n <= .04045 ? n/12.92 : ((n+.055)/1.055)**2.4);
  },0);
}

function appearance() {
  const root = document.documentElement;
  const theme = $('theme').value;
  root.dataset.theme = theme === 'auto' ? (darkDevice.matches ? 'dark' : 'light') : theme;
  $('colors').hidden = theme !== 'custom';
  const ink = $('ink').value, page = $('page').value;
  const [a,b] = [luminance(ink),luminance(page)].sort((x,y) => x-y);
  const ratio = (b+.05)/(a+.05);
  $('ratio').textContent = 'Contrast ' + ratio.toFixed(2) + ' to 1' + (ratio < 4.5 ? ' · Low contrast. Choose colors farther apart.' : '');
  const style = root.style;
  style.setProperty('--ink',ink);
  style.setProperty('--page',page);
  style.setProperty('--font',fonts[$('font').value]);
  style.setProperty('--weight',$('bold').checked ? 700 : 400);
  style.setProperty('--measure',$('measure').value);
  for (const range of preferences.filter(el => el.type === 'range')) {
    const unit = /size/i.test(range.id) ? 'px' : range.id === 'leading' ? '' : 'em';
    style.setProperty('--'+range.id,range.value+unit);
    range.previousElementSibling.value = range.value+unit;
  }
  root.dataset.terms = $('terms').value;
  root.dataset.view = $('view').value;
  root.classList.toggle('ruled',$('ruled').checked);
  root.classList.toggle('fade',$('fade').checked);
  root.classList.toggle('stamps',$('stamps').checked);
  const values = Object.fromEntries(preferences.map(el => [el.id, el.type === 'checkbox' ? el.checked : el.value]));
  try { localStorage.setItem('cue.reading',JSON.stringify(values)); } catch {}
  appearanceVersion++;
  renderTranscript($('follow').checked && atBottom());
  document.dispatchEvent(new Event('appearance'));
}

function loadPreferences(reset = false) {
  let values = {};
  try {
    if (!reset) values = JSON.parse(localStorage.getItem('cue.reading')) ||
      {theme:localStorage.getItem('cue.theme'),size:localStorage.getItem('cue.size')};
  } catch {}
  for (const [el, fallback] of defaults) {
    if (el.type === 'checkbox') el.checked = values[el.id] ?? fallback;
    else {
      el.value = values[el.id] ?? fallback;
      if (!el.value) el.value = fallback;
    }
    el.oninput = appearance;
  }
  appearance();
}

function drawText(parent, text, terms = []) {
  const patterns = [];
  if ($('math').checked && window.katex) patterns.push('\\\\\\(.{1,500}?\\\\\\)|\\b(?:[a-z]|\\d+)\\^(?:\\d+|[a-z])\\b');
  if (terms.length && $('terms').value !== 'off') {
    const literals = terms.map(item => item.term.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'));
    patterns.push('\\b(?:'+literals.join('|')+')\\b');
  }
  let cursor = 0;
  if (patterns.length) for (const m of text.matchAll(new RegExp(patterns.join('|'),'gi'))) {
    const raw = m[0];
    if (cursor < m.index) parent.append(text.slice(cursor,m.index));
    if ($('math').checked && window.katex && (raw.startsWith('\\(') || raw.includes('^'))) {
      const span = make('span','formula');
      span.dataset.source = raw;
      try {
        katex.render(raw.startsWith('\\(') ? raw.slice(2,-2) : raw,span,
          {throwOnError:true,trust:false,maxExpand:200,maxSize:10});
        parent.append(span);
      } catch { parent.append(raw); }
    } else parent.append(make('span','keyTerm',raw));
    cursor = m.index + raw.length;
  }
  if (cursor < text.length) parent.append(text.slice(cursor));
}

function renderTranscript(follow = false) {
  const view = $('view').value;
  const rows = lines.slice();
  if (interim && !$('hold').checked) rows.push({text:interim, time: Math.floor(Date.now()/1000), draft:true});
  $('empty').hidden = !!rows.length;
  transcript.hidden = !rows.length;
  const start = view === 'focus' ? Math.max(0,rows.length-3) : view === 'line' ? Math.max(0,rows.length-2) : 0;
  let sentences = $('previous').checked ? 2 : 1;
  if (view === 'line') {
    for (let i=rows.length-1; i>=start; i--) {
      const pieces = rows[i].text.split(/(?<=[.?!])\s+/);
      const text = sentences > 0 ? pieces.slice(-sentences).join(' ') : '';
      sentences -= pieces.length;
      rows[i] = {...rows[i],text};
    }
  }
  const saved = new Set(book.saved.map(item => item.text));
  let visible = 0;
  for (let i=start; i<rows.length; i++) {
    const {text,time,draft} = rows[i];
    if (!text) continue;
    let p = transcript.children[visible++];
    if (!p) {
      p = make('p');
      p.tabIndex = -1;
      transcript.append(p);
    }
    if (p.dataset.raw === text && p.version === appearanceVersion && p.dataset.p === String(i+1)
        && p.timestamp === time && p.draft === draft) continue;
    p.replaceChildren();
    p.dataset.raw = text;
    p.dataset.p = i+1;
    p.timestamp = time;
    p.version = appearanceVersion;
    p.draft = draft;
    p.dataset.time = new Date(time*1000).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
    p.classList.toggle('partial',!!draft);
    p.classList.toggle('bookmarked', saved.has(text));
    p.classList.toggle('question',$('markQuestions').checked && text.includes('?'));
    const speaker = $('speakers').checked && text.match(/^[\p{L}][\p{L}\d .'-]{0,30}:\s+/u)?.[0];
    if (speaker) p.append(make('span','speaker',speaker));
    drawText(p, speaker ? text.slice(speaker.length) : text, book.ai?.terms);
    if (!draft) {
      const actions = make('span','lineActions');
      for (const [name,label,icon] of [['signLine','ASL for caption ','play'],['saveLine','Bookmark caption ','bookmark']]) {
        const button = make('button',name);
        button.dataset.icon = icon;
        button.title = label+(i+1);
        button.setAttribute('aria-label',button.title);
        button.setAttribute('aria-controls','panel');
        drawIcon(button);
        actions.append(button);
      }
      p.append(actions);
    }
  }
  while (transcript.children.length > visible) transcript.lastChild.remove();
  document.dispatchEvent(new Event('transcriptrendered'));
  if (follow || view === 'line') transcript.scrollTop = transcript.scrollHeight;
  $('latest').hidden = atBottom();
}
function revealParagraph(n) {
  expandPane('');
  $('view').value = 'full';
  appearance();
  const target = transcript.children[n-1];
  if (target) {
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'center'});
  }
}
$('reset').onclick = () => loadPreferences(true);
darkDevice.onchange = appearance;
document.addEventListener('keydown', event => {
  if (!$('keys').checked || event.ctrlKey || event.altKey || event.metaKey || event.defaultPrevented ||
      event.target.closest('input,textarea,select,[contenteditable]') || document.querySelector('dialog[open]')) return;
  const key = event.key.toLowerCase();
  if (['1','2','3'].includes(key)) {
    $('view').value = ['line','focus','full'][key-1];
    appearance();
  } else if (['+','=','-','0'].includes(key)) {
    $('size').value = key === '0' ? 22 : +$('size').value + (key === '-' ? -2 : 2);
    appearance();
  } else {
    const action = {j:'latest',n:'mine',a:'ask',q:'askClass',s:'settings'}[key];
    if (!action) return;
    $(action).click();
  }
  event.preventDefault();
});
loadPreferences();
showBook(book);
