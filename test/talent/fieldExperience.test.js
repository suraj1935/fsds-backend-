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
const { extractCandidateProfile } = require("../../server/talent/extraction/profileExtractor");
const { fieldExperience, mergedMonths } = require("../../server/talent/matching/fieldExperience");
const { scoreCandidateMatch } = require("../../server/talent/matching/candidateMatcher");
const { deriveDraft } = require("../../server/talent/jobs/careersJobs");
const { buildFitMessages } = require("../../server/talent/ai/fit");
const { RESUMES } = require("../../scripts/talent-ai-fit-check");

const KEY = "test-talent-admin-key-24plus-chars";
const auth = (r) => r.set("Authorization", `Bearer ${KEY}`);

test("reader: dated roles carry the skills named in each role, and 'N years in X' statements are kept", () => {
  const a = extractCandidateProfile(RESUMES.ananya);
  assert.equal(a.roles.length, 3);
  assert.ok(a.roles[0].skills.includes("Salesforce Vlocity"));
  assert.ok(!a.roles[2].skills.includes("Salesforce Vlocity")); // the first job had no Vlocity work
  assert.equal(a.statedSkillYears["Salesforce Vlocity"], 6);
  const v = extractCandidateProfile(RESUMES.vikram);
  assert.equal(v.statedSkillYears["Salesforce Pardot"], 5);
  assert.equal(v.statedSkillYears["Sales Cloud"], 7);
  assert.ok(!v.roles.some((r) => r.skills.includes("Salesforce Vlocity")));
  const t = extractCandidateProfile("Summary\n10 years of experience in IT.\nExperience\nAnalyst | Acme | Jan 2020 - Present\nBuilt Python scripts");
  assert.equal(t.statedSkillYears.Python, undefined);
  assert.ok(t.roles[0].skills.includes("Python"));
});

test("fieldExperience: overlapping roles count once, the larger of roles and stated is used, nothing measurable gives null", () => {
  assert.equal(mergedMonths([{ start: 0, end: 24 }, { start: 12, end: 36 }, { start: 100, end: 112 }]), 48);
  const profile = { roles: [{ start: 0, end: 24, skills: ["Pardot"] }, { start: 12, end: 36, skills: ["pardot"] }, { start: 40, end: 60, skills: ["Apex"] }], statedSkillYears: {} };
  assert.deepEqual(fieldExperience(profile, ["Pardot"]), { years: 3, source: "roles" });
  assert.deepEqual(fieldExperience({ ...profile, statedSkillYears: { Pardot: 5 } }, ["Pardot"]), { years: 5, source: "stated" });
  assert.deepEqual(fieldExperience(profile, ["Python"]), { years: 0, source: "roles" });
  assert.deepEqual(fieldExperience({ skills: [] }, ["Pardot"]), { years: null, source: null });
  assert.deepEqual(fieldExperience(profile, []), { years: null, source: null });
});

function match(profile, job, total = 7) {
  return scoreCandidateMatch({ candidate: { id: "c1", experienceYears: total }, candidateSkills: [{ skill: "Salesforce" }], candidateProfile: profile, jobRequirement: job });
}
const JOB = { id: "j", title: "Vlocity", mandatorySkills: ["Salesforce"], preferredSkills: [], minimumExperience: 5, experienceSkills: ["Salesforce Vlocity"] };

test("matcher: 7 total years but none in the field gives half the experience score", () => {
  const profile = extractCandidateProfile(RESUMES.vikram);
  const r = match(profile, JOB, 7);
  assert.equal(r.experienceResult.fieldYears, 0);
  assert.equal(r.experienceResult.totalScore, 100);
  assert.equal(r.experienceResult.fieldScore, 0);
  assert.equal(r.experienceResult.score, 50);
  assert.equal(r.experienceResult.status, "below");
  assert.ok(r.concerns.some((c) => /Below minimum years in the field/.test(c)));
});

test("matcher: enough years in the field and in total gives full experience score", () => {
  const profile = extractCandidateProfile(RESUMES.ananya);
  const r = match(profile, JOB, 6);
  assert.equal(r.experienceResult.fieldYears, 6);
  assert.equal(r.experienceResult.score, 100);
  assert.equal(r.experienceResult.status, "met");
});

test("matcher: when field years cannot be measured, total years are used and a concern says so", () => {
  const r = match({ skills: [], experience: 7 }, JOB, 7);
  assert.equal(r.experienceResult.fieldMeasured, false);
  assert.equal(r.experienceResult.score, 100);
  assert.ok(r.concerns.some((c) => /could not be measured/.test(c)));
  // A job with no experience areas behaves exactly as before.
  const old = match(extractCandidateProfile(RESUMES.vikram), { ...JOB, experienceSkills: [] }, 7);
  assert.equal(old.experienceResult.score, 100);
  assert.equal(old.experienceResult.fieldMeasured, null);
});

test("draft: experience areas come from the title and skip a skill that is part of a longer one", () => {
  assert.deepEqual(deriveDraft({ title: "Salesforce Vlocity Developer / Lead Developer", skills: [], summary: "" }).experienceSkills, ["Salesforce Vlocity"]);
  assert.deepEqual(deriveDraft({ title: "Lead Salesforce Developer with Pardot", skills: [], summary: "" }).experienceSkills, ["Salesforce Pardot"]);
  assert.deepEqual(deriveDraft({ title: "Data Scientist", skills: [], summary: "" }).experienceSkills, []);
});

test("AI prompt carries the years measured by the rules", () => {
  const m = buildFitMessages("x", { title: "J", mandatorySkills: ["Salesforce"], preferredSkills: [], minimumExperience: 5 }, {}, { totalYears: 7, fieldSkills: ["Salesforce Vlocity"], fieldYears: 2.5 });
  assert.match(m[1].content, /Years measured by the rules from the resume: 7 years in total, 2.5 years in roles using Salesforce Vlocity\./);
  const none = buildFitMessages("x", { title: "J", mandatorySkills: ["Salesforce"], preferredSkills: [], minimumExperience: 5 });
  assert.doesNotMatch(none[1].content, /Years measured by the rules/);
});

const OPENING = { id: "pardot", title: "Lead Salesforce Developer with Pardot", summary: "Pardot work.", experience: "4+ years Pardot", locations: [], type: "", workMode: "", skills: ["Apex", "Pardot (MCAE)"], category: "salesforce", status: "open", updatedAt: "2026-11-01T00:00:00.000Z" };

function build() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "talent-fe-"));
  const db = new DatabaseSync(path.join(tmp, "t.db"));
  runMigrations(db);
  const repo = new SqliteTalentRepository(db);
  const text = "Priya Test\npriya.test@realmail.com | +91 98765 43210\nSummary: 6 years of experience.\nSkills: Salesforce, Apex, Salesforce Pardot";
  const queue = { runTask: async () => ({ text, status: "Extracted" }) };
  const { app } = createApp({
    config: { NODE_ENV: "test", ALLOWED_ORIGINS: "*", ADMIN_KEY: "leads-admin-key-for-test-1234", TALENT_ADMIN_ENABLED: true, TALENT_ADMIN_KEY: KEY, TALENT_SETTINGS_MASTER_KEY: "0123456789abcdef0123456789abcdef" },
    mailer: null, validateLead: () => [], leadsDir: path.join(tmp, "leads"),
    talentAdmin: { repo, managedDir: path.join(tmp, "managed"), extractorQueue: queue, openingsLoader: () => [OPENING] },
  });
  return { app, repo, cleanup: () => { try { repo.close(); } catch { /* ignore */ } fs.rmSync(tmp, { recursive: true, force: true }); } };
}

test("route: experience areas are suggested, saved with the job, checked against the job's skills, and used when matching", async () => {
  const ctx = build();
  try {
    const list = await auth(request(ctx.app).get("/api/admin/talent/jobs"));
    assert.deepEqual(list.body.jobs[0].draft.experienceSkills, ["Salesforce Pardot"]);

    const bad = await auth(request(ctx.app).put("/api/admin/talent/jobs/pardot")).send({ mustHave: ["Salesforce", "Salesforce Pardot"], niceToHave: [], minYears: 4, experienceSkills: ["Python"] });
    assert.equal(bad.status, 400);
    const unknown = await auth(request(ctx.app).put("/api/admin/talent/jobs/pardot")).send({ mustHave: ["Salesforce"], niceToHave: [], minYears: 4, experienceSkills: ["Nope"] });
    assert.equal(unknown.status, 400);

    const ok = await auth(request(ctx.app).put("/api/admin/talent/jobs/pardot")).send({ mustHave: ["Salesforce", "Salesforce Pardot"], niceToHave: [], minYears: 4, experienceSkills: ["pardot"] });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.body.experienceSkills, ["Salesforce Pardot"]);
    const again = await auth(request(ctx.app).get("/api/admin/talent/jobs"));
    assert.deepEqual(again.body.jobs[0].saved.experienceSkills, ["Salesforce Pardot"]);

    const up = await auth(request(ctx.app).post("/api/admin/talent/upload")).attach("resume", Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF"), "r.pdf");
    const m = await auth(request(ctx.app).post(`/api/admin/talent/candidate/${up.body.candidateId}/match?job=pardot`));
    assert.equal(m.status, 200);
    assert.deepEqual(m.body.match.experience.fieldSkills, ["Salesforce Pardot"]);
    assert.equal(m.body.match.experience.fieldMeasured, false); // no dated roles in this made-up resume

    const cleared = await auth(request(ctx.app).put("/api/admin/talent/jobs/pardot")).send({ mustHave: ["Salesforce", "Salesforce Pardot"], niceToHave: [], minYears: 4, experienceSkills: [] });
    assert.deepEqual(cleared.body.experienceSkills, []);
    const after = await auth(request(ctx.app).get("/api/admin/talent/jobs"));
    assert.deepEqual(after.body.jobs[0].saved.experienceSkills, []);
    assert.equal(after.body.jobs[0].saved.experienceSkillsSet, true); // a deliberate "none" is remembered, so the panel does not re-suggest
  } finally {
    ctx.cleanup();
  }
});
