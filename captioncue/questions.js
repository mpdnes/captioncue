'use strict';
// A single question lives only while this dialog is open. No notebook or AI provider is involved.
const openQuestion = (() => {
  const dialog = $('questionMode'), camera = $('webcam'), sample = $('questionSample');
  const context = $('signContext'), text = $('spokenText'), voice = $('voiceChoice');
  const action = $('cameraAction'), translate = $('translateVideo'), status = $('voiceStatus');
  const synth = window.speechSynthesis;
  const maxBytes = 16 * 1024 * 1024;
  const mime = ['video/webm;codecs=vp8','video/mp4','video/webm']
    .find(type => window.MediaRecorder?.isTypeSupported(type));
  let phase, stream, recorder, timer, blob, preview, task, utterance, audio, generation = 0;
  let draft = '', edited = false;
  const translationIds = new Map();
  const say = message => { status.textContent = message; };
  const speaking = () => !!(audio || utterance || task?.speech);
  function showCamera(button) {
    button.focus({preventScroll:true});
    const frame = $('cameraFrame').getBoundingClientRect(), box = dialog.getBoundingClientRect();
    if (frame.top < box.top + 8 || button.getBoundingClientRect().bottom > box.bottom - 8) {
      dialog.scrollTop += frame.top - box.top - 12;
    }
  }
  function showReview() {
    $('voiceReview').scrollIntoView({block:'nearest'});
    const button = speaking() ? $('stopVoice') : $('speakQuestion');
    button.scrollIntoView({block:'nearest'});
    if (speaking()) button.focus({preventScroll:true});
  }

  function update() {
    const busy = !!task || speaking();
    const capturing = ['opening','ready','recording','finishing'].includes(phase);
    const recording = phase === 'recording';
    dialog.classList.toggle('capturing',capturing);
    dialog.classList.toggle('speaking',speaking());
    action.hidden = offlineDemo || !mime || !navigator.mediaDevices?.getUserMedia;
    action.disabled = busy || phase === 'opening' || phase === 'finishing';
    action.textContent = ({opening:'Opening camera…',ready:'Start recording',recording:'Stop recording',
      finishing:'Finishing…',clip:'Record again'})[phase] || 'Turn on camera';
    $('recordTime').hidden = !recording;
    $('cameraFrame').classList.toggle('recording',recording);
    $('discardVideo').hidden = phase === 'idle' || phase === 'sample';
    $('discardVideo').disabled = busy;
    $('tryQuestion').hidden = capturing || !!blob;
    $('tryQuestion').lastChild.textContent = phase === 'sample' ? 'Replay example' : 'Try example';
    $('tryQuestion').disabled = busy;
    $('questionSettings').hidden = offlineDemo || capturing || busy;
    translate.hidden = !blob;
    translate.disabled = busy;
    translate.textContent = task && !task.speech ? 'Translating…' : 'Translate with IRIS 5';
    $('speakQuestion').disabled = busy || capturing || !text.value.trim();
    $('restoreQuestion').hidden = busy || capturing || !draft || edited;
    $('stopVoice').hidden = !speaking();
    $('speakQuestion').hidden = speaking();
    $('autoVoice').disabled = voice.disabled = context.readOnly = text.readOnly = busy || capturing;
    $('resetQuestion').disabled = capturing;
  }

  function releaseCamera() {
    clearInterval(timer);
    const old = recorder;
    recorder = null;
    if (old && old.state !== 'inactive') old.stop();
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    camera.srcObject = null;
    camera.classList.remove('mirrored');
  }
  function retireQuestion() {
    if (edited) draft = text.value.trim() ? text.value : '';
    edited = false;
    text.value = '';
  }
  function clearClip() {
    generation++;
    retireQuestion();
    translationIds.clear();
    releaseCamera();
    camera.pause();
    camera.removeAttribute('src');
    camera.controls = false;
    sample.pause();
    sample.hidden = camera.hidden = true;
    $('cameraGuide').hidden = false;
    if (preview) URL.revokeObjectURL(preview);
    preview = blob = null;
    phase = 'idle';
  }
  function stopSpeech() {
    if (utterance) {
      utterance.onend = utterance.onerror = null;
      synth.cancel();
      utterance = null;
    }
    if (audio) {
      audio.pause();
      audio.onended = audio.onerror = null;
      URL.revokeObjectURL(audio.src);
      audio = null;
    }
    if (task?.speech) {
      task.abort();
      task = null;
    }
    update();
  }
  function reset() {
    task?.abort();
    task = null;
    stopSpeech();
    clearClip();
    draft = '';
    $('autoVoice').checked = false;
    say('');
    update();
  }
  function cameraError(message) {
    clearClip();
    say(message);
    update();
    status.scrollIntoView({block:'nearest'});
  }
  async function startCamera() {
    clearClip();
    phase = 'opening';
    const id = generation;
    say('Allow camera access to preview your signing.');
    update();
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        audio:false, video:{facingMode:'user',width:{ideal:960},height:{ideal:720},frameRate:{ideal:30}}
      });
      if (id !== generation || !dialog.open) return media.getTracks().forEach(track => track.stop());
      stream = media;
      media.getVideoTracks()[0].onended = () => {
        if (stream === media) cameraError('Camera disconnected. Please try again.');
      };
      $('cameraGuide').hidden = true;
      camera.hidden = false;
      camera.classList.add('mirrored');
      camera.srcObject = media;
      await camera.play();
      if (id !== generation) return;
      phase = 'ready';
      say('Camera on. Check your framing, then start recording.');
      update();
      showCamera(action);
    } catch (error) {
      if (id === generation) cameraError(error.name === 'NotAllowedError'
        ? 'Camera blocked. Allow camera access or type your question.'
        : 'Camera unavailable. Check your camera or type your question.');
    }
  }
  function record() {
    try {
      const current = recorder = new MediaRecorder(stream, {mimeType:mime,videoBitsPerSecond:2000000});
      const chunks = [];
      let size = 0;
      current.ondataavailable = e => {
        if (recorder !== current) return;
        size += e.data.size;
        if (size > maxBytes) return cameraError('Video exceeded 16 MB. Record a shorter question.');
        chunks.push(e.data);
      };
      current.onerror = () => {
        if (recorder === current) cameraError('Recording failed. Try again or type your question.');
      };
      current.onstop = () => {
        if (recorder !== current) return;
        releaseCamera();
        if (!size) return cameraError('No video captured. Try again.');
        blob = new Blob(chunks, {type:mime.split(';')[0]});
        preview = URL.createObjectURL(blob);
        camera.src = preview;
        camera.controls = true;
        phase = 'clip';
        say('Camera off. Review the clip and context before sending.');
        update();
        showCamera(translate);
      };
      current.start(500);
      phase = 'recording';
      const start = performance.now();
      const tick = () => {
        const left = 45 - Math.floor((performance.now() - start) / 1000);
        $('recordTime').textContent = 'Recording · ' + left + 's left';
        if (left <= 0) finish();
      };
      timer = setInterval(tick,250);
      tick();
      say('Recording video without sound.');
      update();
      showCamera(action);
    } catch { cameraError('Could not record video. Try another browser or type your question.'); }
  }
  function finish() {
    clearInterval(timer);
    phase = 'finishing';
    update();
    if (recorder?.state === 'recording') recorder.stop();
  }
  action.onclick = () => phase === 'ready' ? record() : phase === 'recording' ? finish() : startCamera();
  $('discardVideo').onclick = () => { clearClip(); say('Recording discarded.'); update(); action.focus(); };
  $('questionSettings').onclick = () => $('signSettings').click();
  $('tryQuestion').onclick = () => {
    clearClip();
    phase = 'sample';
    $('cameraGuide').hidden = true;
    sample.hidden = false;
    sample.currentTime = 0;
    sample.play().catch(() => { sample.controls = true; });
    text.value = "What'll be on the quiz?";
    say('Example translated earlier by IRIS 5 using the quiz date as context.');
    update();
    showCamera($('tryQuestion'));
  };
  sample.onended = () => {
    if (phase === 'sample' && dialog.open && matchMedia('(max-width:780px)').matches) {
      showReview();
    }
  };
  function encode(video) {
    return new Promise((resolve,reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Could not read the recording.'));
      reader.onload = () => resolve(reader.result.split(',')[1]);
      reader.readAsDataURL(video);
    });
  }
  async function post(path, payload, controller) {
    const headers = {'Content-Type':'application/json'};
    if (path === 'translate') {
      headers['Idempotency-Key'] = translationIds.get(payload.context);
    }
    const response = await fetch('/api/'+path, {method:'POST',signal:controller.signal,
      headers,body:JSON.stringify({...payload,key:signingKey || undefined})});
    if (!response.ok) {
      const result = await response.json();
      if (!controller.signal.aborted && path === 'translate' && result.terminal) translationIds.delete(payload.context);
      throw new Error(result.error || 'Sign-Speak request failed.');
    }
    return path === 'speech' ? response.blob() : response.json();
  }
  translate.onclick = async () => {
    if (!blob || task || offlineDemo) return;
    camera.pause();
    retireQuestion();
    const controller = task = new AbortController();
    update();
    say('');
    const hint = context.value.trim();
    if (!translationIds.has(hint)) translationIds.set(hint, crypto.randomUUID());
    const stopProgress = trackProgress($('questionProgress'), translationIds.get(hint), controller.signal, true);
    try {
      const payload = {mime:blob.type,context:hint,video:await encode(blob)};
      if (controller.signal.aborted) return;
      const result = await post('translate',payload,controller);
      if (controller.signal.aborted || !dialog.open) return;
      stopProgress();
      if (!result.text?.trim()) throw new Error('No translation received. Try again.');
      translationIds.delete(payload.context);
      task = null;
      text.value = result.text;
      say('Translation ready. Check it before speaking.');
      update();
      if ($('autoVoice').checked) speak();
      else {
        text.focus({preventScroll:true});
        showReview();
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      stopProgress();
      task = null;
      say(error.message);
      update();
      status.scrollIntoView({block:'nearest'});
    }
  };

  function ended(message) {
    stopSpeech();
    say(message);
    $('speakQuestion').focus({preventScroll:true});
  }
  async function speak() {
    const input = text.value.trim();
    if (!input || task || speaking() || !dialog.open) return;
    camera.pause();
    sample.pause();
    const failed = () => ended('Speech unavailable. Try a different voice or check audio permissions.');
    const done = () => ended('Finished speaking.');
    if (voice.value === 'device') {
      if (!synth || !window.SpeechSynthesisUtterance) return failed();
      utterance = new SpeechSynthesisUtterance(input);
      utterance.lang = 'en-US';
      const local = synth.getVoices().find(v => v.localService && /^en[-_]/i.test(v.lang));
      if (local) utterance.voice = local;
      utterance.onend = done;
      utterance.onerror = failed;
      say('Speaking aloud…');
      update();
      showReview();
      synth.speak(utterance);
    } else {
      if (offlineDemo) return;
      const controller = task = new AbortController();
      controller.speech = true;
      say('Preparing speech with Sign-Speak…');
      update();
      showReview();
      try {
        const sound = await post('speech',{text:input,voice:voice.value},controller);
        if (controller.signal.aborted || !dialog.open) return;
        const player = audio = new Audio(URL.createObjectURL(sound));
        showReview();
        player.onended = done;
        player.onerror = failed;
        await player.play();
        if (audio === player) say('Speaking aloud…');
      } catch (error) {
        if (!controller.signal.aborted) ended(error.message || 'Could not play the question.');
      }
    }
  }
  voice.onchange = () => {
    $('voiceHelp').textContent = voice.value === 'device'
      ? 'Uses your browser’s English voice. Some devices use an online service.'
      : 'Sends only the question text to Sign-Speak for speech. Fees may apply.';
  };
  text.oninput = () => { edited = true; say(''); update(); };
  $('restoreQuestion').onclick = () => {
    text.value = draft;
    draft = '';
    text.oninput();
    text.focus();
  };
  $('stopVoice').onclick = () => ended('Speech stopped.');
  $('speakQuestion').onclick = speak;
  $('resetQuestion').onclick = () => { reset(); context.value = ''; context.focus(); };
  function close() {
    reset();
    context.value = '';
  }
  dialog.onclose = close;
  window.addEventListener('pagehide',close);
  document.addEventListener('bookchange', () => { if (dialog.open) dialog.close(); });
  if (offlineDemo) {
    voice.length = 1;
    $('autoVoiceLabel').hidden = true;
    $('voicePrivacy').textContent = 'Offline sample. Open the full app to sign your own question with a webcam.';
  }
  return selection => {
    reset();
    context.value = selection.slice(0,1500);
    if (selection.length > 1500) say('Only the first 1,500 characters were included. Edit the context as needed.');
    else if (action.hidden && !offlineDemo) say('Camera recording unavailable here. Try Chrome or Firefox.');
    voice.onchange();
    dialog.showModal();
    dialog.scrollTop = 0;
    $('voiceTitle').focus({preventScroll:true});
  };
})();
