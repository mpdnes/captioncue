'use strict';
const icons = {
  camera:'M3 6h12v12H3zM15 10l6-4v12l-6-4z',
  speak:'M3 9h4l5-5v16l-5-5H3zM16 8q4 4 0 8M19 5q7 7 0 14',
  pause:'M8 5v14M16 5v14', tour:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M16 8l-2.5 5.5L8 16l2.5-5.5z',
  signal:'M3 17v-2m6 2v-6m6 6V7m6 10V3',
  hand:'M7 13V5a1.5 1.5 0 0 1 3 0v6-8a1.5 1.5 0 0 1 3 0v8-6a1.5 1.5 0 0 1 3 0v7-4a1.5 1.5 0 0 1 3 0v7a7 7 0 0 1-12.5 4.5L2 13a1.7 1.7 0 0 1 2.5-2zM21 4l1-1M18 2V1',
  add:'M12 5v14M5 12h14', back:'M3 4v6h6M3 10a9 9 0 1 1 2 8M11 9l5 3-5 3z',
  access:'M4 7q8 4 16 0M12 9v5m0 0-4 7m4-7 4 7M14 4a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  sliders:'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  pen:'M4 16 17 3q1-1 2 0l2 2q1 1 0 2L8 20l-5 1zM14 6l4 4M13 21h8',
  spark:'M10 4q1 9 8 9-7 0-8 9-1-9-8-9 7 0 8-9zM19 2v6m-3-3h6',
  ask:'M3 4h18v13H9l-6 4zM8 9h8m-8 4h5',expand:'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5',
  calendar:'M4 5h16v16H4zM4 10h16M8 3v4m8-4v4', heading:'M5 5v14m13-14v14M5 12h13',
  list:'M8 6h13M8 12h13M8 18h13M3 6h.5M3 12h.5M3 18h.5',
  task:'M20 12v8H4V4h12M8 11l4 4 9-10',clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l4 2',
  eye:'M2 12q10-16 20 0-10 16-20 0M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  trash:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  bookmark:'M6 3h12v18l-6-4-6 4z',download:'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
  cc:'M4 4h16q2 0 2 2v12q0 2-2 2H4q-2 0-2-2V6q0-2 2-2M10 9q-5-1-5 3t5 3M19 9q-5-1-5 3t5 3',
  mic:'M9 5a3 3 0 1 1 6 0v7a3 3 0 1 1-6 0zM5 11a7 7 0 1 0 14 0M12 18v4',
  link:'M9 15l6-6M7 12l-2 2a4 4 0 0 0 5 6l4-4M10 8l4-4a4 4 0 0 1 6 6l-3 3',
  file:'M5 3h9l5 5v13H5zM14 3v6h5M9 13h6m-6 4h4',play:'M7 4l13 8-13 8z'
};
function drawIcon(el) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  const path = document.createElementNS(svg.namespaceURI,'path');
  path.setAttribute('d', icons[el.dataset.icon]);
  svg.append(path);
  el.prepend(svg);
}
for (const el of document.querySelectorAll('[data-icon]')) drawIcon(el);
for (const button of document.querySelectorAll('[data-source]')) button.onclick = () => {
  $('kind').value = button.dataset.source;
  $('addSource').click();
};
function expandPane(id) {
  document.body.dataset.expanded = id;
  for (const b of document.querySelectorAll('.expand')) {
    const pane = b.closest('section').id;
    b.title = id === pane ? 'Restore split view' : 'Expand ' + (pane === 'paper' ? 'notebook' : 'captions');
    b.setAttribute('aria-label',b.title);
    b.setAttribute('aria-pressed',String(id === pane));
  }
}
for (const b of document.querySelectorAll('.expand')) b.onclick = () => {
  expandPane(document.body.dataset.expanded ? '' : b.closest('section').id);
};
const notes = $('notes');
const tabs = document.querySelectorAll('[data-pane]');
function openPane(name) {
  if (document.body.dataset.expanded === 'captions') expandPane('');
  for (const tab of tabs) {
    const chosen = tab.dataset.pane === name;
    $(tab.dataset.pane).hidden = !chosen;
    tab.setAttribute('aria-pressed',String(chosen));
  }
  $('aiInfo').hidden = name === 'editor';
  if (name === 'questions') $('question').focus({preventScroll:true});
}
for (const tab of tabs) tab.onclick = () => openPane(tab.dataset.pane);

function renderPreview() {
  const preview = $('rendered');
  preview.replaceChildren();
  let offset = 0;
  for (const line of book.notes.split('\n')) {
    const start = offset;
    offset += line.length+1;
    const task = /^- \[([ x])\] /.exec(line);
    const node = make(line.startsWith('## ') ? 'h2' : task ? 'label' : 'p');
    if (task) {
      const check = make('input');
      check.type = 'checkbox';
      check.checked = task[1] === 'x';
      check.setAttribute('aria-label',line.slice(6) || 'Task');
      check.onchange = () => {
        notes.setRangeText(check.checked ? 'x' : ' ',start+3,start+4);
        notes.dispatchEvent(new Event('input'));
      };
      node.append(check);
    }
    drawText(node,task ? line.slice(6) : line.replace(/^## /,'') || '\u00a0');
    preview.append(node);
  }
  if (!book.notes) preview.textContent = 'Your notes will appear here.';
}
function previewMode(show) {
  notes.hidden = show;
  $('rendered').hidden = !show;
  $('preview').setAttribute('aria-pressed',String(show));
  $('preview').lastChild.textContent = show ? 'Edit' : 'Preview';
  for (const b of document.querySelectorAll('[data-insert]')) b.disabled = show;
  if (show) renderPreview();
}
$('preview').onclick = () => { previewMode(!notes.hidden); if (!notes.hidden) notes.focus(); };
function insertText(text, start = notes.selectionStart, end = notes.selectionEnd) {
  notes.focus();
  notes.setSelectionRange(start,end);
  // Use native editing when available so the user can undo toolbar insertions.
  if (!document.execCommand('insertText',false,text)) {
    notes.setRangeText(text,start,end,'end');
    notes.dispatchEvent(new Event('input'));
  }
}
for (const button of document.querySelectorAll('[data-insert]')) button.onclick = () => {
  const kind = button.dataset.insert;
  if (kind === 'time') return insertText(new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})+' ');
  const prefix = {heading:'## ',bullet:'• ',task:'- [ ] '}[kind];
  const start = notes.value.slice(0,notes.selectionStart).lastIndexOf('\n')+1;
  const end = notes.value.indexOf('\n',notes.selectionEnd);
  const stop = end < 0 ? notes.value.length : end;
  const text = notes.value.slice(start,stop).split('\n').map(line => line.startsWith(prefix)
    ? line.slice(prefix.length) : prefix + line.replace(/^(## |• |- \[[ x]\] )/,'')).join('\n');
  insertText(text,start,stop);
};
function wordCount() {
  const n = (notes.value.match(/\S+/g)||[]).filter(w => !['•','##','-','[',']','[x]'].includes(w)).length;
  $('words').textContent = n + (n === 1 ? ' word' : ' words');
}
notes.addEventListener('input',wordCount);
document.addEventListener('appearance',() => { if (notes.hidden) renderPreview(); });
document.addEventListener('bookchange',() => { expandPane(''); openPane('editor'); previewMode(false); wordCount(); });
wordCount();
