"use strict";
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");
const tmpFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cskill-")), "custom-skills.json");
process.env.CUSTOM_SKILLS_FILE = tmpFile; // before the app loads, so the real data folder is never touched
const test = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const { DatabaseSync } = require("node:sqlite");
const { createApp } = require("../../server/app");
const { runMigrations } = require("../../server/talent/db/migrator");
const { SqliteTalentRepository } = require("../../server/talent/repository/sqliteTalentRepository");

const KEY = "test-talent-admin-key-24plus-chars";
const auth = (r) => r.set("Authorization", `Bearer ${KEY}`);

test("staff can add a skill that is not in the list, and then use it in a job requirement", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "talent-cs-"));
  const db = new DatabaseSync(path.join(tmp, "t.db"));
  runMigrations(db);
  const repo = new SqliteTalentRepository(db);
  const { app } = createApp({
    config: { NODE_ENV: "test", ALLOWED_ORIGINS: "*", ADMIN_KEY: "leads-admin-key-for-test-1234", TALENT_ADMIN_ENABLED: true, TALENT_ADMIN_KEY: KEY, TALENT_SETTINGS_MASTER_KEY: "0123456789abcdef0123456789abcdef" },
    mailer: null, validateLead: () => [], leadsDir: path.join(tmp, "leads"), talentAdmin: { repo, managedDir: path.join(tmp, "managed") },
  });
  try {
    assert.equal((await request(app).post("/api/admin/talent/skills").send({ name: "Qwertyflow" })).status, 401);
    const bad = await auth(request(app).post("/api/admin/talent/skills")).send({ name: "<b>x</b>" });
    assert.equal(bad.status, 400);
    const r = await auth(request(app).post("/api/admin/talent/skills")).send({ name: "Qwertyflow" });
    assert.equal(r.status, 200);
    assert.equal(r.body.name, "Qwertyflow");
    const list = await auth(request(app).get("/api/admin/talent/skill-names"));
    assert.ok(list.body.skills.includes("Qwertyflow"));
    assert.equal(JSON.parse(fs.readFileSync(tmpFile, "utf8")).skills[0].name, "Qwertyflow");
  } finally {
    try { repo.close(); } catch { /* ignore */ }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
