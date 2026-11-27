"use strict";

// Phase 2.5: the admin match route and the CLI give the same score; scanned PDFs are accepted and flagged;
// the AI settings messages clear on the next action. Made-up data only; temp databases only.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const vm = require("node:vm");
const { DatabaseSync } = require("node:sqlite");
const request = require("supertest");

const { createApp } = require("../../server/app");
const { runMigrations } = require("../../server/talent/db/migrator");
const { SqliteTalentRepository } = require("../../server/talent/repository/sqliteTalentRepository");
const { runMatchCli } = require("../../scripts/talent-match");

const ROOT = path.resolve(__dirname, "../..");
const KEY = "test-talent-admin-key-24plus-chars";

function build(extractorQueue) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "phase2-match-"));
  const dbPath = path.join(tmp, "talent.db");
  const db = new DatabaseSync(dbPath);
  runMigrations(db);
  const repo = new SqliteTalentRepository(db);
  const { app } = createApp({
    config: { NODE_ENV: "test", ALLOWED_ORIGINS: "*", ADMIN_KEY: "", TALENT_ADMIN_ENABLED: true, TALENT_ADMIN_KEY: KEY, TALENT_SETTINGS_MASTER_KEY: "0123456789abcdef0123456789abcdef" },
    mailer: null, validateLead: async () => ({ valid: true }), leadsDir: path.join(tmp, "leads"),
    talentAdmin: { repo, managedDir: path.join(tmp, "managed"), extractorQueue },
  });
  return { app, repo, db, dbPath, tmp, cleanup: () => { try { repo.close(); } catch { /* ignore */ } fs.rmSync(tmp, { recursive: true, force: true }); } };
}

const quiet = { log() {}, error() {}, warn() {}, table() {} };

test("the admin match route and the CLI give the same score for the same resume and job", async () => {
  const texts = [
    "Skills\nSQL, Python, Automation Studio\nExperience\nBuilt Automation Studio journeys and SQL reports for 6 years of experience.",
    "Skills\nJava, Spring Boot, Docker\nExperience\nBuilt microservices with Spring Boot and Docker. 4 years of experience.",
    "Skills\nSQL, Tableau, Power BI\nExperience\nDashboards on Tableau and Power BI with SQL. 3 years of experience.",
    "Skills\nPython, SQL, AWS\nExperience\nData pipelines with Python and SQL on AWS. 8 years of experience.",
  ];
  const queue = { runTask: async (t) => ({ text: texts[queue.i++ % texts.length], status: "Extracted" }) };
  queue.i = 0;
  const ctx = build(queue);
  try {
    ctx.repo.createJob({ id: "job-1", title: "SQL Developer", mandatorySkills: ["SQL"], preferredSkills: ["Automation Studio", "Python"], minimumExperience: 3, confirmed: true, status: "open" });
    const ids = [];
    for (let i = 0; i < texts.length; i++) {
      const pdf = Buffer.from(`%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF ${i}`);
      const r = await request(ctx.app).post("/api/admin/talent/upload").set("Authorization", `Bearer ${KEY}`).attach("resume", pdf, "resume.pdf");
      assert.equal(r.status, 201);
      ids.push(r.body.candidateId);
    }
    // CLI scores (same database, read-only)
    const cli = await runMatchCli({ dbPath: ctx.dbPath, jobId: "job-1", logger: quiet });
    assert.ok(cli.ok !== false);
    const ranked = cli.rankings;
    assert.ok(Array.isArray(ranked) && ranked.length === texts.length, "CLI returns the ranked list");
    for (const id of ids) {
      const viaRoute = await request(ctx.app).post(`/api/admin/talent/candidate/${id}/match?job=job-1`).set("Authorization", `Bearer ${KEY}`);
      assert.equal(viaRoute.status, 200);
      const viaCli = ranked.find((r) => r.candidateId === id);
      assert.equal(viaRoute.body.match.overallScore, viaCli.overallScore, "same score in admin and CLI");
    }
  } finally { ctx.cleanup(); }
});

test("a scanned PDF with no text is accepted and flagged for manual review, not refused", async () => {
  const ctx = build({ runTask: async () => ({ status: "Review Required", reason: "needs OCR", text: "   " }) });
  try {
    const r = await request(ctx.app).post("/api/admin/talent/upload").set("Authorization", `Bearer ${KEY}`)
      .attach("resume", Buffer.from("%PDF-1.4\n%%EOF"), "scanned.pdf");
    assert.equal(r.status, 201);
    assert.equal(r.body.resumeStatus, "Review Required");
    assert.equal(r.body.flag, "Needs manual review (no text found)");
    const list = await request(ctx.app).get("/api/admin/talent/candidates").set("Authorization", `Bearer ${KEY}`);
    assert.equal(list.body.candidates.length, 1);
    assert.equal(list.body.candidates[0].flag, "Needs manual review (no text found)");
    const detail = await request(ctx.app).get(`/api/admin/talent/candidate/${r.body.candidateId}`).set("Authorization", `Bearer ${KEY}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.candidate.flag, "Needs manual review (no text found)");
    // Nothing is rejected automatically: no stage or review was written.
    assert.equal(ctx.repo.listAuditLogs({ limit: 50 }).filter((a) => a.action === "upload_rejected").length, 0);
  } finally { ctx.cleanup(); }
});

test("a password protected file is still refused", async () => {
  const ctx = build({ runTask: async () => ({ status: "Review Required", reason: "password protected", text: "" }) });
  try {
    const r = await request(ctx.app).post("/api/admin/talent/upload").set("Authorization", `Bearer ${KEY}`).attach("resume", Buffer.from("%PDF-1.4\n%%EOF"), "p.pdf");
    assert.equal(r.status, 422);
    assert.equal(r.body.reasonCode, "unreadable_or_protected");
  } finally { ctx.cleanup(); }
});

// ---- settings messages clear after the next action (same fake DOM approach as the other UI tests) ----
function makeNode() {
  const listeners = {};
  return {
    style: {}, children: [], textContent: "", value: "", checked: false, id: "", className: "", disabled: false,
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    appendChild(c) { this.children.push(c); return c; },
    removeChild(c) { this.children.splice(this.children.indexOf(c), 1); return c; },
    insertBefore(c) { this.children.push(c); return c; },
    get firstChild() { return this.children[0]; },
    get parentNode() { return null; }, get nextSibling() { return null; },
    addEventListener(t, fn) { (listeners[t] = listeners[t] || []).push(fn); },
    fire(t, ev) { (listeners[t] || []).forEach((fn) => fn(ev || { preventDefault() {} })); },
    setAttribute() {}, getAttribute(n) { return this._attrs && this._attrs[n]; }, focus() {}, remove() {}, click() {},
    querySelector: () => null, querySelectorAll: () => [],
  };
}

test("t-set-msg and t-models-out clear when the next action starts", async () => {
  const src = fs.readFileSync(path.join(ROOT, "public", "talent-ui.js"), "utf8");
  const registry = [];
  const byId = { viewTalent: makeNode() };
  const doc = {
    createElement: () => { const n = makeNode(); registry.push(n); return n; },
    createTextNode: (t) => ({ textContent: t }),
    getElementById(id) { return byId[id] || registry.find((n) => n.id === id) || (byId[id] = makeNode()); },
    querySelectorAll: () => [], addEventListener() {}, body: makeNode(),
  };
  const calls = [];
  const fetchStub = (url, opt) => {
    calls.push(String(url));
    const u = String(url);
    if (u.endsWith("/models")) return Promise.resolve({ status: 200, ok: true, json: async () => ({ models: ["m1", "m2"] }) });
    if (u.endsWith("/settings/test-connection")) return Promise.resolve({ status: 200, ok: true, json: async () => ({ latencyMs: 12 }) });
    if (u.endsWith("/talent/status")) return Promise.resolve({ status: 200, ok: true, json: async () => ({ talentAdminEnabled: true, ready: true, authMode: "leads_key", leadsKeyAccepted: true }) });
    if (u.endsWith("/talent/settings")) return Promise.resolve({ status: 200, ok: true, json: async () => ({ settings: { aiEnabled: false } }) });
    return Promise.resolve({ status: 200, ok: true, json: async () => ({ openings: [], candidates: [], entries: [] }) });
  };
  const sessionStorage = { getItem: (k) => (k === "fsds_admin_key" ? "leads-key-value-for-test-1234" : null), setItem() {}, removeItem() {} };
  vm.runInNewContext(src, { document: doc, window: {}, sessionStorage, fetch: fetchStub, console, setTimeout, Promise });
  const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));
  await tick();

  const msg = doc.getElementById("t-set-msg");
  const out = doc.getElementById("t-models-out");
  // Run "Test connection" then "List models"; the first message must be gone when the second action starts.
  const testBtn = registry.find((n) => n.id === "t-test-conn");
  const listBtn = registry.find((n) => n.id === "t-list-models");
  assert.ok(testBtn && listBtn, "buttons exist");
  testBtn.fire("click");
  await tick();
  assert.match(msg.textContent, /Connected/);
  listBtn.fire("click");
  assert.equal(msg.textContent, "", "t-set-msg cleared when List models starts");
  await tick();
  assert.equal(out.children.length, 1, "models listed");
  testBtn.fire("click");
  assert.equal(out.children.length, 0, "t-models-out cleared when Test connection starts");
});
