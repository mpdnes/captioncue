// Open two tabs in a fresh browser profile. Never touch a real notebook.
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    context.setDefaultTimeout(5000);
    const errors = [];
    const open = async () => {
      const page = await context.newPage();
      page.on('pageerror',e=>errors.push(e.message));
      await page.goto(process.env.CUE_URL || 'http://127.0.0.1:8770/');
      return page;
    };
    const a = await open();
    const saved = () => a.evaluate(()=>JSON.parse(localStorage.getItem('cue.books')));
    const waitForNote = value => a.waitForFunction(value =>
      JSON.parse(localStorage.getItem('cue.books')).some(b=>b.notes===value), value);
    await a.click('#skipGuide');
    await a.fill('#title','Biology');
    await a.fill('#notes','Initial');
    await waitForNote('Initial');
    const b = await open();
    await a.fill('#notes','Original');
    await a.click('#newBook');
    await a.fill('#title','Math');
    await a.fill('#notes','Inequalities');
    await waitForNote('Inequalities');
    await b.fill('#notes','Parallel edit');
    await waitForNote('Parallel edit');
    assert.deepEqual((await saved()).map(x=>x.notes).sort(),['Inequalities','Original','Parallel edit']);
    assert.match(await b.innerText('#saveState'),/saved as a copy/);
    await b.reload();
    assert.equal(await b.inputValue('#notes'),'Parallel edit');
    assert.match(await b.locator('#books option:checked').textContent(),/copy/);

    // Independent edits and deletion must never restore an old list.
    await Promise.all([a.fill('#notes','Equations'),b.fill('#notes','Leaves')]);
    await waitForNote('Leaves');
    await waitForNote('Equations');
    await b.selectOption('#books',{label:'Biology'});
    b.once('dialog',dialog=>dialog.accept());
    await b.click('#deleteBook');
    await a.waitForFunction(()=>JSON.parse(localStorage.getItem('cue.books')).length===2);
    await a.fill('#notes','Geometry');
    await waitForNote('Geometry');
    assert.deepEqual((await saved()).map(x=>x.notes).sort(),['Geometry','Leaves']);
    await b.selectOption('#books',{label:'Math'});
    await a.fill('#notes','Calculus');
    await waitForNote('Calculus');
    b.once('dialog',dialog=>dialog.accept());
    await b.click('#deleteBook');
    await b.getByText(/latest version was kept/).waitFor();
    assert.deepEqual((await saved()).map(x=>x.notes).sort(),['Calculus','Leaves']);
    await a.fill('#notes','Last keystroke');
    await a.reload();
    assert.equal(await a.inputValue('#notes'),'Last keystroke');
    assert.deepEqual(errors,[]);
    console.log('Concurrent notebooks, conflict copies and stale deletions passed.');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
