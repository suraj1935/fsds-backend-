// Run from the project folder:  node genie-audio-test.js
// First time only:  npm i -D playwright   then   npx playwright install chromium
// The server must already be running (npm start) on port 3070.
const { chromium } = require('playwright');

const URL = process.env.URL || 'http://localhost:3070/careers';
const ANSWERS = 4; // how many interview answers to send

(async () => {
  const browser = await chromium.launch({
    headless: false,
    args: ['--autoplay-policy=no-user-gesture-required']
  });
  const page = await browser.newPage({ viewport: { width: 390, height: 852 } }); // phone size

  // Record every audio event the genie fires
  await page.addInitScript(() => {
    window.__log = [];
    const Orig = window.Audio;
    window.Audio = function (src) {
      const a = new Orig(src);
      const id = (src || '').split('/').pop();
      const t0 = () => Math.round(performance.now());
      a.addEventListener('play', () => window.__log.push({ t: t0(), id, ev: 'play' }));
      a.addEventListener('ended', () => window.__log.push({ t: t0(), id, ev: 'ended' }));
      a.addEventListener('pause', () => {
        if (!a.ended) window.__log.push({ t: t0(), id, ev: 'pause', at: +a.currentTime.toFixed(2), of: +a.duration.toFixed(2) });
      });
      a.addEventListener('error', () => window.__log.push({ t: t0(), id, ev: 'error' }));
      return a;
    };
    window.Audio.prototype = Orig.prototype;
  });

  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));

  await page.goto(URL);
  await page.evaluate(() => document.getElementById('apply').scrollIntoView());
  await page.waitForTimeout(3000);

  await page.click('#gn-btnVoice');               // voice on
  await page.fill('#g-text', 'Suraj');
  await page.click('#g-next');
  await page.waitForTimeout(500);
  await page.click('#g-skip');                    // skip the resume step
  await page.waitForTimeout(500);
  await page.evaluate(() => window.scrollBy(0, 700)); // scroll away while it talks
  await (await page.waitForSelector('#g-roles button')).click(); // pick first role

  for (let i = 0; i < ANSWERS; i++) {
    await page.waitForTimeout(20000);             // let the question audio finish
    await page.evaluate(() => document.getElementById('apply').scrollIntoView());
    await page.fill('#g-text', 'I have three years of relevant experience and I am available in one month.');
    await page.click('#g-next');
  }
  await page.waitForTimeout(20000);

  const log = await page.evaluate(() => window.__log);
  console.log('\nTimeline (ms):');
  log.forEach(l => console.log(l));

  // A clip is "cut" if it paused early, or another clip played before it ended
  const open = new Set();
  const problems = [];
  for (const l of log) {
    if (l.ev === 'play') {
      if (open.size) problems.push(`${l.id} started while ${[...open].join(', ')} was still playing`);
      open.add(l.id);
    }
    if (l.ev === 'ended') open.delete(l.id);
    if (l.ev === 'pause') problems.push(`${l.id} stopped at ${l.at}s of ${l.of}s`);
    if (l.ev === 'error') problems.push(`${l.id} failed to load`);
  }
  console.log('\nPage errors:', errors.length ? errors : 'none');
  console.log(problems.length ? 'PROBLEMS:\n- ' + problems.join('\n- ') : 'PASS: every clip played to the end, none overlapped.');
  await browser.close();
})();
