"use strict";

// A local test server for the admin panel with a stubbed Google (no network, no real keys).
// /stub-google/as?email=...&hd=...  picks which Google account the next sign-in returns.
// /stub-google/authorize            stands in for Google's page and sends the browser straight back.
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

const { createApp } = require("../../server/app");
const { openAdminDb, createAdminStore } = require("../../server/admin/store");
const { createAdminAuth } = require("../../server/admin/auth");
const { runMigrations } = require("../../server/talent/db/migrator");
const { SqliteTalentRepository } = require("../../server/talent/repository/sqliteTalentRepository");

const CLIENT_ID = "stub-client-id.apps.example.test";
const TEST_EMERGENCY_KEY = "local-test-emergency-key-0123456789";

function startStubServer({ port = 0 } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "admin-e2e-"));
  const talentDb = new DatabaseSync(":memory:");
  runMigrations(talentDb);
  const codes = new Map();

  const config = {
    NODE_ENV: "test", ALLOWED_ORIGINS: "*", ADMIN_KEY: TEST_EMERGENCY_KEY, GOOGLE_CLIENT_ID: CLIENT_ID,
    ADMIN_PUBLIC_URL: "http://127.0.0.1:" + port, INITIAL_OWNER_EMAIL: "owner@corp.example",
    TALENT_ADMIN_ENABLED: true, LEADS_RETENTION_DAYS: 90, RATE_BURST_MAX: 1000, RATE_HOURLY_MAX: 1000,
  };
  const store = createAdminStore(openAdminDb(":memory:"));
  const google = {
    async exchange({ code }) {
      const c = codes.get(code);
      if (!c) throw new Error("unknown code");
      codes.delete(code);
      return c;
    },
  };
  const adminSessions = createAdminAuth({ config, store, google, authBaseUrl: "/stub-google/authorize" });
  const { app, stop } = createApp({
    config, mailer: null, validateLead: async () => ({ valid: true }), leadsDir: path.join(tmp, "leads"),
    talentAdmin: { repo: new SqliteTalentRepository(talentDb), managedDir: path.join(tmp, "managed") }, adminSessions,
  });

  const express = require("express");
  const stubRoutes = express.Router();
  stubRoutes.get("/as", (req, res) => {
    res.cookie("stub_as", JSON.stringify({ email: String(req.query.email || ""), hd: String(req.query.hd || "") }), { path: "/" });
    res.redirect("/leads");
  });
  stubRoutes.get("/authorize", (req, res) => {
    let who = { email: "owner@corp.example", hd: "" };
    try { who = JSON.parse(decodeURIComponent(/stub_as=([^;]+)/.exec(req.headers.cookie || "")[1])); } catch { /* default identity */ }
    const code = crypto.randomBytes(8).toString("hex");
    codes.set(code, {
      iss: "https://accounts.google.com", aud: CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 3600, email_verified: true,
      email: who.email, name: who.email.split("@")[0], hd: who.hd || undefined, nonce: req.query.nonce,
    });
    res.redirect("/auth/google/callback?" + new URLSearchParams({ code, state: String(req.query.state || "") }));
  });
  // The stub routes must come before the app's catch-all, so mount them on a wrapper app.
  const outer = express();
  outer.use("/stub-google", stubRoutes);
  outer.use(app);

  return new Promise((resolve) => {
    const server = outer.listen(port, "127.0.0.1", () => {
      const actual = server.address().port;
      resolve({
        url: "http://127.0.0.1:" + actual, store, emergencyKey: TEST_EMERGENCY_KEY,
        close: () => new Promise((r) => { stop(); server.close(() => r()); }),
      });
    });
  });
}

module.exports = { startStubServer, TEST_EMERGENCY_KEY };

if (require.main === module) {
  startStubServer({ port: Number(process.env.PORT) || 3077 }).then((s) => console.log("Admin stub server on " + s.url));
}
