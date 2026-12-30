// Run python tools/package_captioncue.py first. No app server or network needed.
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const assert = require('node:assert/strict');
const {pathToFileURL} = require('node:url');
const path = require('node:path');

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({offline:true,viewport:{width:390,height:760}});
    const errors = [], requests = [];
    page.setDefaultTimeout(6000);
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => { if (/^https?:/.test(r.url())) requests.push(r.url()); });
    const root = process.env.CUE_ROOT || 'output';
    await page.goto(pathToFileURL(path.resolve(root,'CaptionCue-demo.html')).href);
    assert.ok(!await page.isVisible('#begin'));
    await page.click('#trySample');
    await page.fill('#notes','Sunlight');
    await page.click('#writingReplay');
    const playback = () => page.locator('#playPause').filter({hasText:/Pause|Replay/}).waitFor();
    await playback();
    assert.equal(await page.innerText('#aslText'),'The quiz is on Friday.');
    await page.click('#aslSave');
    await page.reload();
    await page.click('#skipGuide');
    await page.click('#openSaved');
    await page.click('#savedList button');
    await page.click('#aslPlay');
    await playback();
    await page.click('#closePanel');
    await page.click('#askClass');
    assert.ok(!await page.isVisible('#cameraAction'));
    await page.click('#tryQuestion');
    assert.equal(await page.inputValue('#spokenText'),"What'll be on the quiz?");
    assert.equal(await page.locator('#voiceChoice option').count(),1);
    await page.waitForTimeout(600);
    assert.ok(await page.locator('#questionSample').evaluate(video=>video.currentTime>0));
    assert.deepEqual(errors,[]);
    assert.deepEqual(requests,[]);
    console.log('Offline demo, saved highlight and ASL playback passed.');
  } finally {
    await browser.close();
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
