"use strict";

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
const { deriveDraft, parseMinYears, normalizeSkills, stateFor } = require("../../server/talent/jobs/careersJobs");

const KEY = "test-talent-admin-key-24plus-chars";
const auth = (r) => r.set("Authorization", `Bearer ${KEY}`);

const PARDOT = { id: "pardot", title: "Lead Salesforce Developer with Pardot", summary: "Lead Salesforce development across Sales, Service and Experience Cloud, with Pardot (MCAE).", experience: "4+ years Pardot", locations: ["Bangalore"], type: "Contract to hire", workMode: "", skills: ["Apex", "Sales Cloud", "Service Cloud", "Experience Cloud", "Pardot (MCAE)"], category: "salesforce", status: "open", updatedAt: "2026-11-01T00:00:00.000Z" };

function build(openings) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "talent-jobs-"));
  const db = new DatabaseSync(path.join(tmp, "t.db"));
  runMigrations(db);
  const repo = new SqliteTalentRepository(db);
  const text = "Priya Test\npriya.test@realmail.com | +91 98765 43210\nSummary: 6 years of experience.\nSkills: Salesforce, Apex, Sales Cloud, Service Cloud, Experience Cloud, Salesforce Pardot";
  const queue = { runTask: async () => ({ text, status: "Extracted" }) };
  const { app } = createApp({
    config: { NODE_ENV: "test", ALLOWED_ORIGINS: "*", ADMIN_KEY: "leads-admin-key-for-test-1234", TALENT_ADMIN_ENABLED: true, TALENT_ADMIN_KEY: KEY, TALENT_SETTINGS_MASTER_KEY: "0123456789abcdef0123456789abcdef" },
    mailer: null, validateLead: () => [], leadsDir: path.join(tmp, "leads"),
    talentAdmin: { repo, managedDir: path.join(tmp, "managed"), extractorQueue: queue, openingsLoader: () => openings },
  });
  return { app, repo, cleanup: () => { try { repo.close(); } catch { /* ignore */ } fs.rmSync(tmp, { recursive: true, force: true }); } };
}

test("draft: skills named on the careers listing become must-have, years come from the experience text", () => {
  const d = deriveDraft(PARDOT);
  assert.deepEqual(d.mustHave, ["Salesforce", "Apex", "Salesforce Pardot", "Sales Cloud", "Service Cloud", "Experience Cloud"]);
  assert.equal(d.minYears, 4);
  assert.equal(parseMinYears("8 to 12 years"), 8);
  assert.equal(parseMinYears(""), null);
  assert.deepEqual(normalizeSkills(["vlocity", "Nope"]), { skills: ["Salesforce Vlocity"], unknown: ["Nope"] });
});

test("state: not set, confirmed, then changed when the careers listing is edited later", () => {
  assert.equal(stateFor(PARDOT, null), "not_set");
  assert.equal(stateFor(PARDOT, { lastUpdatedAt: "2026-11-02T00:00:00.000Z" }), "confirmed");
  assert.equal(stateFor({ ...PARDOT, updatedAt: "2026-11-05T00:00:00.000Z" }, { lastUpdatedAt: "2026-11-02T00:00:00.000Z" }), "changed");
});

test("careers job is listed with a draft, confirmed with the owner's choices, then matched", async () => {
  const ctx = build([PARDOT, { ...PARDOT, id: "closed1", title: "Old role", status: "closed" }]);
  try {
    const list = await auth(request(ctx.app).get("/api/admin/talent/jobs"));
    assert.equal(list.status, 200);
    assert.equal(list.body.jobs.length, 1);
    assert.equal(list.body.jobs[0].state, "not_set");
    assert.equal(list.body.jobs[0].draft.mustHave.length, 6);
    assert.ok(list.body.skillOptions.includes("Apex"));

    const up = await auth(request(ctx.app).post("/api/admin/talent/upload")).attach("resume", Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF"), "r.pdf");
    const before = await auth(request(ctx.app).post(`/api/admin/talent/candidate/${up.body.candidateId}/match?job=pardot`));
    assert.equal(before.status, 404);

    const save = await auth(request(ctx.app).put("/api/admin/talent/jobs/pardot")).send({ mustHave: ["Salesforce", "Apex", "Salesforce Pardot"], niceToHave: ["Sales Cloud", "Apex", "Service Cloud"], minYears: 4 });
    assert.equal(save.status, 200);
    assert.deepEqual(save.body.niceToHave, ["Sales Cloud", "Service Cloud"]);

    const after = await auth(request(ctx.app).get("/api/admin/talent/jobs"));
    assert.equal(after.body.jobs[0].state, "confirmed");
    assert.deepEqual(after.body.jobs[0].saved.mustHave, ["Salesforce", "Apex", "Salesforce Pardot"]);

    const m = await auth(request(ctx.app).post(`/api/admin/talent/candidate/${up.body.candidateId}/match?job=pardot`));
    assert.equal(m.status, 200);
    assert.equal(m.body.match.matchedMust.length, 3);
    assert.equal(m.body.match.matchedNice.length, 2);
  } finally {
    ctx.cleanup();
  }
});

test("saving requirements refuses unknown skills, empty lists, bad years and closed jobs", async () => {
  const ctx = build([PARDOT, { ...PARDOT, id: "closed1", status: "closed" }]);
  try {
    const put = (id, body) => auth(request(ctx.app).put(`/api/admin/talent/jobs/${id}`)).send(body);
    assert.equal((await put("pardot", { mustHave: ["Underwater Basket Weaving"] })).status, 400);
    assert.equal((await put("pardot", { mustHave: [], niceToHave: [] })).status, 400);
    assert.equal((await put("pardot", { mustHave: ["Apex"], minYears: "lots" })).status, 400);
    assert.equal((await put("closed1", { mustHave: ["Apex"] })).status, 404);
    assert.equal((await put("nope", { mustHave: ["Apex"] })).status, 404);
    const noAuth = await request(ctx.app).get("/api/admin/talent/jobs");
    assert.ok([401, 403, 404].includes(noAuth.status));
  } finally {
    ctx.cleanup();
  }
});
