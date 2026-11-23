const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");
const { runMigrations } = require("../../server/talent/db/migrator");
const { SqliteTalentRepository } = require("../../server/talent/repository/sqliteTalentRepository");

const statusScriptPath = path.join(__dirname, "..", "..", "scripts", "talent-status.js");

test("Status Script - Does Not Create Database When None Exists", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent_status_no_db_"));
  const nonExistentDb = path.join(tempDir, "talent.sqlite");

  try {
    const output = execFileSync(process.execPath, [statusScriptPath], {
      env: { ...process.env, TALENT_DB_PATH: nonExistentDb },
      encoding: "utf8",
    });

    assert.match(output, /Talent database does not exist at:/);
    assert.equal(fs.existsSync(nonExistentDb), false, "Script must never create a database file when none exists");
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("Status Script - Prints Row Counts and Resume Statuses for Temp Database", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent_status_real_db_"));
  const dbPath = path.join(tempDir, "talent.sqlite");

  try {
    const db = new DatabaseSync(dbPath);
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA foreign_keys = ON;");
    runMigrations(db);

    const repo = new SqliteTalentRepository(db);

    // Seed candidate
    const cand = repo.createCandidate({
      name: "Private Applicant Name",
      email: "private.person@example.com",
      phone: "9876543299",
    });

    // Seed resume
    repo.createResume({
      candidateId: cand.id,
      originalFilename: "private_resume.pdf",
      safeFilename: "safe_resume.pdf",
      storagePath: "leads/safe_resume.pdf",
      mimeType: "application/pdf",
      fileSizeBytes: 15000,
      sha256: "a".repeat(64),
      processingStatus: "Uploaded",
    });

    // Seed application
    repo.createApplication({
      candidateId: cand.id,
      leadId: "lead-status-test",
      source: "careers",
      roleText: "Staff Security Architect",
    });

    db.close();

    const output = execFileSync(process.execPath, [statusScriptPath], {
      env: { ...process.env, TALENT_DB_PATH: dbPath },
      encoding: "utf8",
    });

    // Must print row counts
    assert.match(output, /candidates: 1/);
    assert.match(output, /resumes: 1/);
    assert.match(output, /applications: 1/);
    assert.match(output, /Uploaded: 1/);

    // Must NEVER print any personal data
    assert.equal(output.includes("Private Applicant Name"), false);
    assert.equal(output.includes("private.person@example.com"), false);
    assert.equal(output.includes("9876543299"), false);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
