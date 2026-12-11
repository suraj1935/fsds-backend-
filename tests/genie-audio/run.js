#!/usr/bin/env node
/*
  Genie audio test suite.
  Run from the project folder, with the server already running (npm start):
      node tests/genie-audio/run.js            full matrix (all roles, desktop + phone)
      node tests/genie-audio/run.js --quick    one role, desktop + phone
      node tests/genie-audio/run.js --headed   watch the browser
  Writes test-results/genie-audio/<time>/ : report.md, results.json, tickets.csv, tickets/*.md
  The server's GENIE_FLOW decides what is tested. legacy: the interview matrix below. profile: the new chat
  (never submitted, so no lead or email), then tests/genie-audio/profile.js on a private copy of the site.
  Env: BASE (default http://localhost:3070), CHROME_PATH (use an installed Chrome instead of Playwright's).
*/
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..', '..');
const BASE = (process.env.BASE || 'http://localhost:3070').replace(/\/$/, '');
const argv = process.argv.slice(2);
const QUICK = argv.includes('--quick');
const HEADED = argv.includes('--headed');
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const OUT = path.join(ROOT, 'test-results', 'genie-audio', stamp);
const AUDIO_DIR = path.join(ROOT, 'site', 'genie-audio');
fs.mkdirSync(path.join(OUT, 'tickets'), { recursive: true });

const lines = JSON.parse(fs.readFileSync(path.join(AUDIO_DIR, 'lines.json'), 'utf8'));
const norm = s => String(s || '').replace(/\s+/g, ' ').trim();
const textToId = {};
Object.keys(lines).forEach(id => { textToId[norm(lines[id])] = id; });

const findings = [];
function add(code, severity, id, scenario, detail, evidence) {
  findings.push({ code, severity, id, scenario, detail, evidence: evidence || null });
}

/* ---------- 1. Static audit: files and line ids ---------- */
function staticAudit() {
  for (const id of Object.keys(lines)) {
    const f = path.join(AUDIO_DIR, id + '.mp3');
    if (!fs.existsSync(f)) add('MISSING_FILE', 'high', id, 'static', `site/genie-audio/${id}.mp3 does not exist`);
    else {
      const n = fs.statSync(f).size;
      if (n < 8000) add('TINY_FILE', 'high', id, 'static', `${id}.mp3 is only ${n} bytes, probably empty or broken`);
    }
  }
  // Check every text the server can send, as the server builds it: configFor() per opening (read only), plus General
  // and the engine's generic project follow-up. Each missing text is reported once, with the openings that use it.
  const { ROLES, GENERAL, configFor, coreSteps } = require(path.join(ROOT, 'server', 'interview', 'jobConfigs.js'));
  const seen = new Map();   // text -> [who]
  const check = (who, q) => { if (q) seen.set(q, (seen.get(q) || []).concat(who)); };
  let openings = [];
  try { const o = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'openings.json'), 'utf8')); openings = Array.isArray(o) ? o : (o.openings || []); } catch (e) {}
  const cfgs = openings.map(o => configFor(o.title, o)).concat([configFor(''), ...ROLES.map(r => configFor(r.title)), GENERAL]);
  for (const cfg of cfgs) {
    (coreSteps(cfg) || []).forEach(s => check(`${cfg.key}:${s.id}`, s.text));
    (cfg.probes || []).forEach((p, i) => check(`${cfg.key}:probe${i + 1}`, p));
  }
  const engineSrc = fs.readFileSync(path.join(ROOT, 'server', 'interview', 'engine.js'), 'utf8');
  const generic = (engineSrc.match(/GENERIC_PROJECT_PROBE\s*=\s*"([^"]+)"/) || [])[1];
  check('all:project-followup', generic);
  for (const [q, who] of seen) {
    const users = [...new Set(who)];
    if (!textToId[norm(q)]) add('QUESTION_HAS_NO_AUDIO', 'medium', users[0], 'static',
      `Question is not in lines.json, so it is shown as text only: "${q.slice(0, 90)}..." (used by ${users.join(', ')})`);
  }
  console.log(`Static audit: ${Object.keys(lines).length} line ids, ${seen.size} distinct question texts from ${openings.length} openings + presets + General`);
}

/* ---------- 2. Browser scenarios ---------- */
const VIEWPORTS = {
  desktop: { width: 1280, height: 800 },
  phone: { width: 390, height: 852 }
};
const FULL = 'I have four years of relevant experience. I personally designed and built the integration, handled the data migration, and I can join within a month, hybrid.';
const VAGUE = 'yes';

const INIT = `(() => {
  window.__log = []; window.__open = new Set(); window.__browserVoice = 0;
  if (window.speechSynthesis) window.speechSynthesis.speak = () => { window.__browserVoice++; };
  const Orig = window.Audio;
  window.Audio = function (src) {
    const a = new Orig(src); const id = String(src || '').split('/').pop().replace('.mp3','');
    const t = () => Math.round(performance.now());
    a.addEventListener('play', () => {
      const others = [...window.__open].filter(o => o !== a).map(o => ({ id: o.__id, at: +o.currentTime.toFixed(2), of: +(o.duration||0).toFixed(2) }));
      window.__log.push({ t: t(), id, ev: 'play', overlap: others });
      a.__id = id; window.__open.add(a);
    });
    a.addEventListener('ended', () => { window.__log.push({ t: t(), id, ev: 'ended' }); window.__open.delete(a); });
    a.addEventListener('error', () => { window.__log.push({ t: t(), id, ev: 'error' }); window.__open.delete(a); });
    return a;
  };
  window.Audio.prototype = Orig.prototype;
})();`;

async function runScenario(browser, sc) {
  const name = `${sc.role} / ${sc.viewport}${sc.scrollAway ? ' / scroll-away' : ''} / ${sc.vague ? 'vague' : 'full'} answers / voice ${sc.voice ? 'on' : 'off'}`;
  const ctx = await browser.newContext({ viewport: VIEWPORTS[sc.viewport] });
  const page = await ctx.newPage();
  await page.addInitScript(INIT);
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  const shown = [];            // {text, t}
  const res = { name, sc, shown, log: [], status: 'PASS' };
  try {
    await page.goto(BASE + '/careers', { waitUntil: 'load' });
    await page.evaluate(() => document.getElementById('apply').scrollIntoView());
    await page.waitForTimeout(2500);
    if (sc.voice) await page.click('#gn-btnVoice');
    await page.waitForSelector('#g-text', { state: 'visible', timeout: 15000 });
    await page.fill('#g-text', 'Test Candidate');
    await page.mouse.move(0, 0);   // a mouse left on a button edge makes its hover lift jitter, so Playwright never sees it stable
    await page.click('#g-next');
    await page.waitForTimeout(400);
    await page.click('#g-skip');
    await page.waitForSelector('#g-roles button', { timeout: 15000 });
    const btns = await page.$$('#g-roles button');
    let picked = null;
    for (const b of btns) { if ((await b.innerText()).trim() === sc.role) { picked = b; break; } }
    if (!picked) throw new Error(`Role "${sc.role}" not offered by the genie`);
    if (sc.scrollAway) await page.evaluate(() => window.scrollBy(0, 900));
    await picked.click();

    let lastText = '', lastChange = Date.now(), questions = 0;
    const started = Date.now();
    while (Date.now() - started < 240000 && questions < sc.answers) {
      const text = norm(await page.innerText('#gdText').catch(() => ''));
      if (text !== lastText) { lastText = text; lastChange = Date.now(); }
      const idle = await page.evaluate(() => window.__open.size === 0);
      const ready = await page.isVisible('#g-ans') && await page.isVisible('#g-text');
      const settled = Date.now() - lastChange > 2500;
      if (ready && settled && idle) {
        shown.push({ text, t: Math.round(Date.now() - started) });
        if (sc.scrollAway) await page.evaluate(() => document.getElementById('apply').scrollIntoView());
        await page.fill('#g-text', sc.vague ? VAGUE : FULL);
        await page.mouse.move(0, 0);
        await page.click('#g-next');
        questions++;
        lastChange = Date.now();
        if (sc.scrollAway) await page.evaluate(() => window.scrollBy(0, 900));
      } else if (await page.isVisible('#g-done')) break;
      await page.waitForTimeout(300);
    }
    // let the last line finish, then read the log
    await page.waitForTimeout(6000);
  } catch (e) {
    res.status = 'ERROR'; res.error = String(e.message || e);
    add('SCENARIO_ERROR', 'medium', sc.role, name, res.error);
  }
  // read the log even after an error, so a crashed scenario does not look like silence
  res.log = await page.evaluate(() => window.__log).catch(() => []);
  if (await page.evaluate(() => window.__browserVoice).catch(() => 0)) add('BROWSER_VOICE_USED', 'high', sc.role, name, 'speechSynthesis.speak was called');
  res.openAtEnd = await page.evaluate(() => [...window.__open].map(a => ({ id: a.__id, paused: a.paused, src: a.currentSrc, at: +a.currentTime.toFixed(2), of: +(a.duration || 0).toFixed(2) }))).catch(() => []);
  if (errors.length) add('PAGE_ERROR', 'high', sc.role, name, errors.join(' | '));
  analyse(res);
  await ctx.close();
  return res;
}

function analyse(res) {
  const { name, sc, shown, log } = res;
  const plays = log.filter(l => l.ev === 'play');
  // voice off: nothing should play
  if (!sc.voice && plays.length) add('AUDIO_PLAYED_WHILE_VOICE_OFF', 'medium', plays[0].id, name, `${plays.length} clip(s) played with voice off`, log);
  if (sc.voice) {
    // errors and overlaps
    log.filter(l => l.ev === 'error').forEach(l => add('AUDIO_LOAD_ERROR', 'high', l.id, name, `${l.id}.mp3 failed to load`, log));
    plays.filter(l => l.overlap && l.overlap.length).forEach(l => add('CUT_OFF', 'high', l.overlap[0].id, name,
      `${l.id} started while ${l.overlap.map(o => `${o.id} (at ${o.at}s of ${o.of}s)`).join(', ')} was still playing, so the earlier clip was cut off`, log));
    (res.openAtEnd || []).filter(o => o.paused || !o.src).forEach(o => add('CUT_OFF', 'high', o.id, name,
      `${o.id} stopped at ${o.at}s of ${o.of}s and never finished`, log));
    // every shown question must have been spoken
    shown.forEach((s, i) => {
      const ids = Object.keys(lines).filter(id => norm(lines[id]) && s.text.includes(norm(lines[id])));
      let rest = s.text; ids.forEach(id => { rest = rest.split(norm(lines[id])).join(' '); });
      const leftover = rest.replace(/[^A-Za-z]/g, '').length;
      if (!ids.length || leftover > 12) {
        add('TEXT_ONLY', 'medium', `${sc.role}#${i + 1}`, name, `On-screen text has no matching audio line: "${s.text.slice(0, 120)}"`, null);
      } else ids.forEach(id => {
        const played = plays.some(p => p.id === id);
        const ended = log.some(l => l.ev === 'ended' && l.id === id);
        if (res.status === 'ERROR') return;   // the scenario did not finish: a missing play here is not evidence
        if (!played) add('NO_AUDIO', 'high', id, name, `${id} was shown on screen but never played`, log);
        else if (!ended) add('NOT_FINISHED', 'high', id, name, `${id} started but never reached its end`, log);
      });
    });
  }
  res.status = findings.some(f => f.scenario === name) ? 'FAIL' : (res.status === 'ERROR' ? 'ERROR' : 'PASS');
}

/* ---------- 2b. Profile flow: the chat on the running server ---------- */
const PROFILE_LINES = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'site', 'genie-profile-lines.json'), 'utf8'));
const liveOnly = [];
function profileAudit() {
  const all = PROFILE_LINES();
  for (const [id, text] of Object.entries(all)) {
    if (id === 'G-1' || id === 'G-2') {
      if (norm(lines[id]) !== norm(text)) add('QUESTION_HAS_NO_AUDIO', 'high', id, 'static', `${id} is a recorded line but lines.json does not hold its exact text`);
    } else liveOnly.push(id);
  }
  for (const id of ['G-1', 'G-2']) if (!fs.existsSync(path.join(AUDIO_DIR, id + '.mp3'))) add('MISSING_FILE', 'high', id, 'static', `${id}.mp3 does not exist`);
  console.log(`Static audit (profile): G-1 and G-2 recorded, ${liveOnly.length} live-only lines (text only unless the voice service answers)`);
}

async function chatScenario(browser, sc) {
  const name = `profile chat / ${sc.viewport} / ${sc.vague ? 'vague' : 'full'} answers / voice ${sc.voice ? 'on' : 'off'}`;
  const ctx = await browser.newContext({ viewport: VIEWPORTS[sc.viewport] });
  const page = await ctx.newPage();
  await page.addInitScript(INIT);
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  const res = { name, sc, shown: [], log: [], status: 'PASS' };
  const card = () => page.evaluate(() => document.getElementById('gband').scrollIntoView({ block: 'center' }));
  const said = async (part) => {
    await page.waitForFunction(p => { const e = document.getElementById('gdText'); return e.textContent.includes(p) && !e.classList.contains('typing') && ![...window.__open].some(a => !a.paused); }, part, { timeout: 60000 });
    res.shown.push({ text: norm(await page.innerText('#gdText')) });
  };
  const click = async sel => { await page.mouse.move(0, 0); await page.click(sel, { force: true }); };
  const send = async v => { await card(); await page.fill('#g-text', v); await click('#g-next'); };
  const number = async (good) => { if (sc.vague) { await send('not sure'); await said("didn't catch"); } await send(good); };
  try {
    await page.goto(BASE + '/careers', { waitUntil: 'load' });
    await card();
    await said('May I know your name');
    if (sc.voice) { await click('[data-mode=speak]'); await page.waitForFunction(() => window.__log.some(l => l.id === 'G-1' && l.ev === 'ended'), null, { timeout: 30000 }); }
    await send('Test Candidate'); await said('call you');
    await send('Tester'); await said('Which role');
    await click('#g-roles button[data-r]'); await said('in total');
    await number('6'); await said('how many of those years');
    await send('3'); await said('current CTC');
    await number('12 LPA'); await said('expecting');
    await send('prefer not to say'); await said('fill in this short form');
  } catch (e) {
    res.status = 'ERROR'; res.error = String(e.message || e).split('\n')[0];
    add('SCENARIO_ERROR', 'medium', 'profile', name, res.error);
  }
  res.log = await page.evaluate(() => window.__log).catch(() => []);
  const plays = res.log.filter(l => l.ev === 'play');
  if (errors.length) add('PAGE_ERROR', 'high', 'profile', name, errors.join(' | '));
  if (await page.evaluate(() => window.__browserVoice).catch(() => 0)) add('BROWSER_VOICE_USED', 'high', 'profile', name, 'speechSynthesis.speak was called');
  if (!sc.voice && plays.length) add('AUDIO_PLAYED_WHILE_VOICE_OFF', 'medium', plays[0].id, name, `${plays.length} clip(s) played with voice off`, res.log);
  if (sc.voice && res.status !== 'ERROR') {
    for (const id of ['G-1', 'G-2']) if (!res.log.some(l => l.ev === 'ended' && l.id === id)) add('NO_AUDIO', 'high', id, name, `${id} did not play to the end`, res.log);
    plays.filter(l => l.overlap && l.overlap.some(o => o.at > 0 && o.at < o.of - 0.2)).forEach(l => add('CUT_OFF', 'high', l.overlap[0].id, name, `${l.id} started while an earlier clip was still playing`, res.log));
  }
  res.status = findings.some(f => f.scenario === name) ? 'FAIL' : res.status;
  await ctx.close();
  return res;
}

async function runProfileFlow(config) {
  profileAudit();
  const browser = await chromium.launch({ headless: !HEADED, executablePath: process.env.CHROME_PATH || undefined, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
  const list = [{ viewport: 'desktop', voice: true }, { viewport: 'phone', voice: true }];
  if (!QUICK) list.push({ viewport: 'desktop', voice: true, vague: true }, { viewport: 'desktop', voice: false });
  const results = [];
  for (const sc of list) { console.log('Running: profile chat', sc.viewport, sc.voice ? 'voice on' : 'voice off', sc.vague ? '(vague answers)' : ''); results.push(await chatScenario(browser, sc)); }
  await browser.close();
  for (const t of await require('./profile').runProfileTests({ headed: HEADED })) {
    const name = 'private site / ' + t.name;
    if (!t.ok) add('PROFILE_TEST_FAILED', 'high', t.name, name, t.error);
    results.push({ name, shown: [], log: [], status: t.ok ? 'PASS' : 'FAIL' });
  }
  console.log(`Live voice on this server: ${config.tts ? 'configured' : 'not configured'}. Live-only lines (${liveOnly.length}) are expected as text when it does not answer.`);
  writeReports(results);
  process.exit(findings.length ? 1 : 0);
}

/* ---------- 3. Reports and tickets ---------- */
function writeReports(results) {
  // group findings into tickets by code + id (one ticket per distinct problem)
  const groups = new Map();
  for (const f of findings) {
    const key = f.code + '|' + f.id;
    if (!groups.has(key)) groups.set(key, { code: f.code, severity: f.severity, id: f.id, scenarios: [], details: new Set(), evidence: f.evidence });
    const g = groups.get(key); g.scenarios.push(f.scenario); g.details.add(f.detail); if (!g.evidence && f.evidence) g.evidence = f.evidence;
  }
  const FIX = {
    MISSING_FILE: 'Add the recording as site/genie-audio/<ID>.mp3 (file name is case sensitive).',
    TINY_FILE: 'Re-generate the clip; the file is empty or truncated.',
    QUESTION_HAS_NO_AUDIO: 'Add the question text and an id to site/genie-audio/lines.json and record <ID>.mp3, or accept text-only for this role.',
    CUT_OFF: 'Check the line queue in site/careers.html (say(), startLine(), stopAudio()). A line must wait for the current clip.',
    NO_AUDIO: 'Check FSDSGenie.idByText() matching and that the file name equals the line id.',
    NOT_FINISHED: 'Clip started but did not end: check the file for corruption and the stall handling in playPart().',
    TEXT_ONLY: 'The line text on screen differs from lines.json. Update lines.json to the exact on-screen wording, or fix the wording on screen.',
    AUDIO_LOAD_ERROR: 'The server did not serve this file. Check site/genie-audio and the static route.',
    AUDIO_PLAYED_WHILE_VOICE_OFF: 'Voice toggle is not respected. Check voiceOn in the genie script.',
    BROWSER_VOICE_USED: 'The genie must only use its recorded or generated voice. Remove the speechSynthesis call.',
    PROFILE_TEST_FAILED: 'See the error text; run `node tests/genie-audio/profile.js` to repeat it.',
    PAGE_ERROR: 'JavaScript error on the page. Open DevTools console and fix the first error.',
    SCENARIO_ERROR: 'The test could not finish. Read the error; it may be a selector change or the server being down.'
  };
  const tickets = [...groups.values()].sort((a, b) => ({ high: 0, medium: 1, low: 2 }[a.severity] - { high: 0, medium: 1, low: 2 }[b.severity]));
  const csv = ['Summary,Priority,Labels,Description'];
  tickets.forEach((t, i) => {
    const n = String(i + 1).padStart(3, '0');
    const scen = [...new Set(t.scenarios)];
    const title = `[Genie audio] ${t.code.replace(/_/g, ' ').toLowerCase()}: ${t.id}`;
    const md = `# TICKET-${n}: ${title}

- **Severity:** ${t.severity}
- **Type:** ${t.code}
- **Affected line / item:** ${t.id}
- **Found in:** ${scen.length} scenario(s)
- **Found by:** tests/genie-audio/run.js, ${stamp}

## What happens
${[...t.details].map(d => '- ' + d).join('\n')}

## Steps to reproduce
${scen[0] === 'static' ? '1. Run `node tests/genie-audio/run.js` (static audit runs first).' : scen.map(s => `1. Run the scenario: ${s}`).join('\n')}

## Expected
Every line shown by the genie is spoken in full, one clip at a time, and the voice toggle is respected.

## Suggested fix
${FIX[t.code] || 'Investigate.'}

## Evidence (audio event timeline, ms)
\`\`\`json
${JSON.stringify(t.evidence ? t.evidence.slice(0, 30) : 'none', null, 1)}
\`\`\`
`;
    fs.writeFileSync(path.join(OUT, 'tickets', `TICKET-${n}.md`), md);
    csv.push([title, t.severity, 'genie-audio,careers', [...t.details].join(' / ')].map(v => '"' + String(v).replace(/"/g, '""') + '"').join(','));
  });
  fs.writeFileSync(path.join(OUT, 'tickets.csv'), csv.join('\n'));
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ stamp, base: BASE, results, findings }, null, 1));

  const pass = results.filter(r => r.status === 'PASS').length;
  const rows = results.map(r => {
    const f = findings.filter(x => x.scenario === r.name);
    const plays = r.log.filter(l => l.ev === 'play').length, ended = r.log.filter(l => l.ev === 'ended').length;
    return `| ${r.status} | ${r.name} | ${r.shown.length} | ${plays} played, ${ended} finished | ${f.length ? [...new Set(f.map(x => x.code))].join(', ') : 'none'} |`;
  });
  const report = `# Genie audio test report

- Run: ${stamp}
- Site: ${BASE}
- Scenarios: ${results.length} (${pass} passed, ${results.length - pass} failed)
- Static audit: ${findings.filter(f => f.scenario === 'static').length} problem(s)
- Tickets raised: ${tickets.length} (see \`tickets/\` and \`tickets.csv\`)

## In which cases audio plays and in which it does not

| Result | Scenario | Questions shown | Audio | Problems |
|---|---|---|---|---|
${rows.join('\n')}

## Tickets
${tickets.length ? tickets.map((t, i) => `- TICKET-${String(i + 1).padStart(3, '0')} (${t.severity}) ${t.code}: ${t.id}, seen in ${new Set(t.scenarios).size} scenario(s)`).join('\n') : 'None. Every scenario passed.'}
`;
  fs.writeFileSync(path.join(OUT, 'report.md'), report);
  console.log('\n' + report + '\nSaved to ' + path.relative(ROOT, OUT));
}

/* ---------- main ---------- */
(async () => {
  const genie = await fetch(BASE + '/api/genie/config').then(r => r.ok ? r.json() : null).catch(() => null);
  const isProfile = !!genie && genie.flow === 'profile';
  if (!isProfile) staticAudit();
  const opening = await fetch(BASE + '/api/openings').then(r => r.json()).catch(() => null);
  if (!opening) { console.error('Server is not reachable at ' + BASE + '. Run npm start first.'); process.exit(2); }
  if (isProfile) return runProfileFlow(genie);
  const probe = await fetch(BASE + '/api/careers/interview/next', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: opening.openings[0].title, history: [] }) }).then(r => r.json()).catch(() => ({}));
  if (!probe.enabled || !probe.question) { console.error('The genie interview is switched off on this server (GENIE_QUESTIONS_ENABLED must be true in .env). Nothing to test.'); process.exit(2); }
  let roles = [...new Set(opening.openings.map(o => o.title))];
  if (QUICK) roles = roles.slice(0, 1);
  const browser = await chromium.launch({
    headless: !HEADED,
    executablePath: process.env.CHROME_PATH || undefined,
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required']
  });
  const scenarios = [];
  for (const role of roles) {
    scenarios.push({ role, viewport: 'desktop', scrollAway: false, answers: 6, voice: true });
    scenarios.push({ role, viewport: 'phone', scrollAway: true, answers: 6, voice: true });
  }
  scenarios.push({ role: roles[0], viewport: 'desktop', scrollAway: false, answers: 6, vague: true, voice: true });
  scenarios.push({ role: roles[0], viewport: 'desktop', scrollAway: false, answers: 3, voice: false });
  const results = [];
  for (const sc of scenarios) {
    console.log('Running:', sc.role, sc.viewport, sc.voice ? 'voice on' : 'voice off', sc.vague ? '(vague answers)' : '');
    results.push(await runScenario(browser, sc));
  }
  await browser.close();
  writeReports(results);
  process.exit(findings.length ? 1 : 0);
})();
