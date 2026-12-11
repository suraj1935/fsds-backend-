#!/usr/bin/env node
/*
  A private page for hearing the genie's lines. It listens on this computer only and is not part of the website.
      node tools/genie_voice_test.js          then open http://127.0.0.1:8766
  G-1 and G-2 are the recorded clips. Every other line goes through the same provider and cache as the website
  (server/genie/voice.js), so what you hear here is what a candidate would hear. Use made-up names.
*/
const fs = require("fs");
const http = require("http");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
require(path.join(ROOT, "config.js")); // loads .env
const { genieSettings } = require(path.join(ROOT, "server", "genie", "settings"));
const { createGenieVoiceProviders } = require(path.join(ROOT, "server", "genie", "voice"));
const { createLineGuard } = require(path.join(ROOT, "server", "genie", "lines"));
const openings = require(path.join(ROOT, "server", "openings"));

const PORT = Number(process.env.GENIE_VOICE_TEST_PORT) || 8766;
const settings = genieSettings(process.env);
const voice = createGenieVoiceProviders({ ...settings, production: false });
const roles = () => openings.load().openings.filter((o) => o.status !== "closed").map((o) => o.title);
const guard = createLineGuard({ roleTitles: () => roles().concat("selected") });

const ORDER = ["G-1", "G-2", "G-3", "G-3R", "G-3R-confirm", "G-4", "G-5", "G-6", "G-7", "G-8", "G-9", "END-LOW", "END-GOOD", "END-EXCELLENT"];

// The lines for one sample name and role, chosen the way the page chooses them.
function linesFor(name, role) {
  return ORDER.map((base) => {
    let id = base;
    if (!role && (base === "G-5" || base === "END-LOW")) id += "-G";
    if (!role && base === "G-3R-confirm") return null;
    if (!name && guard.lines[id + "-N"]) id += "-N";
    return { id, recorded: base === "G-1" || base === "G-2", text: guard.lines[id].replace(/\{name\}/g, name).replace(/\{role\}/g, role || "selected") };
  }).filter(Boolean);
}

const PAGE = `<!doctype html><meta charset="utf-8"><title>Genie voice test (private)</title>
<style>body{font:15px system-ui,sans-serif;max-width:860px;margin:24px auto;padding:0 16px}input,select,button{font:inherit;padding:6px 10px}
table{border-collapse:collapse;width:100%;margin-top:16px}td{border-top:1px solid #ddd;padding:8px;vertical-align:top}tr.now{background:#efeaff}small{color:#666}</style>
<h1>Genie voice test</h1><p>Only on this computer. Not part of the website. Use a made-up name.</p>
<p id="info"></p>
<label>Name <input id="name" maxlength="30" value="Asha"></label> <label>Role <select id="role"></select></label>
<button id="all">Play all, one by one</button> <button id="stop">Stop</button>
<table id="t"></table>
<script>
const $ = (i) => document.getElementById(i); let audio = null, run = 0, rows = [];
async function load() {
  const j = await (await fetch('/lines?' + new URLSearchParams({ name: $('name').value.trim(), role: $('role').value }))).json();
  if (!$('role').options.length) { for (const r of j.roles.concat('')) $('role').add(new Option(r || 'General profile', r)); $('info').textContent = j.info; if (j.roles.length) { $('role').value = j.roles[0]; return load(); } }
  $('t').textContent = ''; rows = j.lines.map((l) => {
    const tr = $('t').insertRow(); const b = document.createElement('button'); b.textContent = 'Play';
    tr.insertCell().textContent = l.id; tr.insertCell().textContent = l.text;
    const state = tr.insertCell(); state.innerHTML = '<small>' + (l.recorded ? 'recorded clip' : 'live') + '</small>'; tr.insertCell().append(b);
    const row = { l, tr, state }; b.onclick = () => { run++; play(row); }; return row;
  });
}
function stop() { if (audio) { audio.pause(); audio = null; } rows.forEach((r) => r.tr.className = ''); }
async function play(row) {
  const mine = run; stop(); row.tr.className = 'now';
  let url, note;
  if (row.l.recorded) { url = '/clip/' + row.l.id; note = 'recorded clip, nothing generated'; }
  else {
    row.state.innerHTML = '<small>generating…</small>';
    const t0 = performance.now();
    const res = await fetch('/speak', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: row.l.id, name: $('name').value.trim(), role: $('role').value }) });
    if (!res.ok) { row.state.innerHTML = '<small>failed: ' + (await res.text()) + '</small>'; return; }
    url = URL.createObjectURL(await res.blob());
    note = (res.headers.get('x-cache') === 'hit' ? 'live, from cache: ' : 'live, generated in ') + ((performance.now() - t0) / 1000).toFixed(1) + ' s';
  }
  if (mine !== run) return;
  row.state.innerHTML = '<small></small>'; row.state.firstChild.textContent = note;
  audio = new Audio(url);
  await new Promise((done) => { audio.onended = audio.onerror = audio.onpause = done; audio.play().catch(done); });
}
$('all').onclick = async () => { const mine = ++run; for (const r of rows) { if (mine !== run) break; await play(r); } };
$('stop').onclick = () => { run++; stop(); };
$('name').onchange = $('role').onchange = () => { run++; stop(); load(); };
load();
</script>`;

const server = http.createServer(async (req, res) => {
  const send = (status, type, body, headers = {}) => { res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", ...headers }); res.end(body); };
  // this computer only, and only this page: no other site can ask it to speak
  const host = String(req.headers.host || "");
  const own = [`127.0.0.1:${PORT}`, `localhost:${PORT}`];
  if (!own.includes(host) || (req.headers.origin && req.headers.origin !== "http://" + host)) return send(403, "text/plain", "local only");
  const url = new URL(req.url, "http://" + host);
  try {
    if (req.method === "GET" && url.pathname === "/") return send(200, "text/html; charset=utf-8", PAGE);
    if (req.method === "GET" && url.pathname === "/lines") {
      const info = `Provider: ${settings.ttsProvider}. Reference voice: ${path.relative(ROOT, settings.ttsVoiceRef)}. Cache: ${path.relative(ROOT, settings.ttsCacheDir)} (kept ${settings.ttsCacheDays} days).`;
      return send(200, "application/json", JSON.stringify({ roles: roles(), info, lines: linesFor(url.searchParams.get("name") || "", url.searchParams.get("role") || "") }));
    }
    const clip = /^\/clip\/(G-1|G-2)$/.exec(url.pathname);
    if (req.method === "GET" && clip) return send(200, "audio/mpeg", fs.readFileSync(path.join(ROOT, "site", "genie-audio", clip[1] + ".mp3")));
    if (req.method === "POST" && url.pathname === "/speak" && /^application\/json/.test(req.headers["content-type"] || "")) {
      let raw = "";
      for await (const chunk of req) { raw += chunk; if (raw.length > 2000) return send(413, "text/plain", "too long"); }
      const b = JSON.parse(raw);
      const line = linesFor(String(b.name || "").slice(0, 30), String(b.role || "")).find((l) => l.id === b.id && !l.recorded);
      if (!line || !guard.allowed(line.text)) return send(400, "text/plain", "not a genie line (check the name)");
      const cached = fs.existsSync(voice.cacheFile(line.text));
      const started = Date.now();
      const audio = await voice.tts(line.text);
      return send(200, "audio/wav", audio, { "X-Cache": cached ? "hit" : "miss", "X-Ms": String(Date.now() - started) });
    }
    return send(404, "text/plain", "not found");
  } catch (e) {
    return send(502, "text/plain", e && e.code === "unreachable" ? "voice service not running" : "could not make this line");
  }
});
server.listen(PORT, "127.0.0.1", () => console.log(`Genie voice test: http://127.0.0.1:${PORT}`));
