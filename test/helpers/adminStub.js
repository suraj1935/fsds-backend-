"use strict";

// Test helpers for admin sign-in. Google is replaced by a stub: no network is used.
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");
const { DatabaseSync } = require("node:sqlite");
const request = require("supertest");

const { createApp } = require("../../server/app");
const { openAdminDb, createAdminStore } = require("../../server/admin/store");
const { createAdminAuth } = require("../../server/admin/auth");
const { runMigrations } = require("../../server/talent/db/migrator");
const { SqliteTalentRepository } = require("../../server/talent/repository/sqliteTalentRepository");

const EMERGENCY_KEY = "emergency-key-for-tests-0123456789";
const CLIENT_ID = "stub-client-id.apps.example.test";

// The stub Google: exchange() returns whatever claims the test registered for that one-time code.
function createStubGoogle() {
  const byCode = new Map();
  const calls = [];
  return {
    calls,
    register(code, claims) { byCode.set(code, claims); },
    async exchange(args) {
      calls.push(args);
      const c = byCode.get(args.code);
      if (!c) throw new Error("stub: unknown code");
      return typeof c === "function" ? c(args) : c;
    },
  };
}

function makeClaims(over = {}) {
  return {
    iss: "https://accounts.google.com", aud: CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 3600,
    email_verified: true, email: "someone@corp.example", name: "Some One", nonce: "n", ...over,
  };
}

function buildAdminApp({ config = {}, now, stub = createStubGoogle(), authBaseUrl, enableGoogle = true } = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "admin-test-"));
  const talentDb = new DatabaseSync(":memory:");
  runMigrations(talentDb);
  const talentRepo = new SqliteTalentRepository(talentDb);
  const cfg = {
    NODE_ENV: "test", ALLOWED_ORIGINS: "*", ADMIN_KEY: EMERGENCY_KEY, GOOGLE_CLIENT_ID: CLIENT_ID,
    ADMIN_PUBLIC_URL: "https://admin.example.test", INITIAL_OWNER_EMAIL: "owner@corp.example",
    TALENT_ADMIN_ENABLED: true, LEADS_RETENTION_DAYS: 90, RATE_BURST_MAX: 1000, RATE_HOURLY_MAX: 1000, ...config,
  };
  const clock = now || (() => Date.now());
  const store = createAdminStore(openAdminDb(":memory:"), { now: clock });
  const adminSessions = enableGoogle ? createAdminAuth({ config: cfg, store, google: stub, now: clock, authBaseUrl, logger: console }) : null;
  const built = createApp({
    config: cfg, mailer: null, validateLead: async () => ({ valid: true }), leadsDir: path.join(tmpDir, "leads"),
    talentAdmin: { repo: talentRepo, managedDir: path.join(tmpDir, "managed") }, adminSessions,
  });
  return { app: built.app, stop: built.stop, store, stub, config: cfg, adminSessions, tmpDir };
}

// Run the whole sign-in flow with a supertest agent (it keeps cookies). Returns the agent and the callback response.
async function signIn(ctx, claimsOver, { code = "code-" + Math.random().toString(36).slice(2) } = {}) {
  const agent = request.agent(ctx.app);
  const start = await agent.get("/auth/google");
  const loc = new URL(start.headers.location);
  const state = loc.searchParams.get("state");
  const nonce = loc.searchParams.get("nonce");
  ctx.stub.register(code, makeClaims({ nonce, ...claimsOver }));
  const cb = await agent.get("/auth/google/callback").query({ code, state });
  return { agent, start, cb, state, nonce };
}

async function me(agent) {
  return (await agent.get("/api/admin/me")).body;
}

module.exports = { EMERGENCY_KEY, CLIENT_ID, createStubGoogle, makeClaims, buildAdminApp, signIn, me };
