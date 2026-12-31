// Local server only. Simulate TypeWell, AI notes and Sign-Speak errors in Chromium.
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch();
  try {
    const p = await browser.newPage({viewport:{width:1440,height:900}});
    p.setDefaultTimeout(6000);
    const errors = [], updates = [], ids = [];
    p.on('pageerror', e => errors.push(e.message));
    const url = process.env.CUE_URL || 'http://127.0.0.1:8770/';
    const clip = await p.request.get(new URL('example.webm',url).href);
    const click = id => p.click('#'+id);
    const add = async text => {
      await click('addSource');
      await p.selectOption('#kind','paste');
      await p.fill('#pasteText',text);
      await click('start');
    };
    let feed = {classNumber:1,status:'Connected',text:'Quiz on Tuesday.'};
    await p.route('**/api/typewell/*',r=>r.fulfill({json:
      r.request().url().endsWith('/start') ? {session:'fixture'} : feed}));
    await p.route('**/api/notes',r=>{
      updates.push(r.request().postDataJSON().lines.map(x=>x.text));
      return r.fulfill({json:{questions:[],announcements:[],examples:[],topics:[],terms:[]}});
    });
    let release;
    const holdFirst = new Promise(resolve=>release=resolve);
    await p.route('**/api/progress',r=>r.fulfill({json:{stage:'queued'}}));
    await p.route('**/api/asl',async r=>{
      ids.push(r.request().headers()['idempotency-key']);
      if (ids.length===1) await holdFirst;
      if (ids.length===1) return r.fulfill({status:504,json:{error:'Signing timed out.'}});
      return r.fulfill({response:clip});
    });
    await p.goto(url);
    await click('skipGuide');
    await click('addSource');
    await p.selectOption('#kind','typewell');
    await p.fill('#link','east.typewell.com/abcdefgh');
    await click('start');
    await p.getByText('Quiz on Tuesday.').waitFor();
    await p.locator('#transcript p').first().evaluate(el =>
      getSelection().setBaseAndExtent(el.firstChild,0,el.firstChild,16));
    await p.waitForSelector('#selectionTools');
    feed.text += '\nBring notes.';
    await p.getByText('Bring notes.').waitFor();
    assert.ok(await p.isVisible('#selectionTools'));
    feed.text = 'Quiz on Thursday.\nBring notes.';
    await p.getByText('Quiz on Thursday.').waitFor();
    assert.ok(!await p.isVisible('#selectionTools'));
    await click('askClass');
    assert.equal(await p.inputValue('#signContext'),'');
    await p.keyboard.press('Escape');
    await click('configure');
    await p.selectOption('#provider','Ollama local');
    await p.click('#providerForm .primary');
    await click('aiNotes');
    await p.check('#liveNotes');
    await p.getByText('AI notes saved in this browser.').waitFor();
    feed = {...feed,classNumber:2,text:'Private second class.'};
    await p.waitForSelector('#classChange[open]');
    assert.ok(!await p.isChecked('#liveNotes'));
    assert.ok(!(await p.innerText('#transcript')).includes(feed.text));
    await p.click('#classChange [value=new]');
    await p.getByText(feed.text,{exact:true}).waitFor();
    assert.deepEqual(await p.locator('#transcript p').allTextContents(),[feed.text]);
    assert.ok(!await p.isChecked('#liveNotes'));
    feed = {...feed,classNumber:3,text:'Third class.'};
    await p.click('#classChange [value=continue]');
    await p.getByText(feed.text,{exact:true}).waitFor();
    assert.deepEqual(await p.locator('#transcript p').allTextContents(),['Private second class.',feed.text]);
    assert.ok(!await p.isChecked('#liveNotes'));
    feed = {...feed,classNumber:4,text:'Declined.'};
    await p.waitForSelector('#classChange[open]');
    await p.keyboard.press('Escape');
    await p.waitForSelector('#addSource');
    assert.ok(!(await p.innerText('#transcript')).includes(feed.text));
    assert.deepEqual(updates,[['Quiz on Thursday.','Bring notes.']]);
    await click('addSource');
    await p.selectOption('#kind','paste');
    await p.fill('#pasteText','Unsubmitted draft');
    await p.keyboard.press('Escape');
    await click('newBook');
    assert.equal(await p.inputValue('#pasteText'),'');

    await p.fill('#notes','Taking notes');
    const parts = ['A'.repeat(360),'B'.repeat(360),'C'.repeat(360)];
    await add(parts.join('\n'));
    await click('writingReplay');
    assert.equal(await p.innerText('#partNumber'),'Part 1 of 3');
    await click('aslPlay');
    await p.getByText('Queued at Sign-Speak').waitFor();
    release();
    await p.getByText('Signing timed out.').waitFor();
    assert.ok(!await p.isVisible('#aslProgress'));
    await click('closePanel');
    assert.equal(await p.innerText('#writingCount'),'3 new captions while you wrote');
    await click('writingReplay');
    await click('aslPlay');
    await p.waitForFunction(()=>document.getElementById('aslVideo').ended);
    assert.ok(ids[0] && ids[0]===ids[1]);
    await click('closePanel');
    assert.equal(await p.innerText('#writingCount'),'2 new captions while you wrote');
    await click('writingReplay');
    assert.equal(await p.innerText('#aslText'),parts[1]);
    await click('nextPart');
    await click('aslPlay');
    await p.waitForFunction(()=>document.getElementById('aslVideo').ended);
    assert.notEqual(ids[1],ids[2]);
    await click('closePanel');
    assert.equal(await p.innerText('#writingCount'),'2 new captions while you wrote');
    await click('writingReplay');
    await add('New arrival.');
    await click('markCaughtUp');
    await click('writingReplay');
    assert.equal(await p.innerText('#aslText'),'New arrival.');
    await p.fill('#notes','Still writing');
    await click('markCaughtUp');
    await add('Next arrival.');
    await click('writingReplay');
    assert.equal(await p.innerText('#aslText'),'Next arrival.');
    assert.deepEqual(errors,[]);
    console.log('Class boundaries, corrections, retry identifiers and partial catch-up passed.');
  } finally {
    await browser.close();
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
