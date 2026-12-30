// CaptionCue uses the same rendered transcript for live, pasted and sample captions.
(() => {
  const video = $('aslVideo');
  const format = !video.canPlayType('video/mp4; codecs="avc1.42E01E"') &&
    video.canPlayType('video/webm; codecs="vp8"') ? 'video/webm' : 'video/mp4';
  const limit = 500;
  const examples = new WeakSet();
  const clips = new Map();
  const isDemo = () => parts[part] === demoText &&
    (examples.has(book) || book.saved.some(item => item.sample && item.text === demoText));
  let sampleTimer;
  document.addEventListener('sampleloaded', () => {
    examples.add(book);
    $('trySigning').hidden = false;
    writingStart = null;
    updateWriting();
  });
  $('trySigning').onclick = () => {
    finishSample();
    openPanel($('trySigning'));
    const row = [...transcript.children].find(el => el.dataset.raw === demoText);
    preview(demoText,'Sample caption',row);
    watch();
  };
  let currentRow = null;
  function markRow(row) {
    currentRow?.classList.remove('signing');
    currentRow = row;
    row?.classList.add('signing');
    row?.scrollIntoView({block:'nearest'});
  }
  document.addEventListener('transcriptrendered', () => {
    if (currentRow && (!currentRow.isConnected || currentRow.dataset.raw !== passage)) markRow(null);
  });
  let passage = '';
  let parts = [], part = 0;
  let videoURL = '';
  let request = null;
  let panelOpener;
  const marks = new Map();

  // Record the text boundary on the first edit, without reading or sharing the notes.
  let writingStart = null, writingEnd = null;
  const writingOption = $('aslLength').querySelector('[value=writing]');
  $('notes').addEventListener('input', () => {
    if (writingStart !== null) return;
    writingStart = captionText.length;
    if (samplePending) sampleTimer = setTimeout(finishSample, 1200);
  });
  function missed() {
    return writingStart === null ? '' : captionText.slice(writingStart).trim();
  }
  function updateWriting() {
    const text = missed();
    writingOption.disabled = !text;
    if (!text && $('aslLength').value === 'writing') $('aslLength').value = '2';
    const pending = writingEnd === null ? text : captionText.slice(writingEnd).trim();
    const count = pending ? pending.split(/\n+/).length : 0;
    $('writingBar').hidden = !count && !samplePending;
    $('writingReplay').hidden = !count;
    $('catchUp').lastChild.textContent = count ? 'Recent captions' : 'Catch up in ASL';
    const label = samplePending ? 'Try typing a note. A sample caption will arrive as you write.'
      : count ? count + (count === 1 ? ' new caption' : ' new captions') +
        (writingEnd === null ? ' while you wrote' : ' since you opened ASL') : '';
    if ($('writingCount').textContent !== label) $('writingCount').textContent = label;
  }

  function latest() {
    if ($('aslLength').value === 'writing') return missed();
    const count = Number($('aslLength').value);
    return captionText.trim().split(/(?<=[.?!])\s+|\n+/).slice(-count).join(' ');
  }

  function status(message) {
    $('aslStatus').textContent = message;
    $('aslStatus').hidden = !message;
  }

  function updateActions() {
    const exists = book.saved.some(item => item.text === passage);
    $('aslSave').hidden = !passage;
    $('aslSave').disabled = exists;
    $('aslSave').textContent = exists ? 'Saved' : parts.length > 1 ? 'Save full highlight' : 'Save highlight';
    const ready = isDemo() || clips.has(parts[part]);
    $('aslPlay').textContent = ready ? 'Play ASL' : parts.length > 1 ? 'Watch this part in ASL' : 'Watch in ASL';
    $('aslInfo').hidden = ready;
    $('demoHint').hidden = !isDemo();
    $('panelSettings').hidden = offlineDemo || ready;
    $('aslPlay').hidden = !passage || !!request || !!videoURL || (offlineDemo && !ready);
    $('aslLatest').hidden = !captionText || (!$('rangeRow').hidden && latest() === passage);
  }

  function clearVideo() {
    if (request) request.abort();
    request = null;
    if (!videoURL) return;
    video.pause();
    video.hidden = true;
    $('seek').hidden = $('videoControls').hidden = true;
    video.removeAttribute('src');
    video.load();
    $('aslDownload').hidden = true;
    $('aslDownload').removeAttribute('href');
    URL.revokeObjectURL(videoURL);
    videoURL = '';
  }

  // Split for the provider, but always save the original selection as one highlight.
  function splitPassage(text) {
    const chunks = [];
    while (text.length > limit) {
      const windowText = text.slice(0, limit);
      const sentence = Math.max(...['. ', '? ', '! ', '\n'].map(end => windowText.lastIndexOf(end)));
      let cut = sentence >= 0 ? sentence + 1 : windowText.lastIndexOf(' ');
      if (cut <= 0) cut = /[\uD800-\uDBFF]$/.test(windowText) ? limit - 1 : limit;
      chunks.push(text.slice(0, cut).trim());
      text = text.slice(cut).trimStart();
    }
    if (text) chunks.push(text);
    return chunks;
  }

  function showPart(index) {
    if (part !== index) clearVideo();
    part = index;
    $('parts').hidden = parts.length < 2;
    $('partNumber').textContent = parts.length ? 'Part ' + (part + 1) + ' of ' + parts.length : '';
    $('previousPart').disabled = part === 0;
    $('nextPart').disabled = part >= parts.length - 1;
    $('aslText').textContent = parts[part] || '';
    $('aslPassage').hidden = !passage;
    $('pane-asl').scrollTop = 0;
    if (!request) status(!passage ? 'Connect to a class, paste captions or open a saved highlight.' : '');
    updateActions();
  }

  $('previousPart').onclick = () => showPart(part - 1);
  $('nextPart').onclick = () => showPart(part + 1);
  function preview(text, origin, row = null) {
    writingEnd = origin === 'While I wrote' ? captionText.length : null;
    updateWriting();
    $('rangeRow').hidden = !['While I wrote','Recent captions',''].includes(origin);
    $('writingHint').hidden = $('rangeRow').hidden;
    $('saveFeedback').textContent = '';
    markRow(row);
    if (text !== passage) clearVideo();
    passage = text;
    parts = splitPassage(text);
    $('aslOrigin').textContent = origin;
    showPart(0);
  }

  function recent() {
    const text = latest();
    const row = [...transcript.children].reverse().find(el => el.dataset.raw === text);
    preview(text, $('aslLength').value === 'writing' ? 'While I wrote' : 'Recent captions', row);
  }
  function advanceWriting() {
    if (writingEnd === null) return;
    // A new caption may arrive during playback. Keep it in the next catch-up.
    if (captionText.slice(writingStart, writingEnd).trim() === passage) {
      writingStart = captionText.length > writingEnd ? writingEnd : null;
    }
    writingEnd = null;
    $('aslLength').value = '2';
    updateWriting();
  }

  function showStage() {
    $('highlights').hidden = true;
    $('pane-asl').hidden = false;
    $('pane-asl').focus();
  }
  function setOverlay() {
    const modal = !$('panel').hidden && matchMedia('(max-width:820px)').matches;
    for (const el of document.querySelectorAll('header,main>section')) el.inert = modal;
    document.body.classList.toggle('overlay',modal);
  }
  window.addEventListener('resize',setOverlay);
  function openPanel(opener) {
    panelOpener = opener;
    $('panel').hidden = false;
    $('catchUp').setAttribute('aria-expanded', 'true');
    setOverlay();
    showStage();
  }
  function closePanel() {
    video.pause();
    markRow(null);
    $('panel').hidden = true;
    setOverlay();
    $('catchUp').setAttribute('aria-expanded', 'false');
    advanceWriting();
    const target = panelOpener === $('writingReplay') && $('writingReplay').hidden ? $('notes') : panelOpener;
    target?.focus({preventScroll:true});
    panelOpener = null;
  }
  $('closePanel').onclick = closePanel;
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !document.querySelector('dialog[open]') && !$('panel').hidden && !document.fullscreenElement) closePanel();
  });

  async function watch() {
    if (!passage || request) return;
    if (offlineDemo && !isDemo()) return;
    if (videoURL) {
      video.currentTime = 0;
      video.play().catch(() => status('Press Play on the video to start.'));
      return;
    }
    const controller = new AbortController();
    request = controller;
    const excerpt = parts[part];
    const demo = isDemo();
    status(demo || clips.has(excerpt) ? 'Loading ASL…' : 'Sign-Speak is preparing your ASL video…');
    updateActions();
    try {
      let blob = clips.get(excerpt);
      if (!blob) {
        const response = demo
          ? await fetch($('demoClip').querySelector('source[type="'+format+'"]').src, {signal:controller.signal})
          : await fetch('/api/asl', {
              method:'POST', headers:{'Content-Type':'application/json', Accept:format},
              body:JSON.stringify({text:excerpt, key:signingKey || undefined}), signal:controller.signal
            });
        if (!response.ok) {
          const error = await response.json();
          if (!controller.signal.aborted) status(error.error || 'Could not create the ASL video.');
          return;
        }
        blob = await response.blob();
        if (controller.signal.aborted) return;
        // Bound tab memory. Replaying a recent caption should never spend another credit.
        clips.set(excerpt, blob);
        while (clips.size > 8 || [...clips.values()].reduce((n,b) => n+b.size,0) > 64000000) {
          clips.delete(clips.keys().next().value);
        }
      }
      videoURL = URL.createObjectURL(blob);
      $('aslDownload').download = blob.type === 'video/webm' ? 'CaptionCue-ASL.webm' : 'CaptionCue-ASL.mp4';
      $('aslDownload').href = videoURL;
      $('aslDownload').hidden = false;
      video.hidden = false;
      $('seek').hidden = $('videoControls').hidden = false;
      $('seek').value = 0;
      video.src = videoURL;
      status('');
      if (!$('panel').hidden && !$('pane-asl').hidden) {
        video.play().catch(() => {
          if (videoURL && !video.error) status('Press Play on the video to start.');
        });
      }
    } catch (_) {
      if (!controller.signal.aborted) status('Could not reach the reader. Try again.');
    } finally {
      if (request === controller) {
        request = null;
        updateActions();
      }
    }
  }

  function togglePlayback() {
    if (video.paused) video.play().catch(() => status('Unable to play the video. Try downloading it.'));
    else video.pause();
  }
  $('seek').oninput = () => { if (Number.isFinite(video.duration)) video.currentTime = Number($('seek').value); };
  video.onloadedmetadata = () => { $('seek').max = video.duration; };
  video.ontimeupdate = () => { $('seek').value = video.currentTime; };
  $('playPause').onclick = togglePlayback;
  video.onclick = togglePlayback;
  video.onplay = () => { $('playPause').textContent = 'Pause'; };
  video.onpause = () => { $('playPause').textContent = 'Play'; };
  video.onended = () => { $('playPause').textContent = 'Replay'; };
  $('aslSpeed').onchange = () => {
    video.defaultPlaybackRate = video.playbackRate = Number($('aslSpeed').value);
  };
  $('aslFull').hidden = !document.fullscreenEnabled && !video.webkitEnterFullscreen;
  $('aslFull').onclick = () => {
    if (document.fullscreenEnabled) video.requestFullscreen().catch(() => status('Full screen unavailable.'));
    else video.webkitEnterFullscreen();
  };
  document.addEventListener('fullscreenchange', () => { video.controls = document.fullscreenElement === video; });
  video.addEventListener('error', () => {
    if (videoURL) status('This browser cannot play the video. Download it to watch.');
  });
  transcript.addEventListener('click', event => {
    const button = event.target.closest('.lineActions button');
    if (!button) return;
    const row = button.closest('p');
    const text = row.dataset.raw;
    openPanel(button);
    preview(text, 'Caption '+row.dataset.p, row);
    if (button.classList.contains('saveLine')) {
      save(text);
    } else if (isDemo() || clips.has(parts[part]) || $('aslAuto').checked) {
      watch();
    }
  });
  function catchUp(opener) {
    openPanel(opener);
    recent();
    if (isDemo() || clips.has(parts[part]) || $('aslAuto').checked) watch();
  }
  $('catchUp').onclick = () => {
    if (samplePending || (offlineDemo && captionText.endsWith(demoText))) {
      finishSample();
      $('aslLength').value = '1';
    }
    catchUp($('catchUp'));
  };
  $('writingReplay').onclick = () => {
    advanceWriting();
    $('aslLength').value = 'writing';
    catchUp($('writingReplay'));
  };
  function openHighlights() {
    video.pause();
    $('pane-asl').hidden = true;
    $('highlights').hidden = false;
    $('highlights').focus();
    $('highlights').scrollTop = 0;
  }
  $('openSaved').onclick = () => {
    openPanel($('openSaved'));
    openHighlights();
  };
  $('showHighlights').onclick = openHighlights;
  $('returnASL').onclick = () => {
    showStage();
    if (!passage) recent();
  };
  $('aslLength').onchange = recent;
  $('aslLatest').onclick = recent;
  $('aslPlay').onclick = watch;
  $('aslSave').onclick = () => save(passage);

  // Only persist explicitly saved text. Signed clips are discarded on notebook change.
  function refreshMarks() {
    if (!CSS.highlights || !window.Highlight) return;
    CSS.highlights.set('cue', new Highlight(...Array.from(marks.values()).flat()));
  }

  function showHighlights() {
    const saved = book.saved;
    $('highlightLabel').textContent = 'Highlights (' + saved.length + ')';
    $('showHighlights').lastChild.textContent = 'View highlights (' + saved.length + ')';
    $('savedCount').textContent = '(' + saved.length + ')';
    $('exportHighlights').hidden = saved.length === 0;
    $('savedList').replaceChildren();
    for (const item of saved) {
      const row = make('li');
      const actions = make('div', 'asl-row');
      const open = make('button', '', 'Review in ASL');
      open.onclick = () => {
        showStage();
        preview(item.text, 'Saved highlight');
      };
      const remove = make('button', 'quiet-button', 'Remove');
      remove.onclick = () => {
        updateSaved(saved.filter(other => other !== item), 'Highlight removed.');
        marks.delete(item.text);
        refreshMarks();
        $('highlights').focus();
      };
      actions.append(open, remove);
      row.append(make('time', 'hint', new Date(item.at).toLocaleString()), make('p', '', item.text), actions);
      $('savedList').append(row);
    }
    updateActions();
  }

  function updateSaved(next, message) {
    book.saved = next;
    const saved = new Set(next.map(item => item.text));
    for (const row of transcript.children) row.classList.toggle('bookmarked',saved.has(row.dataset.raw));
    $('saveFeedback').textContent = persist() ? message : 'Only saved in memory. Export to keep your work.';
    showHighlights();
  }

  function save(text, ranges) {
    if (!text) return;
    const saved = book.saved;
    if (!saved.some(item => item.text === text)) {
      updateSaved([{text, at: Date.now(), sample: text === demoText && isDemo()}, ...saved], 'Saved in this browser.');
    } else {
      $('saveFeedback').textContent = 'Already saved in this browser.';
    }
    if (ranges && book.saved.some(item => item.text === text)) {
      marks.set(text, ranges);
      refreshMarks();
    }
  }

  $('exportHighlights').onclick = () => {
    const text = book.saved.map(item => new Date(item.at).toLocaleString() + '\n' + item.text).join('\n\n');
    download(text, 'CaptionCue-highlights.txt');
  };

  // Preserve paragraph breaks when the selection spans multiple caption updates.
  let selection;
  function readSelection() {
    const sel = window.getSelection();
    if (!sel.rangeCount || sel.isCollapsed || !transcript.contains(sel.anchorNode) || !transcript.contains(sel.focusNode)) return;
    const selected = sel.getRangeAt(0);
    const parts = [], ranges = [];
    const elements = transcript.children;
    for (const el of elements) {
      if (!selected.intersectsNode(el) || !el.getClientRects().length) continue;
      const range = document.createRange();
      range.selectNodeContents(el);
      if (el.contains(selected.startContainer)) range.setStart(selected.startContainer, selected.startOffset);
      if (el.contains(selected.endContainer)) range.setEnd(selected.endContainer, selected.endOffset);
      const clone = range.cloneContents();
      clone.querySelectorAll('.lineActions').forEach(node => node.remove());
      clone.querySelectorAll('.formula').forEach(node => node.replaceWith(node.dataset.source));
      const text = (clone.querySelector('.katex') ? el.dataset.raw : clone.textContent).trim();
      if (text) { parts.push(text); ranges.push(range); }
    }
    if (parts.length) return {text: parts.join('\n'), ranges};
  }

  document.addEventListener('selectionchange', () => {
    if ($('selectionTools').contains(document.activeElement)) return;
    selection = readSelection();
    $('selectionTools').hidden = !selection;
  });
  $('selectionTools').onmousedown = event => event.preventDefault();
  function useSelection(saveIt) {
    if (!selection) return;
    const {text, ranges} = selection;
    window.getSelection().removeAllRanges();
    $('selectionTools').hidden = true;
    openPanel($('catchUp'));
    preview(text, 'Selected captions');
    if (saveIt) save(text, ranges);
  }
  $('saveSelection').onclick = () => useSelection(true);
  $('signSelection').onclick = () => useSelection(false);
  $('askClass').onmousedown = event => { if (selection) event.preventDefault(); };
  $('askSelection').onclick = $('askClass').onclick = () => {
    const context = selection?.text || '';
    selection = null;
    window.getSelection().removeAllRanges();
    $('selectionTools').hidden = true;
    video.pause();
    openQuestion(context);
  };

  document.addEventListener('bookchange', () => {
    clearTimeout(sampleTimer);
    writingStart = writingEnd = null;
    writingOption.disabled = true;
    $('aslLength').value = '2';
    clips.clear();
    $('trySigning').hidden = !examples.has(book);
    closePanel();
    marks.clear();
    selection = null;
    $('saveFeedback').textContent = '';
    showHighlights();
    refreshMarks();
    $('selectionTools').hidden = true;
    $('aslAuto').checked = false;
    preview('', '');
  });
  document.addEventListener('captionschanged', () => {
    if (writingStart !== null && captionText.length < writingStart) writingStart = captionText.length;
    updateWriting();
    if (!passage && !$('panel').hidden) recent();
    else $('aslLatest').hidden = !captionText || (!$('rangeRow').hidden && latest() === passage);
  });

  showHighlights();
  recent();
})();
