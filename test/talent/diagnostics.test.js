"use strict";

// Tests for admin sign-in / email failure diagnostics:
// Leads messages, Talent status cases, start-up summary, email_failed log line.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const request = require("supertest");

const { createApp } = require("../../server/app");
const { createMemoryStore } = require("../../server/storage/memoryStore");
const { buildStartupSummary, smtpErrorInfo } = require("../../server/diagnostics");

const ROOT = path.resolve(__dirname, "../..");
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

// ---------- tiny fake DOM ----------
function makeNode(registry) {
  const listeners = {};
  const node = {
    style: {}, children: [], textContent: "", value: "", hidden: false, disabled: false, id: "", className: "",
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    appendChild(c) { this.children.push(c); return c; },
    removeChild(c) { this.children.splice(this.children.indexOf(c), 1); return c; },
    get firstChild() { return this.children[0]; },
    addEventListener(t, fn) { (listeners[t] = listeners[t] || []).push(fn); },
    fire(t, ev) { (listeners[t] || []).forEach((fn) => fn(ev || { preventDefault() {} })); },
    setAttribute() {}, getAttribute(n) { return this._attrs && this._attrs[n]; }, focus() {}, remove() {}, click() {},
    querySelector: () => null, querySelectorAll: () => [],
  };
  registry.push(node);
  return node;
}

function makeDocument(extra = {}) {
  const registry = [];
  const byId = Object.assign({}, extra);
  return {
    createElement: () => makeNode(registry),
    createTextNode: (t) => ({ textContent: t }),
    getElementById(id) {
      if (byId[id]) return byId[id];
      return registry.find((n) => n.id === id) || (byId[id] = makeNode(registry));
    },
    querySelectorAll: (sel) => (extra.__all && extra.__all[sel]) || [],
    addEventListener() {},
    body: makeNode(registry),
  };
}

function fakeStorage(init) {
  const m = new Map(Object.entries(init || {}));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

// ---------- Leads view ----------
async function runLeads(leadsResponder) {
  const html = fs.readFileSync(path.join(ROOT, "site", "leads.html"), "utf8");
  const script = html.split("<script>")[1].split("</script>")[0];
  const doc = makeDocument();
  const sessionStorage = fakeStorage({ fsds_admin_key: "x".repeat(30) });
  const fetchStub = (url) => {
    if (String(url).includes("/api/admin/leads")) return leadsResponder();
    return Promise.reject(new Error("unused"));
  };
  const sandbox = {
    document: doc, sessionStorage, fetch: fetchStub, window: {}, setTimeout, clearTimeout, console,
    URL: { createObjectURL() {}, revokeObjectURL() {} }, Blob: class {}, alert() {},
  };
  vm.runInNewContext(script, sandbox);
  await tick();
  return { doc, sessionStorage };
}

const resp = (status) => () => Promise.resolve({ status, ok: status >= 200 && status < 300, json: async () => ({ ok: true, leads: [] }) });

test("Leads view - 401 shows the key-rejected message and clears the stored key", async () => {
  const { doc, sessionStorage } = await runLeads(resp(401));
  assert.equal(doc.getElementById("gerr").textContent, "Key rejected. Sign in again.");
  assert.equal(sessionStorage.getItem("fsds_admin_key"), null);
  assert.equal(doc.getElementById("gate").style.display, "grid");
});

test("Leads view - 404 says the admin panel is switched off", async () => {
  const { doc } = await runLeads(resp(404));
  assert.equal(doc.getElementById("gerr").textContent, "The admin panel is switched off on this server (ADMIN_KEY is not set).");
});

test("Leads view - 429 says to wait a few minutes", async () => {
  const { doc, sessionStorage } = await runLeads(resp(429));
  assert.equal(doc.getElementById("loaderr").textContent, "Too many attempts. Wait a few minutes.");
  assert.notEqual(sessionStorage.getItem("fsds_admin_key"), null);
});

test("Leads view - network failure says the server cannot be reached", async () => {
  const { doc } = await runLeads(() => Promise.reject(new TypeError("Failed to fetch")));
  assert.equal(doc.getElementById("loaderr").textContent, "Cannot reach the server.");
});

test("Leads view - messages are rendered with textContent, not HTML", () => {
  const html = fs.readFileSync(path.join(ROOT, "site", "leads.html"), "utf8");
  const start = html.indexOf("function loadLeads()");
  const fn = html.slice(start, html.indexOf("}\n", html.indexOf("Could not display the leads.", start)));
  assert.equal(/innerHTML/.test(fn), false);
  assert.ok(fn.includes("textContent"));
});

// ---------- Talent view ----------
async function runTalent(statusResponder, { storage = { fsds_admin_key: "leads-key-value-for-test-1234" }, settingsStatus = 200 } = {}) {
  const src = fs.readFileSync(path.join(ROOT, "public", "talent-ui.js"), "utf8");
  const btn = makeNode([]);
  btn._attrs = { "data-view": "talent" };
  const container = makeNode([]);
  const doc = makeDocument({ viewTalent: container, __all: { ".vw": [btn] } });
  const sessionStorage = fakeStorage(storage);
  const calls = [];
  const fetchStub = (url, opt) => {
    const auth = opt && opt.headers && opt.headers.Authorization;
    calls.push({ url: String(url), auth });
    if (String(url).endsWith("/api/admin/talent/status")) return statusResponder(auth);
    if (String(url).endsWith("/api/admin/talent/settings")) {
      return Promise.resolve({ status: settingsStatus, ok: settingsStatus === 200, json: async () => ({ settings: {} }) });
    }
    return Promise.resolve({ status: 200, ok: true, json: async () => ({ openings: [], candidates: [], entries: [] }) });
  };
  vm.runInNewContext(src, { document: doc, window: {}, sessionStorage, fetch: fetchStub, console, setTimeout, Promise });
  btn.fire("click");
  await tick(60);
  return {
    gateErr: doc.getElementById("t-gate-err").textContent,
    calls,
    sessionStorage,
    promptShown: doc.getElementById("t-gate-form").style.display === "flex",
    bodyShown: doc.getElementById("t-body").style.display === "block",
  };
}

const statusJson = (payload, status = 200) => () => Promise.resolve({ status, ok: status === 200, json: async () => payload });
const base = { ok: true, ready: false, talentAdminEnabled: false, authMode: "none", leadsKeyAccepted: false, message: "" };

test("Talent status - switched off: plain message, no key prompt", async () => {
  const r = await runTalent(statusJson(base));
  assert.match(r.gateErr, /switched off/);
  assert.equal(r.promptShown, false);
  assert.equal(r.bodyShown, false);
});

test("Talent status - on, no talent key and leads-key flag off: tells the owner what to set", async () => {
  const r = await runTalent(statusJson({ ...base, talentAdminEnabled: true }));
  assert.match(r.gateErr, /Set TALENT_ADMIN_KEY, or set TALENT_ADMIN_USE_LEADS_KEY=true for local testing only/);
  assert.equal(r.promptShown, false);
});

test("Talent status - leads key accepted: opens with no second prompt and uses the leads key", async () => {
  const r = await runTalent(statusJson({ ...base, ready: true, talentAdminEnabled: true, authMode: "leads_key", leadsKeyAccepted: true }));
  assert.equal(r.promptShown, false);
  assert.equal(r.bodyShown, true);
  const settings = r.calls.find((c) => c.url.endsWith("/settings"));
  assert.equal(settings.auth, "Bearer leads-key-value-for-test-1234");
});

test("Talent status - leads key accepted even when a stale talent key is stored", async () => {
  const r = await runTalent(
    statusJson({ ...base, ready: true, talentAdminEnabled: true, authMode: "leads_key", leadsKeyAccepted: true }),
    { storage: { fsds_admin_key: "leads-key-value-for-test-1234", fsds_talent_admin_key: "stale-talent-key" } }
  );
  assert.equal(r.promptShown, false);
  assert.equal(r.bodyShown, true);
  assert.equal(r.calls.find((c) => c.url.endsWith("/settings")).auth, "Bearer leads-key-value-for-test-1234");
});

test("Talent status - separate talent key needed and none stored: shows the talent key prompt", async () => {
  const r = await runTalent(statusJson({ ...base, ready: true, talentAdminEnabled: true, authMode: "separate" }));
  assert.equal(r.promptShown, true);
  assert.equal(r.bodyShown, false);
  assert.match(r.gateErr, /separate talent key/);
  assert.equal(r.calls.some((c) => c.url.endsWith("/settings")), false);
});

test("Talent status - separate talent key stored: opens using the talent key", async () => {
  const r = await runTalent(
    statusJson({ ...base, ready: true, talentAdminEnabled: true, authMode: "separate" }),
    { storage: { fsds_admin_key: "leads-key-value-for-test-1234", fsds_talent_admin_key: "talent-key-value" } }
  );
  assert.equal(r.promptShown, false);
  assert.equal(r.bodyShown, true);
  assert.equal(r.calls.find((c) => c.url.endsWith("/settings")).auth, "Bearer talent-key-value");
});

test("Talent status route - reports auth mode (labels and booleans only) for each server setup", async () => {
  const LEADS = "L".repeat(30);
  const TALENT = "T".repeat(30);
  const mk = (cfg) => createApp({
    config: { NODE_ENV: "test", ALLOWED_ORIGINS: "*", ADMIN_KEY: LEADS, ...cfg },
    mailer: null, validateLead: async () => ({ valid: true }), store: createMemoryStore(),
    talentAdmin: { repo: {} },
  }).app;
  const get = (app) => request(app).get("/api/admin/talent/status").set("Authorization", "Bearer " + LEADS);

  let r = await get(mk({ TALENT_ADMIN_ENABLED: false }));
  assert.equal(r.body.talentAdminEnabled, false);

  r = await get(mk({ TALENT_ADMIN_ENABLED: true }));
  assert.equal(r.body.authMode, "none");
  assert.equal(r.body.leadsKeyAccepted, false);

  r = await get(mk({ TALENT_ADMIN_ENABLED: true, TALENT_ADMIN_USE_LEADS_KEY: true }));
  assert.equal(r.body.authMode, "leads_key");
  assert.equal(r.body.leadsKeyAccepted, true);

  r = await get(mk({ TALENT_ADMIN_ENABLED: true, TALENT_ADMIN_KEY: TALENT }));
  assert.equal(r.body.authMode, "separate");
  assert.equal(r.body.leadsKeyAccepted, false);
  assert.equal(JSON.stringify(r.body).includes(LEADS), false);
  assert.equal(JSON.stringify(r.body).includes(TALENT), false);
});

// ---------- Start-up summary ----------
test("Start-up summary - booleans and numbers only, never a key value", () => {
  const SECRET_A = "super-secret-admin-key-AAAAAAAAAAAA";
  const SECRET_T = "super-secret-talent-key-TTTTTTTTTTT";
  const cfg = { ADMIN_KEY: SECRET_A, TALENT_ADMIN_ENABLED: true, TALENT_ADMIN_KEY: SECRET_T, TALENT_DB_PATH: "/data/talent/talent.sqlite", SMTP_PASS: "smtp-password-123", LLM_API_KEY: "llm-key-xyz" };
  const line = buildStartupSummary(cfg, { envFileFound: true, mailOn: true });
  for (const secret of [SECRET_A, SECRET_T, "smtp-password-123", "llm-key-xyz"]) assert.equal(line.includes(secret), false);
  assert.match(line, /env file found: true/);
  assert.match(line, /admin: on/);
  assert.match(line, /admin key length >= 24: true/);
  assert.match(line, /talent admin: on/);
  assert.match(line, /talent key mode: separate/);
  assert.match(line, /talent db: \/data\/talent\/talent\.sqlite/);
  assert.match(line, /mail: on/);

  const off = buildStartupSummary({ ADMIN_KEY: "", TALENT_ADMIN_ENABLED: false, TALENT_DB_PATH: "p" }, {});
  assert.match(off, /env file found: false/);
  assert.match(off, /admin: off/);
  assert.match(off, /admin key length >= 24: false/);
  assert.match(off, /talent admin: off/);
  assert.match(off, /mail: off/);

  const leadsMode = buildStartupSummary({ ADMIN_KEY: "k", TALENT_ADMIN_ENABLED: true, TALENT_ADMIN_USE_LEADS_KEY: true, NODE_ENV: "development" }, {});
  assert.match(leadsMode, /talent key mode: leads key/);
});

// ---------- email_failed ----------
test("smtpErrorInfo - maps codes to categories and ignores the message text", () => {
  assert.deepEqual(smtpErrorInfo({ code: "EAUTH", message: "Invalid login: user@example.com pass" }), { code: "EAUTH", category: "auth" });
  assert.equal(smtpErrorInfo({ code: "ECONNECTION" }).category, "connection");
  assert.equal(smtpErrorInfo({ code: "ETIMEDOUT" }).category, "timeout");
  assert.equal(smtpErrorInfo({ code: "ESOCKET" }).category, "connection");
  assert.deepEqual(smtpErrorInfo({ responseCode: 550, message: "mailbox x@y.com" }), { code: "550", category: "smtp_permanent" });
  assert.deepEqual(smtpErrorInfo(new Error("boom")), { code: "UNKNOWN", category: "unknown" });
  assert.deepEqual(smtpErrorInfo({ code: "has spaces and a@b.com" }), { code: "UNKNOWN", category: "unknown" });
});

test("email_failed log line has a code and category, never the password or an address; lead is still saved", async () => {
  const PASS = "smtp-password-Zq9Xv";
  const ADDR = "private.person@example.com";
  const store = createMemoryStore();
  const err = Object.assign(new Error(`535 Invalid login for ${ADDR} using ${PASS}`), { code: "EAUTH", responseCode: 535 });
  let sends = 0;
  const mailer = { send: async () => { sends += 1; throw err; } };
  const logged = [];
  const origErr = console.error;
  console.error = (...a) => logged.push(a.map(String).join(" "));
  let id;
  try {
    const { app, stop } = createApp({
      config: { NODE_ENV: "test", ALLOWED_ORIGINS: "*", ADMIN_KEY: "", SMTP_USER: "sender@example.com", SMTP_PASS: PASS, LEAD_TO: "owner@example.com", RATE_BURST_MAX: 1000, RATE_HOURLY_MAX: 1000 },
      mailer, validateLead: async () => ({ valid: true }), store, retryDelaysMs: [5, 5, 5],
    });
    const res = await request(app).post("/api/apply")
      .field("name", "Arun Kumar").field("email", ADDR).field("phone", "9876543210").field("role", "Developer").field("experience", "5 years");
    assert.equal(res.status, 200);
    await tick(200);
    id = (await store.listLeadIds())[0];
    stop();
  } finally {
    console.error = origErr;
  }
  assert.equal(sends, 3, "retry behaviour unchanged: 3 attempts");
  const rec = await store.getLead(id);
  assert.ok(rec, "lead must still be saved");
  assert.equal(rec.emailStatus, "failed");
  const line = logged.find((l) => l.includes("email_failed"));
  assert.ok(line, "email_failed must be logged");
  const parsed = JSON.parse(line);
  assert.equal(parsed.code, "EAUTH");
  assert.equal(parsed.category, "auth");
  assert.equal(parsed.attempts, 3);
  for (const l of logged) {
    assert.equal(l.includes(PASS), false);
    assert.equal(l.includes(ADDR), false);
    assert.equal(l.includes("Arun Kumar"), false);
  }
});
