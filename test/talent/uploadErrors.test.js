"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { DatabaseSync } = require("node:sqlite");
const request = require("supertest");

const { createApp } = require("../../server/app");
const { runMigrations } = require("../../server/talent/db/migrator");
const { SqliteTalentRepository } = require("../../server/talent/repository/sqliteTalentRepository");

const KEY = "test-talent-admin-key-24plus-chars";

function makeUploadApp({ extractorQueue = null, repoOverride = null } = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "upload-err-test-"));
  const db = new DatabaseSync(path.join(tmpDir, "talent.db"));
  runMigrations(db);
  const repo = repoOverride || new SqliteTalentRepository(db);

  const { app } = createApp({
    config: {
      NODE_ENV: "test",
      ALLOWED_ORIGINS: "*",
      ADMIN_KEY: "",
      TALENT_ADMIN_ENABLED: true,
      TALENT_ADMIN_KEY: KEY,
    },
    mailer: null,
    validateLead: () => [],
    leadsDir: path.join(tmpDir, "leads"),
    talentAdmin: {
      repo,
      managedDir: path.join(tmpDir, "managed"),
      extractorQueue,
    },
  });

  const cleanup = () => {
    try { repo.close(); } catch { /* ignore */ }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  };
  return { app, repo, cleanup };
}

test("Upload errors - All 8 reason codes and privacy-safe audit entries", async () => {
  // 1. too_large
  const c1 = makeUploadApp();
  try {
    const big = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(5 * 1024 * 1024 + 50)]);
    const r = await request(c1.app)
      .post("/api/admin/talent/upload")
      .set("Authorization", `Bearer ${KEY}`)
      .attach("resume", big, "secret_name.pdf");
    assert.equal(r.status, 413);
    assert.equal(r.body.reasonCode, "too_large");

    // 2. empty_file
    const rEmpty = await request(c1.app)
      .post("/api/admin/talent/upload")
      .set("Authorization", `Bearer ${KEY}`)
      .attach("resume", Buffer.alloc(0), "secret_empty.pdf");
    assert.equal(rEmpty.status, 400);
    assert.equal(rEmpty.body.reasonCode, "empty_file");

    // 3. unsupported_type
    const rType = await request(c1.app)
      .post("/api/admin/talent/upload")
      .set("Authorization", `Bearer ${KEY}`)
      .attach("resume", Buffer.from("hello world"), "notes.txt");
    assert.equal(rType.status, 400);
    assert.equal(rType.body.reasonCode, "unsupported_type");

    // 4. wrong_signature
    const rSig = await request(c1.app)
      .post("/api/admin/talent/upload")
      .set("Authorization", `Bearer ${KEY}`)
      .attach("resume", Buffer.from("MZ\x90\x00\x03\x00\x00\x00"), "renamed_exe.pdf");
    assert.equal(rSig.status, 400);
    assert.equal(rSig.body.reasonCode, "wrong_signature");

    // Verify audit log recorded reasonCode only and NEVER file names
    const audit = c1.repo.listAuditLogs({ limit: 20 });
    const rejected = audit.filter((a) => a.action === "upload_rejected");
    assert.equal(rejected.length, 4);
    assert.deepEqual(
      rejected.map((a) => a.changes.reasonCode).sort(),
      ["empty_file", "too_large", "unsupported_type", "wrong_signature"]
    );
    const auditStr = JSON.stringify(audit);
    assert.equal(auditStr.includes("secret_name.pdf"), false);
    assert.equal(auditStr.includes("renamed_exe.pdf"), false);
  } finally {
    c1.cleanup();
  }

  // 5. unreadable_or_protected
  const cProt = makeUploadApp({
    extractorQueue: { runTask: async () => ({ status: "Review Required", reason: "password protected", text: "" }) },
  });
  try {
    const r = await request(cProt.app)
      .post("/api/admin/talent/upload")
      .set("Authorization", `Bearer ${KEY}`)
      .attach("resume", Buffer.from("%PDF-1.4\n%%EOF"), "protected.pdf");
    assert.equal(r.status, 422);
    assert.equal(r.body.reasonCode, "unreadable_or_protected");
  } finally {
    cProt.cleanup();
  }

  // 6. extraction_failed
  const cFail = makeUploadApp({
    extractorQueue: { runTask: async () => ({ status: "Failed", reason: "timeout", text: "" }) },
  });
  try {
    const r = await request(cFail.app)
      .post("/api/admin/talent/upload")
      .set("Authorization", `Bearer ${KEY}`)
      .attach("resume", Buffer.from("%PDF-1.4\n%%EOF"), "timeout.pdf");
    assert.equal(r.status, 422);
    assert.equal(r.body.reasonCode, "extraction_failed");
  } finally {
    cFail.cleanup();
  }

  // 7. no text found (scanned PDF): accepted and flagged for manual review, no longer refused
  const cEmptyTxt = makeUploadApp({
    extractorQueue: { runTask: async () => ({ status: "Review Required", reason: "needs OCR", text: "   " }) },
  });
  try {
    const r = await request(cEmptyTxt.app)
      .post("/api/admin/talent/upload")
      .set("Authorization", `Bearer ${KEY}`)
      .attach("resume", Buffer.from("%PDF-1.4\n%%EOF"), "scanned.pdf");
    assert.equal(r.status, 201);
    assert.equal(r.body.resumeStatus, "Review Required");
    assert.equal(r.body.flag, "Needs manual review (no text found)");
  } finally {
    cEmptyTxt.cleanup();
  }

  // 8. server_error
  const cSrv = makeUploadApp({
    extractorQueue: { runTask: async () => { throw new Error("Simulated internal path C:\\secret\\file.pdf"); } },
  });
  try {
    const r = await request(cSrv.app)
      .post("/api/admin/talent/upload")
      .set("Authorization", `Bearer ${KEY}`)
      .attach("resume", Buffer.from("%PDF-1.4\n%%EOF"), "crash.pdf");
    assert.equal(r.status, 500);
    assert.equal(r.body.reasonCode, "server_error");
    assert.equal(JSON.stringify(r.body).includes("C:\\secret"), false);
  } finally {
    cSrv.cleanup();
  }
});

test("Duplicate uploads - (a) same file twice and (b) different file with same email or phone", async () => {
  let callIndex = 0;
  const extractedTexts = [
    "Python developer with 5 years experience. Email: dup.person@example.com Phone: +91 9876543210",
    "Java developer with 2 years experience. Email: dup.person@example.com",
    "Go developer with 3 years experience. Phone: +91 9876543210",
  ];
  const ctx = makeUploadApp({
    extractorQueue: {
      runTask: async () => ({
        status: "Completed",
        text: extractedTexts[callIndex++],
      }),
    },
  });

  try {
    const fileA = Buffer.from("%PDF-1.4\nResume A content\n%%EOF");
    const fileB = Buffer.from("%PDF-1.4\nResume B different bytes same email\n%%EOF");
    const fileC = Buffer.from("%PDF-1.4\nResume C different bytes same phone\n%%EOF");

    // Initial upload succeeds
    const r1 = await request(ctx.app)
      .post("/api/admin/talent/upload")
      .set("Authorization", `Bearer ${KEY}`)
      .attach("resume", fileA, "a.pdf");
    assert.equal(r1.status, 201);
    const firstCandId = r1.body.candidateId;
    const firstPseudonym = r1.body.pseudonym;

    // (a) Same file uploaded twice -> 409 duplicate_file, no overwrite, audit logged
    const rDupFile = await request(ctx.app)
      .post("/api/admin/talent/upload")
      .set("Authorization", `Bearer ${KEY}`)
      .attach("resume", fileA, "a-copy.pdf");
    assert.equal(rDupFile.status, 409);
    assert.equal(rDupFile.body.ok, false);
    assert.equal(rDupFile.body.reasonCode, "duplicate_file");
    assert.equal(rDupFile.body.candidateId, firstCandId);
    assert.equal(rDupFile.body.pseudonym, firstPseudonym);
    assert.ok(rDupFile.body.error.includes(firstPseudonym));

    // (b1) Different file with same email -> 409 duplicate_contact, no merge/overwrite
    const rDupEmail = await request(ctx.app)
      .post("/api/admin/talent/upload")
      .set("Authorization", `Bearer ${KEY}`)
      .attach("resume", fileB, "b.pdf");
    assert.equal(rDupEmail.status, 409);
    assert.equal(rDupEmail.body.ok, false);
    assert.equal(rDupEmail.body.reasonCode, "duplicate_contact");
    assert.equal(rDupEmail.body.candidateId, firstCandId);
    assert.equal(rDupEmail.body.pseudonym, firstPseudonym);

    // (b2) Different file with same phone -> 409 duplicate_contact, no merge/overwrite
    const rDupPhone = await request(ctx.app)
      .post("/api/admin/talent/upload")
      .set("Authorization", `Bearer ${KEY}`)
      .attach("resume", fileC, "c.pdf");
    assert.equal(rDupPhone.status, 409);
    assert.equal(rDupPhone.body.ok, false);
    assert.equal(rDupPhone.body.reasonCode, "duplicate_contact");
    assert.equal(rDupPhone.body.candidateId, firstCandId);
    assert.equal(rDupPhone.body.pseudonym, firstPseudonym);

    // Verify existing candidate still has only 1 resume and original skills (not overwritten)
    const resumes = ctx.repo.listResumesByCandidateId(firstCandId);
    assert.equal(resumes.length, 1);

    // Verify audit log recorded duplicate_file and duplicate_contact with reasonCode only
    const audits = ctx.repo.listAuditEntries({ limit: 20 });
    const rejected = audits.filter((a) => a.action === "upload_rejected");
    assert.equal(rejected.length, 3);
    assert.deepEqual(
      rejected.map((a) => a.changes.reasonCode).sort(),
      ["duplicate_contact", "duplicate_contact", "duplicate_file"]
    );
  } finally {
    ctx.cleanup();
  }
});

test("TALENT_DB_PATH - custom path is honored by config.js", () => {
  const prev = process.env.TALENT_DB_PATH;
  const configPath = require.resolve("../../config");
  delete require.cache[configPath];
  try {
    process.env.TALENT_DB_PATH = "data/admin-test/talent.sqlite";
    const cfg = require("../../config");
    assert.equal(cfg.TALENT_DB_PATH, path.resolve(path.dirname(configPath), "data/admin-test/talent.sqlite"));
  } finally {
    delete require.cache[configPath];
    if (prev === undefined) delete process.env.TALENT_DB_PATH;
    else process.env.TALENT_DB_PATH = prev;
  }
});
