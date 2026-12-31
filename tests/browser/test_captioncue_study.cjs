// Run from the repo root. Exercises the full local server with a fixture chat endpoint.
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const assert = require('node:assert/strict');
const http = require('node:http');
const {spawn} = require('node:child_process');
const {once} = require('node:events');

(async () => {
  const requests = [];
  const provider = http.createServer(async (req,res) => {
    let data = '';
    for await (const chunk of req) data += chunk;
    const body = JSON.parse(data);
    requests.push({body,url:req.url,auth:req.headers.authorization});
    const content = body.messages.at(-1).content.includes('New captions')
      ? JSON.stringify({topics:[{title:'Biology',points:[{text:'Plants use sunlight.',p:3}]}],
        announcements:[{text:'Quiz Friday',p:4}],terms:[{term:'photosynthesis',definition:'Makes sugar',p:3}]})
      : 'Friday [P4]';
    res.end(JSON.stringify({choices:[{message:{content}}]}));
  });
  provider.listen(0,'127.0.0.1');
  await once(provider,'listening');
  const base = 'http://127.0.0.1:'+provider.address().port+'/v1';
  const server = spawn('python',['-m','captioncue','--port','0'],{
    cwd:process.env.CUE_ROOT || process.cwd(), windowsHide:true,
    env:{...process.env,CAPTIONCUE_AI_BASE_URL:base,CAPTIONCUE_AI_MODEL:'local-test'}});
  let browser;
  try {
    const url = (await once(server.stdout,'data'))[0].toString().split(' ')[1].trim();
    browser = await chromium.launch();
    const p = await browser.newPage();
    p.setDefaultTimeout(5000);
    const errors = [];
    p.on('pageerror',e=>errors.push(e.message));
    await p.goto(url);
    await p.click('#begin');
    await p.click('#laterSource');
    await p.click('#nextSign');
    await p.waitForSelector('#providerDialog[open]');
    await p.selectOption('#provider','Custom');
    await p.fill('#apiKey','setup-test');
    await p.click('#providerForm .primary');
    await p.getByRole('button',{name:'Custom',exact:true}).waitFor();
    assert.equal(requests.length,0);
    await p.click('#configure');
    await p.click('#forget');
    await p.fill('#notes','Private text');
    await p.click('[data-insert="task"]');
    await p.click('#preview');
    await p.check('#rendered input');
    assert.equal(await p.inputValue('#notes'), '- [x] Private text');
    await p.click('#preview');
    await p.click('#sampleClass');
    await p.locator('#notes').press('End');
    await p.locator('#notes').press('!');
    await p.waitForSelector('#writingReplay');
    await p.click('#settings');
    await p.selectOption('#theme','cyan');
    await p.selectOption('#font','atkinson');
    await p.check('#bold');
    await p.locator('#size').press('ArrowRight');
    await p.keyboard.press('Escape');
    await p.selectOption('#view','line');
    assert.deepEqual(await p.locator('#transcript p').allTextContents(),
      ['Bring your lab notebook tomorrow.', 'The quiz is on Friday.']);
    await p.click('#configure');
    await p.fill('#apiKey','wrong-key');
    await p.selectOption('#provider','Custom');
    assert.equal(await p.inputValue('#apiKey'),'');
    await p.fill('#apiKey','fake-secret');
    await p.click('#providerForm .primary');
    await p.click('#aiNotes');
    assert.equal(requests.length,0);
    await p.click('#generate');
    await p.getByText('Quiz Friday',{exact:false}).waitFor();
    await p.click('#outline .cite');
    assert.equal(await p.inputValue('#view'),'full');
    assert.equal(await p.evaluate(()=>document.activeElement.dataset.p),'4');
    assert.equal(await p.locator('#transcript .keyTerm').count(),1);
    assert.equal(requests[0].url,'/v1/chat/completions');
    assert.equal(requests[0].auth,'Bearer fake-secret');
    assert.equal(requests[0].body.model,'local-test');
    assert(!JSON.stringify(requests).includes('Private text'));
    await p.click('#generate');
    await p.getByText('AI notes are up to date.').waitFor();
    await p.click('#ask');
    await p.fill('#question','When is the quiz?');
    await p.click('#sendAsk');
    await p.waitForSelector('#thread .cite');
    assert.equal(requests.length,2);
    assert(!await p.evaluate(()=>JSON.stringify([localStorage,sessionStorage]).includes('fake-secret')));
    await p.click('#newBook');
    await p.click('#ask');
    assert.equal(await p.innerText('#thread'),'');
    await p.selectOption('#books',{index:1});
    await p.reload();
    assert.equal(await p.inputValue('#theme'),'cyan');
    assert.equal(await p.inputValue('#size'),'23');
    assert.equal(await p.inputValue('#font'),'atkinson');
    assert(await p.isChecked('#bold'));
    await p.click('#aiNotes');
    await p.getByText('Quiz Friday',{exact:false}).waitFor();
    assert.equal(await p.locator('#outline .cite').count(),0);
    await p.click('#configure');
    await p.waitForSelector('#providerDialog[open]');
    assert.equal(await p.inputValue('#apiKey'),'');
    await p.keyboard.press('Escape');
    await p.click('#addOutline');
    assert((await p.inputValue('#notes')).includes('Plants use sunlight.'));
    await p.click('#settings');
    await p.click('#reset');
    await p.keyboard.press('Escape');
    await p.click('#addSource');
    await p.selectOption('#kind','paste');
    await p.fill('#pasteText','Teacher: What is x^2?');
    await p.click('#start');
    await p.waitForSelector('#transcript .katex');
    await p.waitForSelector('#transcript .speaker');
    assert.deepEqual(errors,[]);
    console.log('Notebook, accessibility and provider checks passed.');
  } finally {
    await browser?.close();
    server.kill();
    provider.close();
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
