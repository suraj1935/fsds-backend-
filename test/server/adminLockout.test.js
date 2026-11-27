"use strict";

// Opening the admin page with no key must never lock the owner out. Only a key that is present and wrong counts
// toward the lockout (20 in 10 minutes). Locked is still locked, even for the right key, until the window ends.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const request = require("supertest");
const { DatabaseSync } = require("node:sqlite");

const { createApp } = require("../../server/app");
const { runMigrations } = require("../../server/talent/db/migrator");
const { SqliteTalentRepository } = require("../../server/talent/repository/sqliteTalentRepository");

const KEY = "throwaway-admin-key-for-tests-0123456789";

function buildApp() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "admin-lockout-"));
  const db = new DatabaseSync(":memory:");
  runMigrations(db);
  const config = {
    NODE_ENV: "test", ALLOWED_ORIGINS: "*", ADMIN_KEY: KEY, TALENT_ADMIN_ENABLED: true, TALENT_ADMIN_USE_LEADS_KEY: true,
    RATE_BURST_MAX: 1000, RATE_HOURLY_MAX: 1000,
  };
  return createApp({
    config, mailer: null, validateLead: async () => ({ valid: true }), leadsDir: path.join(tmp, "leads"),
    talentAdmin: { repo: new SqliteTalentRepository(db), managedDir: path.join(tmp, "managed") },
  });
}

const ROUTES = ["/api/admin/leads", "/api/admin/system-status", "/api/admin/talent/status", "/api/admin/openings", "/api/admin/me"];

test("30 requests with no key on every admin route do not lock the right key out", async () => {
  const { app, stop } = buildApp();
  try {
    for (let i = 0; i < 30; i++) {
      for (const r of ROUTES) {
        const res = await request(app).get(r);
        assert.notEqual(res.status, 429, `${r} must not rate-limit a request with no key (try ${i})`);
      }
    }
    for (const r of ["/api/admin/leads", "/api/admin/system-status", "/api/admin/talent/status", "/api/admin/openings"]) {
      const ok = await request(app).get(r).set("Authorization", "Bearer " + KEY);
      assert.equal(ok.status, 200, `${r} must still accept the right key`);
    }
  } finally { stop(); }
});

test("20 wrong keys still lock the admin, and the lock holds even for the right key", async () => {
  const { app, stop } = buildApp();
  try {
    for (let i = 0; i < 20; i++) {
      const res = await request(app).get("/api/admin/leads").set("Authorization", "Bearer wrong-key-" + i);
      assert.equal(res.status, 401);
    }
    const locked = await request(app).get("/api/admin/leads").set("Authorization", "Bearer wrong-again");
    assert.equal(locked.status, 429);
    const stillLocked = await request(app).get("/api/admin/leads").set("Authorization", "Bearer " + KEY);
    assert.equal(stillLocked.status, 429);
  } finally { stop(); }
});

test("a stale session cookie with no key still counts as a failed attempt", async () => {
  const { app, stop } = buildApp();
  try {
    let last = 0;
    for (let i = 0; i < 25; i++) {
      const res = await request(app).get("/api/admin/leads").set("Cookie", "admin_session=stale-token");
      last = res.status;
    }
    assert.equal(last, 429);
  } finally { stop(); }
});

test("talent status route: no-key requests do not count, wrong keys do", async () => {
  const { app, stop } = buildApp();
  try {
    for (let i = 0; i < 30; i++) await request(app).get("/api/admin/talent/status");
    const ok = await request(app).get("/api/admin/talent/status").set("Authorization", "Bearer " + KEY);
    assert.equal(ok.status, 200);
    for (let i = 0; i < 21; i++) await request(app).get("/api/admin/talent/status").set("Authorization", "Bearer nope-" + i);
    const locked = await request(app).get("/api/admin/talent/status").set("Authorization", "Bearer " + KEY);
    assert.equal(locked.status, 429);
  } finally { stop(); }
});

test("the sign-in screen asks for the admin key in plain words and Settings brings it back on a rejected key", () => {
  const leads = fs.readFileSync(path.join(__dirname, "../../site/leads.html"), "utf8");
  assert.match(leads, /Paste your admin key/);
  assert.match(leads, /id="gkey"/);
  const settings = fs.readFileSync(path.join(__dirname, "../../public/admin-settings.js"), "utf8");
  assert.match(settings, /AdminLeads\.reject\(\)/);
});

const keysLib = require("../../server/keys");
test("adminFailMax is 20 in production and honours ADMIN_FAIL_MAX only in development", () => {
  assert.equal(keysLib.adminFailMax({ NODE_ENV: "production", ADMIN_FAIL_MAX: "500" }), 20);
  assert.equal(keysLib.adminFailMax({ NODE_ENV: "development", ADMIN_FAIL_MAX: "500" }), 500);
  assert.equal(keysLib.adminFailMax({ NODE_ENV: "development" }), 20);
  assert.equal(keysLib.adminFailMax({ NODE_ENV: "development", ADMIN_FAIL_MAX: "abc" }), 20);
});
test("fingerprint never returns the key and ignores quotes and whitespace", () => {
  const f = keysLib.fingerprint('  "abc123"  ');
  assert.equal(f, keysLib.fingerprint("abc123"));
  assert.equal(f.length, 8);
  assert.ok(!f.includes("abc123"));
});
