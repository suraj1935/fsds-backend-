/*
  Genie profile flow tests. They start their own private copy of the site (memory store, no email, mock
  speech providers), so no lead is saved and nothing is sent. Fake data only. Run through run.js, or:
      node tests/genie-audio/profile.js
*/
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..', '..');
const openings = require(path.join(ROOT, 'server', 'openings'));
const { createApp } = require(path.join(ROOT, 'server', 'app'));
const { createMemoryStore } = require(path.join(ROOT, 'server', 'storage'));
const { createInterview } = require(path.join(ROOT, 'server', 'interview'));
const { silentWav } = require(path.join(ROOT, 'server', 'genie', 'voice'));
const { strongResume, weakResume } = require(path.join(ROOT, 'test', 'helpers', 'fakeResume'));
const config = require(path.join(ROOT, 'config'));

const ROLE = { id: 'r1', title: 'Data Scientist', experience: '2', skills: ['Python', 'SQL', 'Machine Learning'], status: 'open', locations: ['Bangalore'], summary: '', type: '', workMode: '', category: 'data-ai' };

/* Records every clip and any use of the browser's own voice. Shared with run.js. */
const INIT = `(() => {
  window.__log = []; window.__open = new Set(); window.__browserVoice = 0;
  if (window.speechSynthesis) { window.speechSynthesis.speak = () => { window.__browserVoice++; }; }
  const Orig = window.Audio;
  window.Audio = function (src) {
    const a = new Orig(src); const id = String(src || '').startsWith('blob:') ? 'LIVE' : String(src || '').split('/').pop().replace('.mp3','');
    const t = () => Math.round(performance.now());
    a.addEventListener('play', () => {
      const others = [...window.__open].filter(o => o !== a).map(o => ({ id: o.__id, at: +o.currentTime.toFixed(2), of: +(o.duration||0).toFixed(2) }));
      window.__log.push({ t: t(), id, ev: 'play', overlap: others });
      a.__id = id; window.__open.add(a);
    });
    a.addEventListener('ended', () => { window.__log.push({ t: t(), id, ev: 'ended' }); window.__open.delete(a); });
    a.addEventListener('error', () => { window.__log.push({ t: t(), id, ev: 'error' }); window.__open.delete(a); });
    a.addEventListener('emptied', () => { window.__open.delete(a); });   // silenced on purpose, e.g. before recording
    return a;
  };
  window.Audio.prototype = Orig.prototype;
})();`;

function mockProviders({ sttText = 'five and a half years', sttFails = false, ttsFails = false } = {}) {
  const calls = { stt: 0, tts: 0 };
  return {
    calls,
    sttConfigured: () => true, ttsConfigured: () => true, purgeCache: () => 0,
    stt: async () => { calls.stt++; if (sttFails) throw Object.assign(new Error('x'), { code: 'test' }); return sttText; },
    tts: async () => { calls.tts++; if (ttsFails) throw Object.assign(new Error('x'), { code: 'test' }); return silentWav(0.4); },
  };
}

async function startSite(env = {}, providers = mockProviders()) {
  const store = createMemoryStore();
  const leadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'genie-e2e-'));
  const built = createApp({
    config: { ...config, STORAGE: 'memory', GENIE_QUESTIONS_ENABLED: true, TRUST_PROXY: 'false', RATE_BURST_MAX: 1000, RATE_HOURLY_MAX: 1000, ALLOWED_ORIGINS: '*', ADMIN_KEY: '' },
    mailer: null, validateLead: async () => ({ valid: true }), store, leadsDir,
    interview: createInterview({ enabled: true }),
    genieEnv: { GENIE_FLOW: 'profile', ...env }, genieProviders: providers,
  });
  const server = await new Promise((resolve) => { const s = built.app.listen(0, '127.0.0.1', () => resolve(s)); });
  return { url: `http://127.0.0.1:${server.address().port}`, store, providers, close: () => new Promise((r) => { built.stop(); server.closeAllConnections(); server.close(r); }) };
}

const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();

async function openCard(browser, site, { viewport = { width: 1280, height: 850 }, denyMic = false, path: route = '/careers' } = {}) {
  const ctx = await browser.newContext({ viewport });
  await ctx.grantPermissions(['microphone'], { origin: site.url });
  const page = await ctx.newPage();
  await page.addInitScript(INIT);
  if (denyMic) await page.addInitScript(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('denied', 'NotAllowedError')); });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(site.url + route, { waitUntil: 'load' });
  if (route === '/careers') await page.evaluate(() => document.getElementById('gband').scrollIntoView());   // /careers/exp scrolls itself
  const h = {
    page, errors, ctx,
    async said(part) {
      await page.waitForFunction((p) => { const e = document.getElementById('gdText'); return e.textContent.includes(p) && !e.classList.contains('typing') && e.offsetParent !== null && window.__open.size === 0; }, part, { timeout: 30000 }).catch(async () => {
        const state = await page.evaluate(() => { const e = document.getElementById('gdText'); return { text: e.textContent.slice(0, 90), typing: e.classList.contains('typing'), shown: e.offsetParent !== null, playing: window.__open.size, step: document.getElementById('g-step').textContent, voice: document.getElementById('gn-btnVoice').textContent, box: document.getElementById('f-msgbox').textContent.slice(0, 60), hidden: document.visibilityState }; }).catch(() => null);
        throw new Error(`waiting for "${part}", card shows ${JSON.stringify(state)}`);
      });
      return norm(await page.innerText('#gdText'));
    },
    async click(sel) { await page.mouse.move(0, 0); await page.click(sel, { force: true }); },
    async send(v) { await page.fill('#g-text', v); await h.click('#g-next'); },
    async skip() { await h.click('#g-skip'); },
    async pickRole(value) { await h.said('Which role'); await h.click(`#g-roles button[data-r="${value}"]`); },
    buttons: () => page.$$eval('#g-roles button', (b) => b.map((x) => x.textContent)),
    async submit(resume) {
      if (!(await page.inputValue('#f-name'))) await page.fill('#f-name', 'Test Person');   // the form requires a name
      if (resume) await page.setInputFiles('#f-file', { name: 'resume.pdf', mimeType: 'application/pdf', buffer: resume });
      await page.fill('#f-email', 'test.person@example.com');
      await page.selectOption('#f-role', ROLE.title);
      await page.check('#f-ok');
      await h.click('#f-btn');
    },
    value: (sel) => page.inputValue(sel),
    plays: () => page.evaluate(() => window.__log.filter((l) => l.ev === 'play').map((l) => l.id)),
    browserVoice: () => page.evaluate(() => window.__browserVoice),
  };
  return h;
}

function expect(cond, what) { if (!cond) throw new Error(what); }
const only = async (store) => { const ids = await store.listLeadIds(); expect(ids.length === 1, 'expected one lead, found ' + ids.length); return store.getLead(ids[0]); };

async function chat(h) {
  await h.said('May I know your name'); await h.send('My name is Test Person');
  await h.said('call you'); await h.send('Tester');
  await h.pickRole(ROLE.title);
  await h.said('in total'); await h.send('saade paanch saal');
  await h.said('in the Data Scientist role'); await h.send('3');
  await h.said('current CTC'); await h.send('barah lakh');
  await h.said('expecting'); await h.send('15.5 LPA');
  await h.said('fill in this short form');
}

const TESTS = {
  async 'role step: confirm, change, none, dropdown stays in step'(browser) {
    const site = await startSite();
    try {
      const h = await openCard(browser, site);
      await h.said('May I know your name'); await h.send('Test Person');
      await h.said('call you');
      await h.page.selectOption('#f-role', ROLE.title);
      await h.send('Tester');
      await h.said('looking at the Data Scientist role');
      expect(JSON.stringify(await h.buttons()) === '["Yes","Change"]', 'no Yes / Change');
      await h.click('#g-roles button[data-act=change]');
      await h.said('Which role are you applying for');
      expect(JSON.stringify(await h.buttons()) === JSON.stringify([ROLE.title, 'None of these fit, keep my profile']), 'role buttons differ from the dropdown');
      await h.page.selectOption('#f-role', ROLE.title);
      await h.said('looking at the Data Scientist role');
      await h.click('#g-roles button[data-act=yes]');
      await h.said('in total');
      expect(!(await h.page.isVisible('#g-roles')), 'role buttons still on screen');
      await h.send('6');
      await h.said('in the Data Scientist role');
      await h.page.selectOption('#f-role', '');
      await h.said('kind of role you are looking for');
      await h.page.selectOption('#f-role', ROLE.title);
      await h.said('in the Data Scientist role');
      expect(h.errors.length === 0, h.errors.join(' | '));
      await h.ctx.close();
    } finally { await site.close(); }
  },

  async 'General profile: judged by the best open role'(browser) {
    const site = await startSite();
    try {
      const h = await openCard(browser, site);
      await h.said('May I know your name'); await h.skip();
      await h.said('call you'); await h.skip();
      await h.pickRole('');
      await h.said('in total');
      await h.page.fill('#f-name', 'Test Person');
      await h.page.setInputFiles('#f-file', { name: 'resume.pdf', mimeType: 'application/pdf', buffer: weakResume() });
      await h.page.fill('#f-email', 'test.person@example.com'); await h.page.check('#f-ok'); await h.click('#f-btn');
      const low = await h.said('our current openings');
      expect(!/General profile|Data Scientist/.test(low), 'a role is named in the General profile ending');
      expect(!(await h.page.isVisible('#f-score')), 'a match card was shown for General profile');
      expect((await only(site.store)).query === 'General profile', 'role not stored as General profile');
      await h.click('#g-redo'); await h.said('short form');
      await h.page.setInputFiles('#f-file', { name: 'resume.pdf', mimeType: 'application/pdf', buffer: strongResume() });
      await h.page.check('#f-ok'); await h.click('#f-btn');
      await h.page.waitForSelector('#g-redo', { state: 'visible' });
      await h.page.waitForFunction(() => /looks good|strong match/.test(document.getElementById('gdText').textContent));
      expect(!(await h.page.isVisible('#f-score')), 'a match card was shown for General profile');
      await h.ctx.close();
    } finally { await site.close(); }
  },

  async 'spoken role: suggested, never selected by itself'(browser) {
    const site = await startSite({}, mockProviders({ sttText: 'data scientist role' }));
    try {
      const h = await openCard(browser, site);
      await h.said('May I know your name'); await h.skip();
      await h.said('call you'); await h.skip();
      await h.said('Which role');
      await h.click('[data-mode=talk]'); await h.said('Which role');
      await h.click('.gp-micbtn'); await h.page.waitForTimeout(1200); await h.click('.gp-micbtn');
      await h.page.waitForSelector('#g-roles button.gp-match', { timeout: 15000 });
      await h.page.waitForTimeout(800);
      expect(await h.value('#f-role') === '', 'the role was selected without a tap');
      expect((await h.page.innerText('.gp-hint')).startsWith('Did you mean "Data Scientist"'), 'no suggestion text');
      await h.click('#g-roles button.gp-match');
      await h.said('in total');
      expect(await h.value('#f-role') === ROLE.title, 'tap did not set the dropdown');
      expect(await h.browserVoice() === 0, 'a browser voice was used');
      await h.ctx.close();
    } finally { await site.close(); }
  },

  async 'form prefill, apply again, one lead'(browser) {
    const site = await startSite();
    try {
      const h = await openCard(browser, site);
      await chat(h);
      expect(await h.value('#f-name') === 'Test Person', 'name not prefilled');
      expect(await h.value('#f-exp') === '5.5', 'experience not prefilled');
      expect(await h.value('#f-cctc') === '12' && await h.value('#f-ectc') === '15.5', 'CTC not prefilled');
      await h.submit(weakResume());
      expect((await h.said("doesn't look like a strong fit")).includes('the Data Scientist role'), 'low ending lacks the role');
      await h.page.waitForSelector('#g-redo', { state: 'visible' });
      expect(norm(await h.page.innerText('#g-redo')) === 'Apply again', 'no Apply again button');
      await h.click('#g-redo');
      await h.said('fill in this short form');
      for (const [sel, v] of [['#f-name', 'Test Person'], ['#f-exp', '5.5'], ['#f-cctc', '12'], ['#f-ectc', '15.5']]) expect(await h.value(sel) === v, sel + ' not kept');
      await h.submit(strongResume());
      await h.page.waitForSelector('#g-redo', { state: 'visible' });
      const end = await h.said('Tester');
      expect(/looks good|strong match/.test(end), 'no good or excellent ending after a better resume');
      const lead = await only(site.store);
      expect(lead.attempts === 2 && lead.currentCtc === '12' && lead.expectedCtc === '15.5' && lead.genie.roleExperience === '3', 'lead not updated as expected');
      expect(!lead.interview, 'chat answers must not reach the scorer');
      expect((await h.plays()).length === 0, 'audio played in type-only mode');
      expect(site.providers.calls.tts === 0, 'speech was requested in type-only mode');
      expect(h.errors.length === 0, h.errors.join(' | '));
      await h.ctx.close();
    } finally { await site.close(); }
  },

  async 'attempt limit'(browser) {
    const site = await startSite({ GENIE_MAX_APPLY_ATTEMPTS: '1' });
    try {
      const h = await openCard(browser, site);
      await h.said('May I know your name');
      await h.submit(strongResume()); await h.page.waitForSelector('#g-redo', { state: 'visible' });
      await h.click('#g-redo'); await h.said('short form');
      await h.submit(weakResume());
      await h.said('already has your resume');
      expect(!(await h.page.isVisible('#g-redo')), 'Apply again still offered after the limit');
      await only(site.store);
      await h.ctx.close();
    } finally { await site.close(); }
  },

  async 'name skipped: neutral wording'(browser) {
    const site = await startSite();
    try {
      const h = await openCard(browser, site);
      await h.said('May I know your name'); await h.skip();
      await h.said('call you'); await h.skip();
      const seen = [await h.said('Which role')]; await h.skip();
      expect(await h.value('#f-role') === '', 'a skipped role is not General profile');
      seen.push(await h.said('in total')); await h.skip();
      seen.push(await h.said('kind of role you are looking for')); await h.skip();
      seen.push(await h.said('current CTC')); await h.send('prefer not to say');
      seen.push(await h.said('expecting')); await h.skip();
      seen.push(await h.said('short form'));
      await h.submit(strongResume()); await h.page.waitForSelector('#g-redo', { state: 'visible' });
      seen.push(norm(await h.page.innerText('#gdText')));
      await h.page.waitForFunction(() => !document.getElementById('gdText').classList.contains('typing'));
      expect(seen[0].startsWith('Hey there'), 'greeting is not neutral');
      expect(seen.every((t) => !/\{|\}|\s,|Hey ,|Thanks, \.|, !|, \?/.test(t)), 'an empty name was printed');
      expect((await only(site.store)).currentCtc === 'Prefer not to say', 'declined CTC not stored');
      await h.ctx.close();
    } finally { await site.close(); }
  },

  async 'chat ignored: the form works on its own'(browser) {
    const site = await startSite();
    try {
      const h = await openCard(browser, site);
      await h.said('May I know your name');
      await h.page.fill('#f-name', 'Test Person');
      await h.submit(null);
      await h.page.waitForSelector('#f-msgbox.ok', { state: 'visible' });
      await h.page.waitForFunction(() => /We have your details/.test(document.getElementById('f-msgbox').textContent));
      await h.said('Our team has your details');
      expect(await h.value('#f-name') === '', 'form not reset after sending, as it is today');
      await only(site.store);
      await h.ctx.close();
    } finally { await site.close(); }
  },

  async 'voice mode: type and the genie speaks'(browser) {
    const site = await startSite();
    try {
      const h = await openCard(browser, site);
      await h.said('May I know your name');
      expect((await h.plays()).length === 0, 'audio before a mode was picked');
      await h.click('[data-mode=speak]');
      expect(await h.page.getAttribute('#gn-btnVoice', 'aria-pressed') === 'true', 'Voice on control not in step');
      await h.page.waitForFunction(() => window.__log.some((l) => l.id === 'G-1' && l.ev === 'ended'), null, { timeout: 30000 });
      await h.send('Test Person');
      await h.page.waitForFunction(() => window.__log.some((l) => l.id === 'G-2' && l.ev === 'ended'), null, { timeout: 30000 });
      await h.said('call you'); await h.send('Tester');
      await h.page.waitForFunction(() => window.__log.some((l) => l.id === 'LIVE' && l.ev === 'ended'), null, { timeout: 30000 });
      await h.said('Which role'); await h.skip();
      await h.said('in total');
      const plays = await h.plays();
      expect(!plays.includes('G16'), 'the old "Voice is on" line was spoken in the new flow');
      expect(await h.browserVoice() === 0, 'a browser voice was used');
      expect(!(await h.page.isVisible('.gp-micbtn')), 'mic shown in type-and-hear mode');
      await h.ctx.close();
    } finally { await site.close(); }
  },

  async 'voice mode: voice to voice, confirm before sending'(browser) {
    const site = await startSite({}, mockProviders({ sttText: 'My name is Test Person' }));
    try {
      const h = await openCard(browser, site);
      await h.said('May I know your name');
      await h.click('[data-mode=talk]');
      await h.page.waitForSelector('.gp-micbtn', { state: 'visible' });
      expect((await h.page.innerText('.gp-micnote')).includes('only to turn speech into text'), 'mic note missing');
      await h.click('.gp-micbtn');
      await h.page.waitForFunction(() => /Listening 0:0\d/.test(document.querySelector('.gp-miclabel').textContent));
      await h.page.waitForTimeout(1200);
      await h.click('.gp-micbtn');
      await h.page.waitForSelector('.gp-hint', { state: 'visible', timeout: 15000 });
      expect((await h.page.innerText('.gp-hint')).startsWith('Did I get that right?'), 'no name confirmation');
      expect(await h.value('#g-text') === 'My name is Test Person', 'transcript not shown for editing');
      await h.page.waitForTimeout(1000);
      expect(await h.page.innerText('#g-step') && /step 1/i.test(await h.page.innerText('#g-step')), 'the answer was sent by itself');
      await h.click('#g-next');
      await h.said('call you');
      expect(await h.value('#f-name') === 'Test Person', 'spoken name not prefilled');
      expect(site.providers.calls.stt === 1, 'speech to text not called once');
      expect(await h.browserVoice() === 0, 'a browser voice was used');
      await h.ctx.close();
    } finally { await site.close(); }
  },

  async 'mic denied: falls back to typing'(browser) {
    const site = await startSite();
    try {
      const h = await openCard(browser, site, { denyMic: true });
      await h.said('May I know your name');
      await h.click('[data-mode=talk]'); await h.click('.gp-micbtn');
      await h.page.waitForSelector('.gp-mic', { state: 'hidden' });
      expect(await h.page.getAttribute('[data-mode=type]', 'aria-pressed') === 'true', 'not back to type only');
      await h.send('Test Person'); await h.said('call you');
      await h.ctx.close();
    } finally { await site.close(); }
  },

  async 'speech to text fails: falls back to typing'(browser) {
    const site = await startSite({}, mockProviders({ sttFails: true }));
    try {
      const h = await openCard(browser, site);
      await h.said('May I know your name');
      await h.click('[data-mode=talk]'); await h.click('.gp-micbtn');
      await h.page.waitForTimeout(1500); await h.click('.gp-micbtn');
      await h.page.waitForSelector('.gp-mic', { state: 'hidden', timeout: 15000 });
      await h.send('Test Person'); await h.said('call you');
      await h.ctx.close();
    } finally { await site.close(); }
  },

  async 'text to speech fails: text only, never another voice'(browser) {
    const site = await startSite({}, mockProviders({ ttsFails: true }));
    try {
      const h = await openCard(browser, site);
      await h.said('May I know your name'); await h.click('[data-mode=speak]');
      await h.said('May I know your name'); await h.send('Test Person');
      await h.said('call you'); await h.send('Tester');
      expect((await h.said('Which role')).includes('Tester'), 'live line not shown as text');
      expect(!(await h.plays()).includes('LIVE'), 'live audio played although speech failed');
      expect(await h.browserVoice() === 0, 'a browser voice was used');
      await h.ctx.close();
    } finally { await site.close(); }
  },
};

/* ---------- the /careers/exp experiment ---------- */
const EXP = { path: '/careers/exp' };
const ended = (h, id) => h.page.waitForFunction((x) => window.__log.some((l) => l.id === x && l.ev === 'ended'), id, { timeout: 30000 })
  .catch(async () => { throw new Error(id + ' did not finish; audio events: ' + await h.page.evaluate(() => window.__log.map((l) => l.id + ':' + l.ev).join(' ') + ' | voice ' + document.getElementById('gn-btnVoice').textContent + ' | card: ' + document.getElementById('gdText').textContent.slice(0, 60))); });
const pressed = (h) => h.page.$$eval('.gp-modes button[aria-pressed=true]', (b) => b.map((x) => x.getAttribute('data-mode')).join());
const voiceIs = (h, on) => h.page.waitForFunction((v) => document.getElementById('gn-btnVoice').getAttribute('aria-pressed') === v, String(on), { timeout: 20000 });

/* One choice: the right line is spoken, the mode is set, the flow goes on with the name and no second greeting. */
async function expPath(browser, { button, line, mode, voiceAfter, denyMic }) {
  const site = await startSite();
  try {
    const h = await openCard(browser, site, { ...EXP, denyMic });
    await h.said('Would you like to continue with voice chatting?');
    await h.click(`#g-roles button[data-exp=${button}]`);
    await ended(h, line);
    await voiceIs(h, voiceAfter);
    expect(await pressed(h) === mode, 'mode is ' + await pressed(h) + ', not ' + mode);
    expect(!(await h.page.isVisible('.gp-tap')) && !(await h.page.isVisible('#g-roles')), 'opening controls still shown');
    expect((await h.page.isVisible('.gp-micbtn')) === (mode === 'talk'), 'mic button wrong for this mode');
    await h.send('Test Person');
    await h.said('call you');
    if (voiceAfter) await ended(h, 'G-2'); else await h.page.waitForTimeout(800);
    const plays = await h.plays();
    expect(!plays.includes('G-1') && !plays.includes('EXP-1') && !plays.includes('G16'), 'unexpected greeting: ' + plays);
    expect(voiceAfter || plays.join() === line, 'audio after the chosen line in a silent mode: ' + plays);
    expect(await h.browserVoice() === 0, 'a browser voice was used');
    expect(h.errors.length === 0, h.errors.join(' | '));
    await h.ctx.close();
  } finally { await site.close(); }
}

Object.assign(TESTS, {
  async 'exp: address, noindex, /careers unchanged'(browser) {
    const site = await startSite();
    try {
      const exp = await fetch(site.url + '/careers/exp'), expHtml = await exp.text();
      expect(exp.status === 200, '/careers/exp answered ' + exp.status);
      expect(exp.headers.get('x-robots-tag') === 'noindex, nofollow', 'no X-Robots-Tag');
      expect(expHtml.includes('<meta name="robots" content="noindex, nofollow">') && expHtml.includes('/genie-exp.js'), 'meta tag or script missing');
      const main = await fetch(site.url + '/careers');
      expect(await main.text() === fs.readFileSync(path.join(ROOT, 'site', 'careers.html'), 'utf8'), '/careers differs from careers.html');
      expect(!main.headers.get('x-robots-tag'), '/careers is marked noindex');
      const h = await openCard(browser, site);
      await h.said('May I know your name');
      expect(await h.page.$$eval('.gp-modes button', (b) => b.length) === 3, '/careers does not have three modes');
      expect(!(await h.page.$('.gp-tap')) && !(await h.page.$('[data-exp]')), 'experiment controls on /careers');
      await h.ctx.close();
    } finally { await site.close(); }
    const off = await startSite({ GENIE_FLOW: 'legacy' });
    try { expect((await fetch(off.url + '/careers/exp')).status === 404, 'served with the old flow'); } finally { await off.close(); }
  },

  async 'exp: opening is silent until the first tap or key'(browser) {
    const site = await startSite();
    try {
      for (const gesture of ['click', 'key']) {
        const h = await openCard(browser, site, EXP);
        await h.said('Would you like to continue with voice chatting?');
        expect(JSON.stringify(await h.buttons()) === JSON.stringify(["Yes, let's talk", "No, I'll type"]), 'buttons differ');
        expect(await h.page.isVisible('.gp-tap'), 'no tap prompt');
        expect(await h.page.$$eval('.gp-modes button', (b) => b.length) === 4, 'not four modes');
        await h.page.waitForTimeout(2500);
        expect((await h.plays()).length === 0, 'sound before any gesture');
        if (gesture === 'click') await h.click('#gdText'); else await h.page.keyboard.press('a');
        await ended(h, 'EXP-1');
        expect(!(await h.page.isVisible('.gp-tap')), 'prompt still shown');
        expect((await h.plays()).join() === 'EXP-1', 'other audio: ' + await h.plays());
        await h.ctx.close();
      }
    } finally { await site.close(); }
  },

  'exp: yes with the mic allowed': (b) => expPath(b, { button: 'yes', line: 'EXP-2', mode: 'talk', voiceAfter: true }),
  'exp: yes with the mic denied': (b) => expPath(b, { button: 'yes', line: 'EXP-4', mode: 'type', voiceAfter: false, denyMic: true }),
  'exp: no, type instead': (b) => expPath(b, { button: 'no', line: 'EXP-3', mode: 'type', voiceAfter: false }),
});

async function runProfileTests({ headed = false, log = console.log } = {}) {
  const realLoad = openings.load;
  openings.load = () => ({ careersUrl: '', openings: [ROLE] });
  const browser = await chromium.launch({
    headless: !headed, executablePath: process.env.CHROME_PATH || undefined,
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  });
  const results = [];
  try {
    for (const [name, fn] of Object.entries(TESTS).filter(([n]) => !process.env.ONLY || n.includes(process.env.ONLY))) {
      try { await fn(browser); results.push({ name, ok: true }); log('PASS ' + name); }
      catch (e) { results.push({ name, ok: false, error: String(e.message).split('\n')[0] }); log('FAIL ' + name + ': ' + String(e.message).split('\n')[0]); }
    }
  } finally { await browser.close(); openings.load = realLoad; }
  return results;
}

module.exports = { runProfileTests, INIT };

if (require.main === module) runProfileTests({ headed: process.argv.includes('--headed') }).then((r) => process.exit(r.every((x) => x.ok) ? 0 : 1));
