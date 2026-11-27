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

const KEY = "test-talent-admin-key-24plus-chars";
const auth = (r) => r.set("Authorization", `Bearer ${KEY}`);

function build() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "talent-reread-"));
  const db = new DatabaseSync(path.join(tmp, "t.db"));
  runMigrations(db);
  const repo = new SqliteTalentRepository(db);
  const text = "Priya Test\npriya.test@realmail.com | +91 98765 43210\nSummary: 6 years of experience.\nSkills: Apex, SOQL, SOSL, FlexCards, Git";
  const queue = { runTask: async () => ({ text, status: "Extracted" }) };
  const { app } = createApp({
    config: { NODE_ENV: "test", ALLOWED_ORIGINS: "*", ADMIN_KEY: "leads-admin-key-for-test-1234", TALENT_ADMIN_ENABLED: true, TALENT_ADMIN_KEY: KEY, TALENT_SETTINGS_MASTER_KEY: "0123456789abcdef0123456789abcdef" },
    mailer: null, validateLead: () => [], leadsDir: path.join(tmp, "leads"),
    talentAdmin: { repo, managedDir: path.join(tmp, "managed"), extractorQueue: queue },
  });
  return { app, repo, cleanup: () => { try { repo.close(); } catch { /* ignore */ } fs.rmSync(tmp, { recursive: true, force: true }); } };
}

test("reread brings back skills an older skill list had missed", async () => {
  const ctx = build();
  try {
    const up = await auth(request(ctx.app).post("/api/admin/talent/upload")).attach("resume", Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF"), "r.pdf");
    assert.equal(up.status, 201);
    const id = up.body.candidateId;
    const full = ctx.repo.listCandidateSkills(id);
    assert.ok(full.some((s) => s.skill === "SOQL"));
    for (const s of full.filter((x) => ["SOQL", "SOSL", "FlexCards"].includes(x.skill))) ctx.repo.deleteCandidateSkill(s.id, "test");
    const stale = ctx.repo.listCandidateSkills(id).length;
    assert.equal(stale, full.length - 3);

    const r = await auth(request(ctx.app).post(`/api/admin/talent/candidate/${id}/reread`));
    assert.equal(r.status, 200);
    assert.equal(r.body.skillsBefore, stale);
    assert.equal(r.body.skillsAfter, full.length);
    const names = ctx.repo.listCandidateSkills(id).map((s) => s.skill);
    assert.ok(names.includes("SOQL") && names.includes("SOSL") && names.includes("FlexCards"));
    assert.ok(!names.includes("SQL"));
  } finally {
    ctx.cleanup();
  }
});

test("reread refuses an unknown candidate", async () => {
  const ctx = build();
  try {
    const r = await auth(request(ctx.app).post("/api/admin/talent/candidate/nope/reread"));
    assert.equal(r.status, 404);
  } finally {
    ctx.cleanup();
  }
});

test("profiles saved under an older skill list are refreshed when the router starts", async () => {
  const ctx = build();
  try {
    const up = await auth(request(ctx.app).post("/api/admin/talent/upload")).attach("resume", Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF"), "r.pdf");
    const id = up.body.candidateId;
    const full = ctx.repo.listCandidateSkills(id).length;
    for (const s of ctx.repo.listCandidateSkills(id).filter((x) => ["SOQL", "SOSL"].includes(x.skill))) ctx.repo.deleteCandidateSkill(s.id, "test");
    const latest = ctx.repo.listResumesByCandidateId(id)[0];
    ctx.repo.db.prepare("UPDATE candidate_profiles SET taxonomy_version = '0.0.1' WHERE resume_id = ?").run(latest.id);
    assert.equal(ctx.repo.listCandidateSkills(id).length, full - 2);

    const { createTalentAdminRouter } = require("../../server/talent/api/talentAdminRouter");
    createTalentAdminRouter({ config: { NODE_ENV: "test", TALENT_ADMIN_ENABLED: true, TALENT_ADMIN_KEY: KEY, TALENT_SETTINGS_MASTER_KEY: "0123456789abcdef0123456789abcdef" }, repo: ctx.repo, managedDir: os.tmpdir() });
    assert.equal(ctx.repo.listCandidateSkills(id).length, full);
  } finally {
    ctx.cleanup();
  }
});

test("after Erase the same resume file can be uploaded again and is read with the current skill list", async () => {
  const ctx = build();
  try {
    const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF");
    const first = await auth(request(ctx.app).post("/api/admin/talent/upload")).attach("resume", pdf, "r.pdf");
    assert.equal(first.status, 201);
    const again = await auth(request(ctx.app).post("/api/admin/talent/upload")).attach("resume", pdf, "r.pdf");
    assert.equal(again.status, 409);
    const del = await auth(request(ctx.app).delete(`/api/admin/talent/candidate/${first.body.candidateId}`));
    assert.equal(del.status, 200);
    const third = await auth(request(ctx.app).post("/api/admin/talent/upload")).attach("resume", pdf, "r.pdf");
    assert.equal(third.status, 201);
    assert.notEqual(third.body.candidateId, first.body.candidateId);
    assert.ok(third.body.skillsCount >= 4);
  } finally {
    ctx.cleanup();
  }
});
