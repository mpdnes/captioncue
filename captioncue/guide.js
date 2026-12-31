'use strict';
// Keys live in this tab only. The server exposes just the presence of its own key.
let signingKey = '';
(() => {
  const guide = $('guide'), clip = $('demoClip'), setup = $('setup');
  guide.querySelector('.brand').replaceWith(document.querySelector('header .brand').cloneNode(true));
  const intro = $('guideTitle').innerHTML;
  const subtitle = $('guideText').textContent;
  const steps = [
    ['demoSigning','Read it or watch it.', 'Bring in captions from a microphone, reader link, live feed or transcript. Choose ASL beside a caption to review it with Sign-Speak. Try the play button.'],
    ['demoNotes','Catch up while you write.', 'Type in My notes. A count shows how many captions arrived while you wrote. Press Catch up in ASL beside the count to review just those captions.'],
    ['demoMark','Keep the important parts.', 'Select any words or bookmark a whole caption. Open Highlights to see them again, even after class. Export before you reload to keep the full transcript.'],
    ['demoQuestion','Ask in ASL.', 'Choose Ask a Question or select a caption to give IRIS 5 context. Watch the example, edit the English and choose whether to speak it aloud.'],
    ['demoRead','Make it yours.', 'Change the font, spacing, colors and caption size. Preview your choices before you return to class.']
  ];
  let index = -1, firstVisit = true, source = '', standalone = false;
  try { firstVisit = !localStorage.getItem('cue.welcome'); } catch {}
  function seen() {
    firstVisit = false;
    try { localStorage.setItem('cue.welcome','1'); } catch {}
  }
  function showGuide(n) {
    index = n;
    clip.pause();
    const step = steps[n];
    $('guideStep').textContent = step ? 'Tour  /  '+(n+1)+' of '+steps.length :
      offlineDemo ? 'CaptionCue · Offline demo' : 'Welcome to CaptionCue';
    if (step) $('guideTitle').textContent = step[1];
    else $('guideTitle').innerHTML = intro;
    $('guideText').textContent = step ? step[2] : subtitle;
    $('introActions').hidden = $('guideExamples').hidden = !!step;
    $('tourActions').hidden = !step;
    $('tourNext').textContent = n === steps.length-1 ? (offlineDemo ? 'Try sample class' : 'Set up notebook') : 'Next';
    $('skipGuide').textContent = firstVisit ? (offlineDemo ? 'Open notebook' : 'Skip setup') : 'Back to notebook';
    for (const [id] of steps) $(id).hidden = id !== (step?.[0] || 'demoSigning');
    if (!guide.open) guide.showModal();
    guide.scrollTop = 0;
    $('guideTitle').focus({preventScroll:true});
  }
  function playDemo() {
    clip.currentTime = 0;
    clip.play().catch(() => { clip.controls = true; });
  }
  function clipControl() {
    $('demoPlay').dataset.icon = clip.paused ? 'play' : 'pause';
    $('demoPlay').replaceChildren();
    drawIcon($('demoPlay'));
    $('demoPlay').setAttribute('aria-label',clip.paused ? 'Play ASL example' : 'Pause ASL example');
  }
  clip.onplay = clip.onpause = clipControl;
  $('demoPlay').onclick = clip.onclick = () => clip.paused ? playDemo() : clip.pause();
  $('guideQuestion').onclick = $('tourQuestion').onclick = () => {
    clip.pause();
    openQuestion(demoText);
    $('tryQuestion').click();
  };
  $('demoSave').onclick = () => {
    const on = $('quiz').classList.toggle('marked');
    $('demoSave').setAttribute('aria-pressed',String(on));
    $('demoSave').lastChild.textContent = on ? 'Saved · Undo' : 'Save highlight';
  };
  $('demoCatch').onclick = () => {
    $('demoNotes').hidden = true;
    $('demoSigning').hidden = false;
    playDemo();
  };
  $('demoSettings').onclick = $('guideAccess').onclick = () => $('preferences').showModal();
  $('startTour').onclick = $('tour').onclick = () => showGuide(0);
  $('tourNext').onclick = () => index === steps.length-1 ? begin() : showGuide(index+1);
  $('tourBack').onclick = () => showGuide(index-1);
  guide.onclose = () => clip.pause();
  guide.oncancel = seen;
  $('skipGuide').onclick = () => { seen(); guide.close(); };
  $('trySample').onclick = () => {
    seen();
    guide.close();
    if (captionText || active || book.notes || book.title || book.saved.length || book.ai) $('newBook').click();
    $('title').value = 'Biology · Sample class';
    $('title').dispatchEvent(new Event('input'));
    $('sampleClass').click();
    transcript.focus();
  };

  function choose(value) {
    source = value;
    for (const button of $('choices').children) button.setAttribute('aria-pressed',String(button.dataset.choice === value));
    $('nextSource').disabled = !value;
  }
  for (const button of $('choices').children) button.onclick = () => choose(button.dataset.choice);
  if (!Recognition) {
    const mic = $('choices').querySelector('[data-choice=mic]');
    mic.disabled = true;
    mic.querySelector('small').textContent = 'Unavailable here';
  }
  function setupStep(sign) {
    $('setupTitle').textContent = sign ? 'ASL with Sign-Speak' : 'How will you get captions?';
    $('setupStep').textContent = standalone ? 'Signing provider' : sign ? 'Step 2 of 3' : 'Step 1 of 3';
    $('sourceStep').hidden = sign;
    $('signStep').hidden = !sign;
    $('backSource').textContent = standalone ? 'Clear tab key' : 'Back';
    $('nextSign').textContent = standalone ? 'Save settings' : 'Continue';
    if (sign) {
      $('signKey').value = signingKey;
      $('quickSign').checked = $('aslAuto').checked;
      $('signState').textContent = '';
      fetch('/api/signing').then(r => r.json()).then(data => {
        $('signState').textContent = data.configured ? 'A key is configured on this computer. Leave blank to use it.'
          : 'Add your v1 key to sign new captions, or leave blank for now.';
      }).catch(() => { $('signState').textContent = 'Could not check the local configuration.'; });
    }
    if (!setup.open) setup.showModal();
    setup.scrollTop = 0;
    $('setupTitle').focus({preventScroll:true});
  }
  function begin() {
    if (offlineDemo) return $('trySample').click();
    seen();
    guide.close();
    standalone = false;
    choose('');
    setupStep(false);
  }
  $('begin').onclick = begin;
  $('panelSettings').onclick = $('signSettings').onclick = () => { standalone = true; setupStep(true); };
  $('laterSource').onclick = () => { choose(''); setupStep(true); };
  $('nextSource').onclick = () => setupStep(true);
  $('backSource').onclick = () => {
    if (!standalone) return setupStep(false);
    signingKey = '';
    $('aslAuto').checked = false;
    $('signKey').value = '';
    setup.close();
  };
  $('exitSetup').onclick = () => setup.close();
  setup.onclose = () => { $('signKey').value = ''; };
  $('signStep').onsubmit = e => {
    e.preventDefault();
    signingKey = $('signKey').value.trim();
    $('aslAuto').checked = $('quickSign').checked;
    setup.close();
    if (!standalone) openProvider(true);
  };
  $('backSign').onclick = () => $('providerDialog').close('back');
  $('skipAI').onclick = () => $('providerDialog').close('skip');
  $('providerDialog').addEventListener('close', () => {
    if ($('providerStep').hidden) return;
    const result = $('providerDialog').returnValue;
    if (result === 'back') return setupStep(true);
    if (!result || !source) return;
    if (source === 'sample') return $('trySample').click();
    if (active) stopSource();
    expandPane('');
    $('kind').value = source;
    $('addSource').click();
  });
  if (offlineDemo) {
    $('trySample').className = 'primary';
    $('introActions').before($('guideExamples'));
    $('aslInfo').textContent = 'This offline demo includes ASL for “The quiz is on Friday.” Run the full app with a Sign-Speak key to translate any passage.';
    $('ask').disabled = true;
    $('math').disabled = true;
  }
  if (firstVisit || offlineDemo) showGuide(-1);
})();
