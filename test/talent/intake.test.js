const { test } = require("node:test");
const assert = require("node:assert/strict");
const { snapshotFile, assertSameSnapshot } = require("../helpers/dbGuard");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const request = require("supertest");

const {
  createTalentIntake,
  detectResumeFormat,
  parseExperienceYears,
} = require("../../server/talent/intake");
const { InMemoryTalentRepository } = require("../../server/talent/repository/inMemoryTalentRepository");
const { SqliteTalentRepository } = require("../../server/talent/repository/sqliteTalentRepository");
const { runMigrations } = require("../../server/talent/db/migrator");
const { createApp } = require("../../server/app");
const { createMemoryStore } = require("../../server/storage/memoryStore");

const FAKE_CONFIG = {
  NODE_ENV: "development",
  PORT: 3039,
  ALLOWED_ORIGINS: "*",
  TRUST_PROXY: "1",
  LEAD_TO: "owner@example.com",
  SMTP_HOST: "",
  SMTP_PORT: "465",
  SMTP_USER: "",
  SMTP_PASS: "",
  LEADS_RETENTION_DAYS: 90,
  RATE_BURST_MAX: 100,
  RATE_HOURLY_MAX: 1000,
  ASK_RATE_MAX: 100,
  STORAGE: "memory",
  ADMIN_KEY: "secret",
  KNOWLEDGE_DIR: "",
  LLM_DAILY_LIMIT: 200,
};

function createTestApp({ talentIntake = null, store = createMemoryStore() } = {}) {
  const mailer = null;
  const validateLead = async () => ({ valid: true });
  return createApp({
    config: FAKE_CONFIG,
    mailer,
    validateLead,
    store,
    talentIntake,
  });
}

// 1. Resume Format Detection
test("Resume Format Detection - Magic Bytes", () => {
  const pdfBuf = Buffer.from("%PDF-1.4 sample pdf content");
  const docxBuf = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]);
  const docBuf = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1]);
  const rtfBuf = Buffer.from("{\\rtf1\\ansi\\deff0 sample rtf text}");
  const unknownBuf = Buffer.from("Plain text content or unknown binary");
  const emptyBuf = Buffer.alloc(0);

  assert.deepEqual(detectResumeFormat(pdfBuf), {
    format: "pdf",
    mimeType: "application/pdf",
  });
  assert.deepEqual(detectResumeFormat(docxBuf), {
    format: "docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
  assert.deepEqual(detectResumeFormat(docBuf), {
    format: "doc",
    mimeType: "application/msword",
  });
  assert.deepEqual(detectResumeFormat(rtfBuf), {
    format: "rtf",
    mimeType: "application/rtf",
  });
  assert.deepEqual(detectResumeFormat(unknownBuf), {
    format: "unknown",
    mimeType: "application/octet-stream",
  });
  assert.deepEqual(detectResumeFormat(emptyBuf), {
    format: "unknown",
    mimeType: "application/octet-stream",
  });
});

// 2. Experience Years Parser
test("parseExperienceYears - Handles Plain Numbers and Text Expressions", () => {
  assert.equal(parseExperienceYears(5), 5);
  assert.equal(parseExperienceYears("5"), 5);
  assert.equal(parseExperienceYears("5.5"), 5.5);
  assert.equal(parseExperienceYears(0), 0);
  assert.equal(parseExperienceYears("0"), 0);
  assert.equal(parseExperienceYears("0 years"), 0);
  assert.equal(parseExperienceYears("3 years"), 3);
  assert.equal(parseExperienceYears("1 year"), 1);
  assert.equal(parseExperienceYears("4 yrs"), 4);
  assert.equal(parseExperienceYears("2 yr"), 2);
  assert.equal(parseExperienceYears("7+ years"), 7);
  assert.equal(parseExperienceYears("5 yrs+"), 5);

  assert.equal(parseExperienceYears("Fresher"), null);
  assert.equal(parseExperienceYears("Graduate"), null);
  assert.equal(parseExperienceYears(""), null);
  assert.equal(parseExperienceYears(null), null);
  assert.equal(parseExperienceYears(undefined), null);
  assert.equal(parseExperienceYears("more than 10 years"), null);
});

// 3. Flag Off - No Talent Module Loaded, No Database Created
test("Talent Intake Flag Off - Default Behavior Unchanged", async () => {
  const realDb = path.join(__dirname, "..", "..", "data", "talent", "talent.sqlite");
  const realDbBefore = snapshotFile(realDb);
  const { app } = createTestApp(); // talentIntake is null by default
  const res = await request(app)
    .post("/api/apply")
    .field("name", "Flag Off Applicant")
    .field("email", "flag.off@example.com")
    .field("role", "Backend Engineer")
    .expect(200);

  assert.equal(res.body.ok, true);
  // The default database file must not be created or changed (it may already exist on this machine)
  assertSameSnapshot(assert, realDbBefore, snapshotFile(realDb), "data/talent/talent.sqlite");
});

// 4. Careers Application with Valid Resume Ingests into Repository
test("Careers Handler - Ingests Application with PDF Resume into Repository", async () => {
  const repo = new InMemoryTalentRepository();
  const talentIntake = createTalentIntake({ repository: repo });
  const { app, getLastIntakePromise } = createTestApp({ talentIntake });

  const pdfBuffer = Buffer.from("%PDF-1.4\nTest Resume Content\n%%EOF");

  const res = await request(app)
    .post("/api/apply")
    .field("name", "Ravi Shankar")
    .field("email", "ravi.shankar@example.com")
    .field("phone", "9876543210")
    .field("role", "Senior Node Developer")
    .field("experience", "6 years")
    .attach("resume", pdfBuffer, "ravi_cv.pdf")
    .expect(200);

  assert.equal(res.body.ok, true);

  // Await the asynchronous intake promise
  await getLastIntakePromise();

  const cand = repo.findCandidateByEmailOrPhone({ email: "ravi.shankar@example.com" });
  assert.ok(cand);
  assert.equal(cand.name, "Ravi Shankar");
  assert.equal(cand.normalizedPhone, "+919876543210");
  assert.equal(cand.experienceYears, 6);

  const resumes = repo.listResumesByCandidateId(cand.id);
  assert.equal(resumes.length, 1);
  assert.equal(resumes[0].originalFilename, "ravi_cv.pdf");
  assert.equal(resumes[0].mimeType, "application/pdf");
  assert.equal(resumes[0].processingStatus, "Uploaded");
  assert.equal(resumes[0].extractedText, "");

  const stages = repo.listRecruitmentStages(cand.id);
  assert.equal(stages.length, 1);
  assert.equal(stages[0].stage, "screening");
});

// 5. Careers Application without Resume Ingests Candidate with Null Resume
test("Careers Handler - Ingests Application without Resume", async () => {
  const repo = new InMemoryTalentRepository();
  const talentIntake = createTalentIntake({ repository: repo });
  const { app, getLastIntakePromise } = createTestApp({ talentIntake });

  const res = await request(app)
    .post("/api/apply")
    .field("name", "Pooja Hegde")
    .field("email", "pooja.hegde@example.com")
    .field("phone", "9876543211")
    .field("role", "Product Manager")
    .field("experience", "4")
    .expect(200);

  assert.equal(res.body.ok, true);
  await getLastIntakePromise();

  const cand = repo.findCandidateByEmailOrPhone({ email: "pooja.hegde@example.com" });
  assert.ok(cand);
  assert.equal(cand.name, "Pooja Hegde");
  assert.equal(cand.experienceYears, 4);

  const resumes = repo.listResumesByCandidateId(cand.id);
  assert.equal(resumes.length, 0);

  const stages = repo.listRecruitmentStages(cand.id);
  assert.equal(stages.length, 1);
  assert.equal(stages[0].stage, "screening");
});

// 6. Chatbot Phone-Only Job Lead Ingests Correctly
test("Chatbot Handler - Ingests Phone-Only Jobs Lead with Resume", async () => {
  const repo = new InMemoryTalentRepository();
  const talentIntake = createTalentIntake({ repository: repo });
  const { app, getLastIntakePromise } = createTestApp({ talentIntake });

  const pdfBuffer = Buffer.from("%PDF-1.4\nChatbot Applicant Resume\n%%EOF");

  const res = await request(app)
    .post("/api/submit-lead")
    .field("topic", "Jobs")
    .field("query", "Full Stack Engineer")
    .field("name", "Kiran Kumar")
    .field("contact", "+91 98765 43212") // phone in contact, email is empty
    .attach("resume", pdfBuffer, "kiran_resume.pdf")
    .expect(200);

  assert.equal(res.body.ok, true);
  await getLastIntakePromise();

  const cand = repo.findCandidateByEmailOrPhone({ phone: "9876543212" });
  assert.ok(cand);
  assert.equal(cand.name, "Kiran Kumar");
  assert.equal(cand.normalizedPhone, "+919876543212");
  assert.equal(cand.normalizedEmail, "");

  const resumes = repo.listResumesByCandidateId(cand.id);
  assert.equal(resumes.length, 1);
  assert.equal(resumes[0].originalFilename, "kiran_resume.pdf");
});

// 7. Resources and Projects Leads Never Trigger Intake
test("Chatbot Handler - Resources and Projects Leads NEVER Reach Talent Code", async () => {
  let intakeCalled = false;
  const talentIntake = {
    ingestJobsLead: async () => {
      intakeCalled = true;
    },
  };
  const { app } = createTestApp({ talentIntake });

  await request(app)
    .post("/api/submit-lead")
    .field("topic", "Resources")
    .field("query", "AI - Developer")
    .field("name", "Client A")
    .field("contact", "client.a@example.com")
    .expect(200);

  await request(app)
    .post("/api/submit-lead")
    .field("topic", "Projects")
    .field("query", "Modernisation of core enterprise web application")
    .field("name", "Client B")
    .field("contact", "client.b@example.com")
    .expect(200);

  assert.equal(intakeCalled, false, "Talent intake must NEVER be called for Resources or Projects leads.");
});

// 8. Intake Failure / Exception Does Not Affect HTTP Response
test("Intake Resilience - Exception in Intake Hook Does Not Break Lead Submission", async () => {
  const faultyIntake = {
    ingestJobsLead: async () => {
      throw new Error("Simulated database failure during intake");
    },
  };
  const { app, getLastIntakePromise } = createTestApp({ talentIntake: faultyIntake });

  const res = await request(app)
    .post("/api/apply")
    .field("name", "Resilient Applicant")
    .field("email", "resilient@example.com")
    .field("role", "DevOps Engineer")
    .expect(200);

  assert.equal(res.body.ok, true);
  // Wait for the background promise to reject and be caught
  await getLastIntakePromise();
});

// 9. RTF Upload Marked as "Review Required" with Extraction History
test("Intake - RTF Format Detected as Review Required", async () => {
  const repo = new InMemoryTalentRepository();
  const talentIntake = createTalentIntake({ repository: repo });
  const { app, getLastIntakePromise } = createTestApp({ talentIntake });

  // RTF file with .doc extension (multer allows .doc if magic looks valid per fileLooksValid)
  const rtfBuffer = Buffer.from("{\\rtf1\\ansi\\deff0 Rich Text Resume Content}");

  const res = await request(app)
    .post("/api/apply")
    .field("name", "Meera Nair")
    .field("email", "meera.nair@example.com")
    .field("role", "UI Designer")
    .attach("resume", rtfBuffer, "meera_cv.doc")
    .expect(200);

  assert.equal(res.body.ok, true);
  await getLastIntakePromise();

  const cand = repo.findCandidateByEmailOrPhone({ email: "meera.nair@example.com" });
  assert.ok(cand);
  const resumes = repo.listResumesByCandidateId(cand.id);
  assert.equal(resumes.length, 1);
  assert.equal(resumes[0].mimeType, "application/rtf");
  assert.equal(resumes[0].processingStatus, "Review Required");
  assert.equal(resumes[0].extractionHistory.length, 1);
  assert.equal(resumes[0].extractionHistory[0].status, "review_required");
});

// 10. Duplicate SHA-256 for Same Candidate -> No Second Resume Row, Audit Logged
test("Intake Deduplication - Same Candidate with Duplicate Resume SHA-256", async () => {
  const repo = new InMemoryTalentRepository();
  const talentIntake = createTalentIntake({ repository: repo });
  const { app, getLastIntakePromise } = createTestApp({ talentIntake });

  const resumeBuf = Buffer.from("%PDF-1.4\nSame Resume Content For Candidate\n%%EOF");

  // First application
  await request(app)
    .post("/api/apply")
    .field("name", "Arun Varma")
    .field("email", "arun.varma@example.com")
    .field("phone", "9876543213")
    .field("role", "Security Analyst")
    .attach("resume", resumeBuf, "arun_cv.pdf")
    .expect(200);

  await getLastIntakePromise();

  const cand = repo.findCandidateByEmailOrPhone({ email: "arun.varma@example.com" });
  assert.ok(cand);
  assert.equal(repo.listResumesByCandidateId(cand.id).length, 1);

  // Second application with identical resume
  await request(app)
    .post("/api/apply")
    .field("name", "Arun Varma Updated")
    .field("email", "arun.varma@example.com")
    .field("phone", "9876543213")
    .field("role", "Security Analyst Senior")
    .attach("resume", resumeBuf, "arun_cv_v2.pdf")
    .expect(200);

  await getLastIntakePromise();

  // Still only 1 resume row
  assert.equal(repo.listResumesByCandidateId(cand.id).length, 1);

  // Audit entry 'duplicate_resume_ignored' must be logged
  const auditEntries = repo.listAuditEntries({ entityType: "Resume" });
  const dupEntry = auditEntries.find((a) => a.action === "duplicate_resume_ignored");
  assert.ok(dupEntry, "duplicate_resume_ignored audit entry must exist");
  assert.equal(dupEntry.changes.candidateId, cand.id);
});

// 11. Duplicate SHA-256 for Different Candidate -> No Merge, Audit Logged
test("Intake Deduplication - Different Candidate with Duplicate Resume SHA-256", async () => {
  const repo = new InMemoryTalentRepository();
  const talentIntake = createTalentIntake({ repository: repo });
  const { app, getLastIntakePromise } = createTestApp({ talentIntake });

  const sharedResumeBuf = Buffer.from("%PDF-1.4\nShared Template Resume Content\n%%EOF");

  // Candidate 1 applies
  await request(app)
    .post("/api/apply")
    .field("name", "Candidate One")
    .field("email", "cand1@example.com")
    .field("phone", "9876543214")
    .field("role", "Consultant")
    .attach("resume", sharedResumeBuf, "template_cv.pdf")
    .expect(200);

  await getLastIntakePromise();

  // Candidate 2 applies with identical resume hash
  await request(app)
    .post("/api/apply")
    .field("name", "Candidate Two")
    .field("email", "cand2@example.com")
    .field("phone", "9876543215")
    .field("role", "Consultant")
    .attach("resume", sharedResumeBuf, "template_cv.pdf")
    .expect(200);

  await getLastIntakePromise();

  const c1 = repo.findCandidateByEmailOrPhone({ email: "cand1@example.com" });
  const c2 = repo.findCandidateByEmailOrPhone({ email: "cand2@example.com" });
  assert.ok(c1, "Candidate 1 must exist");
  assert.ok(c2, "Candidate 2 must exist");
  assert.notEqual(c1.id, c2.id, "Candidates with identical resume hashes MUST NOT be merged.");

  // Audit entry 'duplicate_hash_different_candidate' must be logged
  const auditEntries = repo.listAuditEntries({ entityType: "Resume" });
  const dupEntry = auditEntries.find((a) => a.action === "duplicate_hash_different_candidate");
  assert.ok(dupEntry, "duplicate_hash_different_candidate audit entry must exist");
  assert.equal(dupEntry.changes.existingCandidateId, c1.id);
  assert.equal(dupEntry.changes.incomingCandidateId, c2.id);
});

// 12. Conflict Result Handled Gracefully
test("Intake - Handles Candidate Conflict Gracefully Without Breaking Request", async () => {
  const repo = new InMemoryTalentRepository();
  // Pre-seed two candidates
  const cAlpha = repo.createCandidate({ name: "Alpha", email: "alpha.test@example.com", phone: "9876543221" });
  const cBeta = repo.createCandidate({ name: "Beta", email: "beta.test@example.com", phone: "9876543222" });

  const talentIntake = createTalentIntake({ repository: repo });
  const { app, getLastIntakePromise } = createTestApp({ talentIntake });

  // Conflicted intake: Alpha's email with Beta's phone
  const res = await request(app)
    .post("/api/apply")
    .field("name", "Conflicted Person")
    .field("email", "alpha.test@example.com")
    .field("phone", "9876543222")
    .field("role", "Architect")
    .expect(200);

  assert.equal(res.body.ok, true);
  await getLastIntakePromise();

  // Audit log records intake_conflict
  const auditEntries = repo.listAuditEntries({ entityType: "Candidate" });
  const conflictEntry = auditEntries.find((a) => a.action === "intake_conflict");
  assert.ok(conflictEntry, "intake_conflict audit entry must exist");
  assert.deepEqual(conflictEntry.changes.conflictCandidateIds.sort(), [cAlpha.id, cBeta.id].sort());
});

// 13. Direct Unit Test: Skipped Intake When Contact Is Invalid
test("Intake Unit - Skips Intake When Neither Email Nor Phone Is Valid", async () => {
  const repo = new InMemoryTalentRepository();
  const talentIntake = createTalentIntake({ repository: repo });

  const record = {
    id: crypto.randomUUID(),
    topic: "Jobs",
    name: "No Contact Applicant",
    email: "not-an-email",
    phone: "12345", // invalid phone digits
    contact: "12345",
  };

  const result = await talentIntake.ingestJobsLead(record, null);
  assert.equal(result.status, "skipped_no_contact");
  assert.equal(repo.listCandidates().length, 0);

  const auditEntries = repo.listAuditEntries({ entityType: "Candidate" });
  const skipEntry = auditEntries.find((a) => a.action === "intake_skipped_no_contact");
  assert.ok(skipEntry);
});

// 14. End-to-End Test: Real Server on Random Port with Temp SQLite DB using Native Fetch and FormData
test("End-to-End - App on Random Port with Temp SQLite DB, Native fetch and FormData", async () => {
  const realDb = path.join(__dirname, "..", "..", "data", "talent", "talent.sqlite");
  const realDbBefore = snapshotFile(realDb);
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "fsds-talent-e2e-"));
  const dbPath = path.join(tempDir, "talent_e2e.sqlite");
  const leadsDir = path.join(tempDir, "leads");
  fs.mkdirSync(leadsDir, { recursive: true });

  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  runMigrations(db);
  const sqliteRepo = new SqliteTalentRepository(db);

  const talentIntake = createTalentIntake({
    repository: sqliteRepo,
    leadsDir,
  });

  const { app, getLastIntakePromise } = createTestApp({ talentIntake });

  // Start real HTTP server on random OS port (port 0)
  const server = app.listen(0);
  const port = server.address().port;

  try {
    const pdfBytes = Buffer.from("%PDF-1.4\nE2E Test Resume\n%%EOF");
    const formData = new FormData();
    formData.append("name", "Deepa Malik");
    formData.append("email", "deepa.malik@example.com");
    formData.append("phone", "9876543219");
    formData.append("role", "Cloud Architect");
    formData.append("experience", "8 years");
    formData.append("resume", new Blob([pdfBytes], { type: "application/pdf" }), "deepa_resume.pdf");

    const response = await fetch(`http://127.0.0.1:${port}/api/apply`, {
      method: "POST",
      body: formData,
    });

    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.ok, true);

    // Await background intake
    await getLastIntakePromise();

    // Verify candidate and resume exist in SQLite DB
    const candidates = sqliteRepo.listCandidates({ email: "deepa.malik@example.com" });
    assert.equal(candidates.length, 1);
    assert.equal(candidates[0].name, "Deepa Malik");
    assert.equal(candidates[0].normalizedPhone, "+919876543219");
    assert.equal(candidates[0].experienceYears, 8);

    const resumes = sqliteRepo.listResumesByCandidateId(candidates[0].id);
    assert.equal(resumes.length, 1);
    assert.equal(resumes[0].originalFilename, "deepa_resume.pdf");
    assert.equal(resumes[0].processingStatus, "Uploaded");
    assert.equal(resumes[0].fileSizeBytes, pdfBytes.length);

    // Verify the workspace database was completely untouched (it may already exist on this machine)
    assertSameSnapshot(assert, realDbBefore, snapshotFile(realDb), "data/talent/talent.sqlite");
  } finally {
    server.close();
    db.close();
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      /* ignore temp cleanup error */
    }
  }
});

// 15. Ingest the Same Lead Twice Gives One Application (Idempotent Lead Ingestion)
test("Intake Idempotency - Ingesting the Same Lead Twice Creates Only One Application", async () => {
  const repo = new InMemoryTalentRepository();
  const talentIntake = createTalentIntake({ repository: repo });

  const record = {
    id: "lead-duplicate-test-1",
    topic: "Jobs",
    name: "Sunil Gavaskar",
    email: "sunil.g@example.com",
    phone: "9876543240",
    query: "Opening Batsman / Analytics Lead",
    source: "careers",
    receivedAt: "2026-11-23T14:00:00.000Z",
  };

  const resumeFile = {
    buffer: Buffer.from("%PDF-1.4\nSunil Resume Content\n%%EOF"),
    originalname: "sunil_cv.pdf",
    stored: "lead-duplicate-test-1_0.pdf",
  };

  // First ingestion
  const res1 = await talentIntake.ingestJobsLead(record, resumeFile);
  assert.equal(res1.status, "ok");
  assert.ok(res1.application);

  // Second ingestion with identical lead id
  const res2 = await talentIntake.ingestJobsLead(record, resumeFile);
  assert.equal(res2.status, "already_processed");
  assert.equal(res2.leadId, record.id);

  // Candidate must have exactly 1 application
  const apps = repo.listApplicationsByCandidateId(res1.candidate.id);
  assert.equal(apps.length, 1);
  assert.equal(apps[0].id, res1.application.id);
});

// 16. Same Candidate, Two Different Roles Gives Two Applications and One Resume Row
test("Intake Deduplication - Same Candidate Two Different Roles Gives Two Applications and One Resume Row", async () => {
  const repo = new InMemoryTalentRepository();
  const talentIntake = createTalentIntake({ repository: repo });

  const resumeBuffer = Buffer.from("%PDF-1.4\nShared Single Resume Across Applications\n%%EOF");

  // Application 1: Role A
  const lead1 = {
    id: "lead-role-a",
    topic: "Jobs",
    name: "Pravin Tambe",
    email: "pravin.tambe@example.com",
    phone: "9876543241",
    query: "Spin Bowling Coach",
    source: "careers",
    receivedAt: "2026-11-23T14:10:00.000Z",
  };
  const resume1 = {
    buffer: resumeBuffer,
    originalname: "pravin_cv.pdf",
    stored: "lead-role-a_0.pdf",
  };

  const res1 = await talentIntake.ingestJobsLead(lead1, resume1);
  assert.equal(res1.status, "ok");
  const candidateId = res1.candidate.id;

  // Application 2: Role B with identical resume content
  const lead2 = {
    id: "lead-role-b",
    topic: "Jobs",
    name: "Pravin Tambe",
    email: "pravin.tambe@example.com",
    phone: "9876543241",
    query: "Performance Analyst",
    source: "chatbot",
    receivedAt: "2026-11-23T14:20:00.000Z",
  };
  const resume2 = {
    buffer: resumeBuffer,
    originalname: "pravin_cv.pdf",
    stored: "lead-role-b_0.pdf",
  };

  const res2 = await talentIntake.ingestJobsLead(lead2, resume2);
  assert.equal(res2.status, "ok");
  assert.equal(res2.candidate.id, candidateId);

  // Verify: Candidate has 2 applications and 1 resume row
  const apps = repo.listApplicationsByCandidateId(candidateId);
  assert.equal(apps.length, 2);
  const roles = apps.map((a) => a.roleText).sort();
  assert.deepEqual(roles, ["Performance Analyst", "Spin Bowling Coach"]);

  const resumes = repo.listResumesByCandidateId(candidateId);
  assert.equal(resumes.length, 1, "Candidate must only have 1 resume row when resume file is identical");
});

test("Intake Concurrency - 20 Overlapping Intakes All Settle and Pending Set Ends Empty", async () => {
  const repo = new InMemoryTalentRepository();
  let activeCount = 0;
  let maxConcurrent = 0;
  let completedCount = 0;

  // Mock slow intake that introduces asynchronous delay
  const slowTalentIntake = {
    async ingestJobsLead(lead, resumePayload) {
      activeCount++;
      if (activeCount > maxConcurrent) maxConcurrent = activeCount;
      // Staggered asynchronous delay
      await new Promise((resolve) => setTimeout(resolve, 10 + Math.random() * 20));
      const res = await repo.saveIntakeApplication({
        candidate: {
          name: lead.name,
          email: lead.email,
          phone: lead.phone,
        },
        application: {
          leadId: lead.id,
          source: lead.source || "careers",
          roleText: lead.query,
          appliedAt: lead.receivedAt || new Date().toISOString(),
        },
        resume: null,
      }, "test_actor");
      activeCount--;
      completedCount++;
      return res;
    },
  };

  const CANDIDATE_NAMES = [
    "Aarav Sharma", "Aditi Patel", "Alok Kumar", "Ananya Singh",
    "Deepak Verma", "Divya Nair", "Gaurav Joshi", "Isha Gupta",
    "Karan Mehta", "Kavita Rao", "Manish Tiwari", "Neha Kapoor",
    "Pooja Reddy", "Pranav Deshmukh", "Rahul Chopra", "Ritu Saxena",
    "Sanjay Mishra", "Sneha Kulkarni", "Vikram Malhotra", "Zoya Khan"
  ];

  const appInstance = createTestApp({ talentIntake: slowTalentIntake });
  const { app, waitForIntakes, getPendingIntakesCount } = appInstance;

  // Fire 20 concurrent HTTP requests to /api/apply
  const requests = Array.from({ length: 20 }, (_, i) => {
    return request(app)
      .post("/api/apply")
      .field("name", CANDIDATE_NAMES[i])
      .field("email", `cand${i}@example.com`)
      .field("role", "Software Engineer")
      .field("interest", "Engineering")
      .field("notes", "Experienced");
  });

  // All 20 HTTP requests succeed immediately (HTTP 200)
  const responses = await Promise.all(requests);
  for (const res of responses) {
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
  }

  // Pending set should be tracking active background intake tasks
  assert.ok(getPendingIntakesCount() > 0, "Pending intakes Set must track active intake promises");

  // Wait for all 20 intakes to settle
  await waitForIntakes();

  // All 20 intakes must be completed and pending Set must be empty
  assert.equal(completedCount, 20, "All 20 intake operations must complete");
  assert.equal(getPendingIntakesCount(), 0, "Pending intakes Set must end completely empty");
  assert.ok(maxConcurrent > 1, "Intakes must have overlapped concurrently");
});

