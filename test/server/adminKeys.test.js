"use strict";

// Phase 1: a key that "looks right" must never be refused because of invisible characters in the server's
// setting (trailing space, Windows carriage return, one pair of quotes). Same rule on every admin route.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const request = require("supertest");
const { DatabaseSync } = require("node:sqlite");

const { createApp } = require("../../server/app");
const { normalizeKey } = require("../../server/keys");
const { buildStartupSummary } = require("../../server/diagnostics");
const { runMigrations } = require("../../server/talent/db/migrator");
const { SqliteTalentRepository } = require("../../server/talent/repository/sqliteTalentRepository");

const KEY = "throwaway-admin-key-for-tests-0123456789";
const ROOT = path.resolve(__dirname, "../..");

function buildApp(adminKeyInConfig) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "admin-keys-"));
  const db = new DatabaseSync(":memory:");
  runMigrations(db);
  const config = {
    NODE_ENV: "test", ALLOWED_ORIGINS: "*", ADMIN_KEY: adminKeyInConfig, TALENT_ADMIN_ENABLED: true, TALENT_ADMIN_USE_LEADS_KEY: true,
    RATE_BURST_MAX: 1000, RATE_HOURLY_MAX: 1000,
  };
  const { app, stop } = createApp({
    config, mailer: null, validateLead: async () => ({ valid: true }), leadsDir: path.join(tmp, "leads"),
    talentAdmin: { repo: new SqliteTalentRepository(db), managedDir: path.join(tmp, "managed") },
  });
  return { app, stop };
}

test("normalizeKey trims space, CR/LF and one pair of quotes", () => {
  assert.equal(normalizeKey("  abc  "), "abc");
  assert.equal(normalizeKey("abc\r\n"), "abc");
  assert.equal(normalizeKey('"abc"'), "abc");
  assert.equal(normalizeKey("'abc'"), "abc");
  assert.equal(normalizeKey(undefined), "");
  assert.equal(normalizeKey('"abc'), '"abc');
});

for (const [label, configured] of [["trailing space", KEY + " "], ["trailing carriage return", KEY + "\r"], ["quoted", '"' + KEY + '"']]) {
  test(`server key with ${label}: the typed key opens leads, openings, system status and talent`, async () => {
    const { app, stop } = buildApp(configured);
    try {
      const auth = { Authorization: "Bearer " + KEY };
      assert.equal((await request(app).get("/api/admin/leads").set(auth)).status, 200);
      assert.equal((await request(app).get("/api/admin/openings").set(auth)).status, 200);
      assert.equal((await request(app).get("/api/admin/talent/status").set(auth)).status, 200);
      assert.equal((await request(app).get("/api/admin/talent/settings").set(auth)).status, 200);
      const status = await request(app).get("/api/admin/talent/status").set(auth);
      assert.equal(status.body.authMode, "leads_key");
      assert.equal(status.body.leadsKeyAccepted, true);
    } finally { stop(); }
  });
}

test("a key typed with surrounding spaces is accepted the same on every route", async () => {
  const { app, stop } = buildApp(KEY);
  try {
    const auth = { Authorization: "Bearer " + KEY + "  " };
    assert.equal((await request(app).get("/api/admin/leads").set(auth)).status, 200);
    assert.equal((await request(app).get("/api/admin/talent/status").set(auth)).status, 200);
  } finally { stop(); }
});

test("a wrong key is still refused with 401 on every route", async () => {
  const { app, stop } = buildApp(KEY);
  try {
    const auth = { Authorization: "Bearer not-the-key" };
    assert.equal((await request(app).get("/api/admin/leads").set(auth)).status, 401);
    assert.equal((await request(app).post("/api/admin/openings").set(auth).send({ title: "Role" })).status, 401);
    assert.equal((await request(app).get("/api/admin/talent/status").set(auth)).status, 401);
  } finally { stop(); }
});

test("startup summary counts the cleaned key length", () => {
  const s = buildStartupSummary({ ADMIN_KEY: KEY + "\r", TALENT_ADMIN_ENABLED: true, TALENT_ADMIN_USE_LEADS_KEY: true, NODE_ENV: "development" });
  assert.match(s, /admin: on/);
  assert.match(s, /admin key length >= 24: true/);
});

test("config.js cleans ADMIN_KEY and TALENT_ADMIN_KEY from the environment", () => {
  const { spawnSync } = require("node:child_process");
  const code = "const c=require('./config');process.stdout.write(JSON.stringify({a:c.ADMIN_KEY.length,t:c.TALENT_ADMIN_KEY.length}))";
  const r = spawnSync(process.execPath, ["-e", code], {
    cwd: ROOT, encoding: "utf8",
    env: Object.assign({}, process.env, { ADMIN_KEY: KEY + " \r", TALENT_ADMIN_KEY: '"' + "t".repeat(30) + '"' }),
  });
  assert.equal(r.status, 0);
  assert.deepEqual(JSON.parse(r.stdout), { a: KEY.length, t: 30 });
});

// The front end must say "Key rejected. Sign in again." and clear itself, never a vague message.
test("front end: every 401 path says key rejected and clears the stored key", () => {
  const leads = fs.readFileSync(path.join(ROOT, "site/leads.html"), "utf8");
  const shell = fs.readFileSync(path.join(ROOT, "public/admin-shell.js"), "utf8");
  const settings = fs.readFileSync(path.join(ROOT, "public/admin-settings.js"), "utf8");
  const talent = fs.readFileSync(path.join(ROOT, "public/talent-ui.js"), "utf8");
  assert.match(leads, /Key rejected\. Sign in again\./);
  assert.doesNotMatch(leads, /Wrong access key\. Sign out/);
  assert.match(leads, /function rejectKey\(\)\{[^}]*sessionStorage\.removeItem\(KEY\)/);
  assert.match(shell, /Key rejected\. Sign in again\./);
  assert.match(settings, /Key rejected\. Sign in again\./);
  assert.match(talent, /Key rejected\. Sign in again\./);
  assert.doesNotMatch(talent, /Wrong access key\. Sign out/);
  // A refused status call must not turn into "enter a separate talent key".
  const block = /sr\.status === 401 \|\| sr\.status === 403\) \{([\s\S]*?)\n        \}/.exec(talent);
  assert.ok(block && /rejectStoredKey\(\)/.test(block[1]) && !/MSG_NEED_KEY/.test(block[1]));
});
