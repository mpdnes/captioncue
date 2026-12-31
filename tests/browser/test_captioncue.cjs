// Run against python -m captioncue. No live microphone or paid API requests.
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const assert = require('node:assert/strict');
const http = require('node:http');

(async () => {
  const browser = await chromium.launch();
  let stream;
  const feed = http.createServer((req, res) => {
    stream = res;
    res.writeHead(200, {'Content-Type':'text/event-stream', 'Access-Control-Allow-Origin':'*'});
    res.write('data: {"text":"An interim","final":false}\n\n');
  });
  await new Promise(resolve => feed.listen(0, '127.0.0.1', resolve));
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    const errors = [], sent = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/api/asl', route => {
      sent.push(route.request().postDataJSON());
      return route.fulfill({status:503,json:{error:'Test unavailable'}});
    });
    await page.addInitScript(() => {
      window.SpeechRecognition = class {
        start() {
          this.onstart();
          this.onresult({resultIndex:0, results:[{0:{transcript:'Microphone test.'}, isFinal:true}]});
        }
        abort() {}
      };
    });
    await page.goto(process.env.CUE_URL || 'http://127.0.0.1:8770/');
    await page.click('#skipGuide');
    const choose = async kind => {
      await page.click('#addSource');
      await page.selectOption('#kind', kind);
    };
    await page.fill('#title','Biology');
    await page.fill('#notes','Private notes');
    await page.click('#sampleClass');
    assert.equal(await page.locator('#transcript p').count(),3);
    await page.locator('#notes').press('End');
    await page.locator('#notes').press('!');
    await page.waitForSelector('#writingReplay');
    assert.equal(await page.innerText('#writingCount'),'1 new caption while you wrote');
    await page.click('#catchUp');
    assert.equal(await page.innerText('#aslText'), 'Bring your lab notebook tomorrow. The quiz is on Friday.');
    await page.click('#closePanel');
    await page.locator('#transcript p').first().evaluate(p => {
      const sel = getSelection();
      sel.setBaseAndExtent(p.firstChild, 0, p.firstChild, 5);
    });
    await page.click('#saveSelection');
    assert.equal(await page.innerText('#savedList p'), 'Today');
    assert.deepEqual(sent, []);
    await page.click('#aslPlay');
    await page.getByText('Test unavailable').waitFor();
    assert.deepEqual(sent, [{text:'Today'}]);
    await page.reload();
    assert.equal(await page.inputValue('#notes'),'Private notes!');
    await page.click('#openSaved');
    await page.click('#savedList button');
    assert.equal(await page.innerText('#aslText'),'Today');
    await page.click('#closePanel');
    await page.click('#newBook');
    assert.equal(await page.locator('#savedList li').count(),0);
    assert.equal(await page.inputValue('#notes'),'');
    await choose('file');
    await page.setInputFiles('#file',{name:'lecture.vtt',mimeType:'text/vtt',buffer:Buffer.from(
      'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\n<v Teacher><b>2 < x and y > 5</b></v>\n\n00:00:01.000 --> 00:00:02.000\nFirst line.')});
    await page.click('#start');
    await page.getByText('First line.').waitFor();
    assert.equal(await page.locator('#transcript p').first().textContent(),'Teacher: 2 < x and y > 5');
    await choose('mic');
    await page.click('#start');
    await page.getByText('Microphone test.').waitFor();
    await page.click('#stop');
    await choose('stream');
    await page.fill('#feed','http://127.0.0.1:' + feed.address().port);
    await page.click('#start');
    await page.getByText('An interim').waitFor();
    await page.click('#catchUp');
    assert.equal(await page.innerText('#aslText'),'First line. Microphone test.');
    await page.fill('#notes', 'Writing now');
    stream.write('data: {"text":"Final text."}\n\n');
    await page.getByText('Final text.').waitFor();
    assert.equal(await page.innerText('#aslText'),'First line. Microphone test.');
    await page.selectOption('#aslLength','writing');
    assert.equal(await page.innerText('#aslText'),'Final text.');
    await page.selectOption('#aslLength','2');
    assert.equal(await page.innerText('#aslText'),'Microphone test. Final text.');
    await page.click('#closePanel');
    await page.click('#writingReplay');
    assert.equal(await page.innerText('#aslText'),'Final text.');
    stream.write('data: {"text":"Another point."}\n\n');
    await page.getByText('Another point.',{exact:false}).waitFor();
    assert.equal(await page.innerText('#aslText'),'Final text.');
    await page.click('#markCaughtUp');
    await page.click('#writingReplay');
    assert.equal(await page.innerText('#aslText'),'Another point.');
    await page.click('#markCaughtUp');
    assert.ok(!await page.isVisible('#writingBar'));
    stream.write('data: Room number\n\ndata: 101\n\ndata: false\n\ndata: null\n\ndata: "Done."\n\n');
    await page.getByText('Done.',{exact:true}).waitFor();
    assert.deepEqual((await page.locator('#transcript p').allTextContents()).slice(-5),
      ['Room number','101','false','null','Done.']);
    await page.click('#stop');
    await page.setViewportSize({width:375,height:740});
    await choose('paste');
    await page.fill('#pasteText','1\n00:00:01,000 --> 00:00:03,000\n<i>2 < x and y > 5</i>.\n\n2\n00:00:03,000 --> 00:00:04,000\nAdded text.');
    await page.click('#start');
    await page.getByText('Added text.').waitFor();
    await page.click('#catchUp');
    assert.equal(await page.innerText('#aslText'),'2 < x and y > 5. Added text.');
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.click('#closePanel');
    await choose('paste');
    const long = 'a'.repeat(496) + ' final phrase.';
    await page.fill('#pasteText', long);
    await page.click('#start');
    await page.click('#catchUp');
    await page.selectOption('#aslLength','1');
    assert.equal(await page.innerText('#partNumber'), 'Part 1 of 2');
    await page.click('#nextPart');
    await page.click('#aslPlay');
    await page.getByText('Test unavailable').waitFor();
    assert.deepEqual(sent.at(-1), {text:'final phrase.'});
    await page.click('#aslSave');
    assert.equal(await page.innerText('#savedList p'),long);
    assert.deepEqual(errors,[]);
    console.log('CaptionCue browser checks passed.');
  } finally {
    stream?.end();
    feed.close();
    await browser.close();
  }
})().catch(e => {console.error(e);process.exitCode=1;});
