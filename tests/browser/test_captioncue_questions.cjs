// Chromium's synthetic camera only. No external requests or audible speech.
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(6000);
    const errors = [], translations = [], speeches = [];
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>{
      window.spoken = [];
      window.speechSynthesis.speak = msg => window.spoken.push(msg.text);
      window.speechSynthesis.cancel = () => window.stopped = true;
      const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async options => {
        if (options.audio !== false) throw Error('Unexpected audio request');
        if (window.deny) throw new DOMException('Permission denied','NotAllowedError');
        window.cam = await get(options);
        return window.cam;
      };
    });
    await page.route('**/api/translate', route => {
      translations.push(route.request().postDataJSON());
      return route.fulfill({json:{text:'What will be on the quiz?'}});
    });
    await page.route('**/api/speech', route => {
      speeches.push(route.request().postDataJSON());
      return route.fulfill({status:503,json:{error:'Try device voice.'}});
    });
    await page.goto(process.env.CUE_URL || 'http://127.0.0.1:8770/');
    await page.click('#trySample');
    await page.fill('#notes','Private notes');
    await page.locator('#transcript p').first().evaluate(p=>getSelection().setBaseAndExtent(p.firstChild,0,p.firstChild,5));
    await page.click('#askSelection');
    assert.equal(await page.inputValue('#signContext'),'Today');
    await page.fill('#signContext','Biology');
    await page.click('#questionSettings');
    await page.fill('#signKey','tab-key');
    await page.click('#nextSign');
    const record = async () => {
      await page.click('#cameraAction');
      await page.getByRole('button',{name:'Start recording',exact:true}).click();
      await page.waitForSelector('#recordTime');
      await page.waitForTimeout(700);
    };
    await record();
    await page.click('#discardVideo');
    assert.equal(await page.evaluate(()=>cam.getTracks()[0].readyState),'ended');
    await record();
    await page.click('#cameraAction');
    await page.waitForSelector('#translateVideo');
    assert.equal(await page.evaluate(()=>cam.getTracks()[0].readyState),'ended');
    assert.equal(translations.length,0);
    await page.click('#translateVideo');
    await page.getByText('Translation ready.',{exact:false}).waitFor();
    const {video,...rest} = translations[0];
    assert.deepEqual(rest,{context:'Biology',mime:'video/webm',key:'tab-key'});
    assert.ok(Buffer.from(video,'base64').length>500);
    assert.deepEqual(await page.evaluate(()=>spoken),[]);
    await page.fill('#spokenText','Edited question?');
    await page.click('#speakQuestion');
    assert.deepEqual(await page.evaluate(()=>spoken),['Edited question?']);
    await page.click('#stopVoice');
    assert.ok(await page.evaluate(()=>stopped));
    await page.selectOption('#voiceChoice','default-male');
    await page.click('#speakQuestion');
    await page.getByText('Try device voice.').waitFor();
    assert.deepEqual(speeches,[{key:'tab-key',voice:'default-male',text:'Edited question?'}]);
    await page.selectOption('#voiceChoice','device');
    await page.check('#autoVoice');
    await page.click('#translateVideo');
    await page.waitForSelector('#stopVoice');
    assert.deepEqual(await page.evaluate(()=>spoken),['Edited question?','What will be on the quiz?']);
    await page.keyboard.press('Escape');
    await page.setViewportSize({width:375,height:740});
    await page.click('#askClass');
    assert.equal(await page.inputValue('#spokenText'),'');
    assert.equal(await page.inputValue('#signContext'),'');
    assert.ok(!await page.isChecked('#autoVoice'));
    await page.evaluate(()=>window.deny=true);
    await page.click('#cameraAction');
    await page.getByText('Camera blocked.',{exact:false}).waitFor();
    await page.evaluate(()=>window.deny=false);
    await record();
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>cam.getTracks()[0].readyState==='ended');
    assert.equal(translations.length,2);
    assert.ok(!await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]).includes('Edited question')));
    assert.deepEqual(errors,[]);
    console.log('IRIS 5 camera, context, privacy, opt-in speech and error recovery passed.');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
