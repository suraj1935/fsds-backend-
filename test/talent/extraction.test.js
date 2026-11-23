const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { DatabaseSync } = require("node:sqlite");

const {
  cleanText,
  MAX_EXTRACTED_CHARS,
  TRUNCATE_SUFFIX,
  checkFileExists,
  checkDocxZip,
  extractResumeText,
  ExtractorQueue,
} = require("../../server/talent/extraction");
const { SqliteTalentRepository } = require("../../server/talent/repository/sqliteTalentRepository");
const { InMemoryTalentRepository } = require("../../server/talent/repository/inMemoryTalentRepository");
const { runMigrations } = require("../../server/talent/db/migrator");
const { runPendingExtraction, parseArgs } = require("../../scripts/talent-extract-pending");
const fixtures = require("../fixtures/fixtureGenerator");

// 1. Text Cleaner Unit Tests
test("Text Cleaner - Normalizes NFC, Strips NUL/Controls, Preserves Tab and Newline", () => {
  // \x00 (NUL), \x08 (backspace), \x0C (form feed), \u0085 (next line control)
  // Preserves \t (0x09) and \n (0x0A)
  const input = "Name:\tPriya Sharma\x00\x08\nRole:\tCloud Architect\x0C\r\nSummary:\tExperienced.\u0085";
  const output = cleanText(input);

  assert.ok(!output.includes("\x00"), "NUL character must be removed");
  assert.ok(!output.includes("\x08"), "Control characters must be removed");
  assert.ok(!output.includes("\x0C"), "Form feed must be removed");
  assert.ok(output.includes("\t"), "Tab character must be preserved");
  assert.ok(output.includes("\n"), "Newline character must be preserved");
  assert.ok(output.includes("Priya Sharma"));
});

test("Text Cleaner - Collapses Excessive Spaces and Repeated Blank Lines", () => {
  const input = "Heading   with     multiple    spaces\n\n\n\n\nBody line 1\n\n\n\nBody line 2";
  const output = cleanText(input);

  assert.equal(
    output,
    "Heading with multiple spaces\n\nBody line 1\n\nBody line 2"
  );
});

test("Text Cleaner - Caps Stored Text at 200,000 Characters with [truncated]", () => {
  const longText = "A".repeat(250_000);
  const output = cleanText(longText);

  assert.equal(output.length, MAX_EXTRACTED_CHARS + TRUNCATE_SUFFIX.length);
  assert.ok(output.endsWith("[truncated]"));
});

// 2. Safety Checks Unit Tests
test("Safety Checks - checkFileExists Identifies Missing and Empty Files", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "safety-check-"));
  const emptyFile = path.join(tempDir, "empty.txt");
  fs.writeFileSync(emptyFile, "");

  const missingFile = path.join(tempDir, "does_not_exist.txt");
  const validFile = path.join(tempDir, "valid.txt");
  fs.writeFileSync(validFile, "Hello World");

  assert.equal(checkFileExists(emptyFile).ok, false);
  assert.equal(checkFileExists(emptyFile).error, "file_empty");

  assert.equal(checkFileExists(missingFile).ok, false);
  assert.equal(checkFileExists(missingFile).error, "file_not_found");

  assert.equal(checkFileExists(validFile).ok, true);

  fs.rmSync(tempDir, { recursive: true, force: true });
});

test("Safety Checks - checkDocxZip Rejects Zip Bombs and Corrupt Archives", () => {
  // Zip bomb with > 500 entries
  const zipBombBuf = fixtures.createZipBombDocx();
  const bombCheck = checkDocxZip(zipBombBuf);
  assert.equal(bombCheck.ok, false);
  assert.equal(bombCheck.error, "zip_bomb");
  assert.ok(bombCheck.reason.includes("500"));

  // Corrupt DOCX
  const corruptBuf = fixtures.createCorruptDocx();
  const corruptCheck = checkDocxZip(corruptBuf);
  assert.equal(corruptCheck.ok, false);
  assert.equal(corruptCheck.error, "corrupt_zip");

  // Normal DOCX passes
  const normalDocx = fixtures.createNormalDocx();
  const normalCheck = checkDocxZip(normalDocx);
  assert.equal(normalCheck.ok, true);
  assert.ok(normalCheck.entryCount <= 500);
});

// 3. Worker Timeout and Queue Isolation
test("ExtractorQueue - Hard Timeout Terminates Worker Cleanly", async () => {
  const queue = new ExtractorQueue({ timeoutMs: 100 }); // Fast timeout for test
  const outcome = await queue.runTask({
    filePath: "mock.pdf",
    simulateHang: true, // Prompts worker to intentionally not reply
  });

  assert.equal(outcome.ok, false);
  assert.equal(outcome.status, "Failed");
  assert.equal(outcome.error, "timeout");
  assert.equal(outcome.errorClass, "TimeoutError");
});

// 4. End-to-End Extraction Pipeline with Repository
test("Extraction Pipeline - Normal PDF Extracted Successfully with History and Audit", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-extract-pdf-"));
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  runMigrations(db);
  const repo = new SqliteTalentRepository(db);

  const cand = repo.createCandidate({ name: "Aarav Sharma", email: "aarav@example.com" });
  const pdfPath = path.join(tempDir, "aarav_resume.pdf");
  fs.writeFileSync(pdfPath, fixtures.createNormalPdf());

  const resume = repo.createResume({
    candidateId: cand.id,
    originalFilename: "aarav_resume.pdf",
    safeFilename: "aarav_resume.pdf",
    storagePath: pdfPath,
    mimeType: "application/pdf",
    fileSizeBytes: fs.statSync(pdfPath).size,
    sha256: "a".repeat(64),
    processingStatus: "Uploaded",
  });

  const res = await extractResumeText(resume.id, {
    repository: repo,
    leadsDir: tempDir,
  });

  assert.equal(res.status, "Extracted");

  // Verify updated resume in database
  const updated = repo.getResumeById(resume.id);
  assert.equal(updated.processingStatus, "Extracted");
  assert.ok(updated.extractedText.includes("Senior Full Stack Software Engineer"));
  assert.ok(updated.extractionHistory.length >= 2);

  const history = updated.extractionHistory;
  assert.equal(history[0].from_status, "Uploaded");
  assert.equal(history[0].to_status, "Processing");
  assert.equal(history[1].from_status, "Processing");
  assert.equal(history[1].to_status, "Extracted");
  assert.equal(typeof history[1].duration_ms, "number");

  // Ensure history contains NO resume text or candidate PII
  const historyStr = JSON.stringify(history);
  assert.ok(!historyStr.includes("Aarav"));
  assert.ok(!historyStr.includes("aarav@example.com"));
  assert.ok(!historyStr.includes("Senior Full Stack Software Engineer"));

  // Verify audit log entry contains field names only, NO text or PII
  const audits = repo.listAuditEntries({ entityType: "Resume", entityId: resume.id });
  assert.ok(audits.length > 0);
  for (const entry of audits) {
    const entryStr = JSON.stringify(entry);
    assert.ok(!entryStr.includes("Aarav"));
    assert.ok(!entryStr.includes("aarav@example.com"));
    assert.ok(!entryStr.includes("Senior Full Stack Software Engineer"));
  }

  db.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test("Extraction Pipeline - Scanned PDF (<100 chars/page) Flags Review Required with needs OCR", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-extract-scanned-"));
  const repo = new InMemoryTalentRepository();

  const cand = repo.createCandidate({ name: "Kavita Rao", email: "kavita@example.com" });
  const pdfPath = path.join(tempDir, "scanned.pdf");
  fs.writeFileSync(pdfPath, fixtures.createScannedPdf());

  const resume = repo.createResume({
    candidateId: cand.id,
    originalFilename: "scanned.pdf",
    safeFilename: "scanned.pdf",
    storagePath: pdfPath,
    mimeType: "application/pdf",
    fileSizeBytes: fs.statSync(pdfPath).size,
    sha256: "b".repeat(64),
    processingStatus: "Uploaded",
  });

  const res = await extractResumeText(resume.id, {
    repository: repo,
    leadsDir: tempDir,
  });

  assert.equal(res.status, "Review Required");

  const updated = repo.getResumeById(resume.id);
  assert.equal(updated.processingStatus, "Review Required");
  assert.equal(updated.extractedText, "");
  const lastHistory = updated.extractionHistory[updated.extractionHistory.length - 1];
  assert.equal(lastHistory.reason, "needs OCR");

  fs.rmSync(tempDir, { recursive: true, force: true });
});

test("Extraction Pipeline - Encrypted PDF Flags Review Required with password protected", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-extract-enc-"));
  const repo = new InMemoryTalentRepository();

  const cand = repo.createCandidate({ name: "Rohan Varma", email: "rohan@example.com" });
  const pdfPath = path.join(tempDir, "encrypted.pdf");
  fs.writeFileSync(pdfPath, fixtures.createEncryptedPdf());

  const resume = repo.createResume({
    candidateId: cand.id,
    originalFilename: "encrypted.pdf",
    safeFilename: "encrypted.pdf",
    storagePath: pdfPath,
    mimeType: "application/pdf",
    fileSizeBytes: fs.statSync(pdfPath).size,
    sha256: "c".repeat(64),
    processingStatus: "Uploaded",
  });

  const res = await extractResumeText(resume.id, {
    repository: repo,
    leadsDir: tempDir,
  });

  assert.equal(res.status, "Review Required");
  const updated = repo.getResumeById(resume.id);
  assert.equal(updated.processingStatus, "Review Required");
  const lastHistory = updated.extractionHistory[updated.extractionHistory.length - 1];
  assert.equal(lastHistory.reason, "password protected");

  fs.rmSync(tempDir, { recursive: true, force: true });
});

test("Extraction Pipeline - Normal DOCX Extracted via Mammoth", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-extract-docx-"));
  const repo = new InMemoryTalentRepository();

  const cand = repo.createCandidate({ name: "Divya Nair", email: "divya@example.com" });
  const docxPath = path.join(tempDir, "divya_cv.docx");
  fs.writeFileSync(docxPath, fixtures.createNormalDocx());

  const resume = repo.createResume({
    candidateId: cand.id,
    originalFilename: "divya_cv.docx",
    safeFilename: "divya_cv.docx",
    storagePath: docxPath,
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    fileSizeBytes: fs.statSync(docxPath).size,
    sha256: "d".repeat(64),
    processingStatus: "Uploaded",
  });

  const res = await extractResumeText(resume.id, {
    repository: repo,
    leadsDir: tempDir,
  });

  assert.equal(res.status, "Extracted");
  const updated = repo.getResumeById(resume.id);
  assert.equal(updated.processingStatus, "Extracted");
  assert.ok(updated.extractedText.includes("Lead Full Stack Engineer"));

  fs.rmSync(tempDir, { recursive: true, force: true });
});

test("Extraction Pipeline - Corrupt and Zip Bomb DOCX Rejected as Failed", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-extract-bad-docx-"));
  const repo = new InMemoryTalentRepository();

  const cand = repo.createCandidate({ name: "Aditi Bose", email: "aditi@example.com" });

  // 1. Corrupt DOCX
  const corruptPath = path.join(tempDir, "corrupt.docx");
  fs.writeFileSync(corruptPath, fixtures.createCorruptDocx());

  const resume1 = repo.createResume({
    candidateId: cand.id,
    originalFilename: "corrupt.docx",
    safeFilename: "corrupt.docx",
    storagePath: corruptPath,
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    fileSizeBytes: fs.statSync(corruptPath).size,
    sha256: "e".repeat(64),
    processingStatus: "Uploaded",
  });

  const res1 = await extractResumeText(resume1.id, { repository: repo, leadsDir: tempDir });
  assert.equal(res1.status, "Failed");
  const updated1 = repo.getResumeById(resume1.id);
  assert.equal(updated1.processingStatus, "Failed");
  const hist1 = updated1.extractionHistory[updated1.extractionHistory.length - 1];
  assert.equal(hist1.error, "corrupt_zip");
  assert.equal(hist1.error_class, "Error");
  assert.ok(!JSON.stringify(hist1).includes("corrupt.docx"));

  // 2. Zip bomb DOCX
  const bombPath = path.join(tempDir, "bomb.docx");
  fs.writeFileSync(bombPath, fixtures.createZipBombDocx());

  const resume2 = repo.createResume({
    candidateId: cand.id,
    originalFilename: "bomb.docx",
    safeFilename: "bomb.docx",
    storagePath: bombPath,
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    fileSizeBytes: fs.statSync(bombPath).size,
    sha256: "f".repeat(64),
    processingStatus: "Uploaded",
  });

  const res2 = await extractResumeText(resume2.id, { repository: repo, leadsDir: tempDir });
  assert.equal(res2.status, "Failed");
  const updated2 = repo.getResumeById(resume2.id);
  assert.equal(updated2.processingStatus, "Failed");
  const hist2 = updated2.extractionHistory[updated2.extractionHistory.length - 1];
  assert.equal(hist2.error, "zip_bomb");
  assert.equal(hist2.error_class, "Error");
  assert.ok(!JSON.stringify(hist2).includes("bomb.docx"));

  fs.rmSync(tempDir, { recursive: true, force: true });
});

test("Extraction Pipeline - MOCKED DOC Extractor Path", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-extract-doc-"));
  const repo = new InMemoryTalentRepository();

  const cand = repo.createCandidate({ name: "Vikram Malhotra", email: "vikram@example.com" });
  const docPath = path.join(tempDir, "vikram.doc");
  fs.writeFileSync(docPath, fixtures.createMockDoc());

  const resume = repo.createResume({
    candidateId: cand.id,
    originalFilename: "vikram.doc",
    safeFilename: "vikram.doc",
    storagePath: docPath,
    mimeType: "application/msword",
    fileSizeBytes: fs.statSync(docPath).size,
    sha256: "1".repeat(64),
    processingStatus: "Uploaded",
  });

  const mockText = "Principal Distributed Systems Architect with 12 years in banking infrastructure.";

  const res = await extractResumeText(resume.id, {
    repository: repo,
    leadsDir: tempDir,
    mockDocText: mockText,
  });

  assert.equal(res.status, "Extracted");
  const updated = repo.getResumeById(resume.id);
  assert.equal(updated.processingStatus, "Extracted");
  assert.ok(updated.extractedText.includes("Principal Distributed Systems Architect"));

  fs.rmSync(tempDir, { recursive: true, force: true });
});

test("Extraction Pipeline - Real .doc File Extracted via word-extractor", async (t) => {
  const sampleDocPath = path.join(__dirname, "..", "fixtures", "sample.doc");
  if (!fs.existsSync(sampleDocPath)) {
    t.skip("sample.doc not present in test/fixtures/ (place a real .doc file to run this test)");
    return;
  }

  const repo = new InMemoryTalentRepository();
  const cand = repo.createCandidate({ name: "Real Doc Candidate", email: "realdoc@example.com" });
  const resume = repo.createResume({
    candidateId: cand.id,
    originalFilename: "sample.doc",
    safeFilename: "sample.doc",
    storagePath: sampleDocPath,
    mimeType: "application/msword",
    fileSizeBytes: fs.statSync(sampleDocPath).size,
    sha256: "9".repeat(64),
    processingStatus: "Uploaded",
  });

  const res = await extractResumeText(resume.id, {
    repository: repo,
    leadsDir: path.dirname(sampleDocPath),
  });

  assert.equal(res.status, "Extracted");
  const updated = repo.getResumeById(resume.id);
  assert.equal(updated.processingStatus, "Extracted");
  assert.ok(updated.extractedText.length > 0);
});

test("Extraction Pipeline - RTF Flags Review Required with needs manual conversion", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-extract-rtf-"));
  const repo = new InMemoryTalentRepository();

  const cand = repo.createCandidate({ name: "Suresh Raina", email: "suresh@example.com" });
  const rtfPath = path.join(tempDir, "suresh.rtf");
  fs.writeFileSync(rtfPath, fixtures.createRtf());

  const resume = repo.createResume({
    candidateId: cand.id,
    originalFilename: "suresh.rtf",
    safeFilename: "suresh.rtf",
    storagePath: rtfPath,
    mimeType: "application/rtf",
    fileSizeBytes: fs.statSync(rtfPath).size,
    sha256: "2".repeat(64),
    processingStatus: "Uploaded",
  });

  const res = await extractResumeText(resume.id, { repository: repo, leadsDir: tempDir });
  assert.equal(res.status, "Review Required");
  const updated = repo.getResumeById(resume.id);
  assert.equal(updated.processingStatus, "Review Required");
  const lastHistory = updated.extractionHistory[updated.extractionHistory.length - 1];
  assert.equal(lastHistory.reason, "needs manual conversion");

  fs.rmSync(tempDir, { recursive: true, force: true });
});

test("Extraction Pipeline - Missing File on Disk Fails Gracefully", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-extract-missing-"));
  const repo = new InMemoryTalentRepository();

  const cand = repo.createCandidate({ name: "Missing Applicant", email: "missing@example.com" });

  const resume = repo.createResume({
    candidateId: cand.id,
    originalFilename: "ghost.pdf",
    safeFilename: "ghost.pdf",
    storagePath: path.join(tempDir, "non_existent_file.pdf"),
    mimeType: "application/pdf",
    fileSizeBytes: 1024,
    sha256: "3".repeat(64),
    processingStatus: "Uploaded",
  });

  const res = await extractResumeText(resume.id, { repository: repo, leadsDir: tempDir });
  assert.equal(res.status, "Failed");
  const updated = repo.getResumeById(resume.id);
  assert.equal(updated.processingStatus, "Failed");
  const lastHistory = updated.extractionHistory[updated.extractionHistory.length - 1];
  assert.equal(lastHistory.error, "file_missing");
  assert.equal(lastHistory.error_class, "Error");
  assert.ok(!JSON.stringify(lastHistory).includes("ghost.pdf"));
  assert.ok(!JSON.stringify(lastHistory).includes("non_existent_file"));

  fs.rmSync(tempDir, { recursive: true, force: true });
});

// 5. CLI Script Tests
test("CLI Script - Does Not Create Database When None Exists", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-cli-none-"));
  const dbPath = path.join(tempDir, "non_existent.sqlite");

  const logs = [];
  const customLogger = { log: (msg) => logs.push(msg) };

  const res = await runPendingExtraction({
    dbPath,
    logger: customLogger,
  });

  assert.equal(res.databaseExists, false);
  assert.equal(fs.existsSync(dbPath), false, "CLI script must NOT create the database if none exists");
  assert.ok(logs.some((l) => l.includes("Talent database does not exist")));

  fs.rmSync(tempDir, { recursive: true, force: true });
});

test("CLI Script - Dry Run and Real Run Against Temp Database", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-cli-run-"));
  const dbPath = path.join(tempDir, "cli_test.sqlite");
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  runMigrations(db);

  const repo = new SqliteTalentRepository(db);

  // Candidate and resumes
  const cand = repo.createCandidate({ name: "CLI Applicant", email: "cli@example.com" });

  // 1. Normal PDF
  const pdfPath = path.join(tempDir, "res1.pdf");
  fs.writeFileSync(pdfPath, fixtures.createNormalPdf());
  repo.createResume({
    candidateId: cand.id,
    originalFilename: "res1.pdf",
    safeFilename: "res1.pdf",
    storagePath: pdfPath,
    mimeType: "application/pdf",
    fileSizeBytes: fs.statSync(pdfPath).size,
    sha256: "4".repeat(64),
    processingStatus: "Uploaded",
  });

  // 2. RTF (Review Required)
  const rtfPath = path.join(tempDir, "res2.rtf");
  fs.writeFileSync(rtfPath, fixtures.createRtf());
  repo.createResume({
    candidateId: cand.id,
    originalFilename: "res2.rtf",
    safeFilename: "res2.rtf",
    storagePath: rtfPath,
    mimeType: "application/rtf",
    fileSizeBytes: fs.statSync(rtfPath).size,
    sha256: "5".repeat(64),
    processingStatus: "Uploaded",
  });

  db.close();

  // Test parseArgs
  const parsed = parseArgs(["--limit=10", "--concurrency=2", "--dry-run"]);
  assert.equal(parsed.limit, 10);
  assert.equal(parsed.concurrency, 2);
  assert.equal(parsed.dryRun, true);

  const logs = [];
  const customLogger = { log: (msg) => logs.push(msg) };

  // 1. Dry run
  const dryRes = await runPendingExtraction({
    dbPath,
    leadsDir: tempDir,
    dryRun: true,
    logger: customLogger,
  });
  assert.equal(dryRes.total, 2);
  assert.equal(dryRes.dryRun, true);

  // 2. Real run
  const realRes = await runPendingExtraction({
    dbPath,
    leadsDir: tempDir,
    dryRun: false,
    logger: customLogger,
  });

  assert.equal(realRes.total, 2);
  assert.equal(realRes.extracted, 1);
  assert.equal(realRes.reviewRequired, 1);
  assert.equal(realRes.failed, 0);

  // Verify that logs do NOT contain any extracted text or candidate PII
  for (const logMsg of logs) {
    assert.ok(!logMsg.includes("Senior Full Stack Software Engineer"));
    assert.ok(!logMsg.includes("CLI Applicant"));
    assert.ok(!logMsg.includes("cli@example.com"));
  }

  fs.rmSync(tempDir, { recursive: true, force: true });
});

test("CLI Script - talent-try-extract Runs DB-Free and Prints Anonymized Summary", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-try-extract-cli-"));
  const pdfPath = path.join(tempDir, "sample_cv.pdf");
  fs.writeFileSync(pdfPath, fixtures.createNormalPdf());
  const docxPath = path.join(tempDir, "sample_cv.docx");
  fs.writeFileSync(docxPath, fixtures.createNormalDocx());
  const rtfPath = path.join(tempDir, "sample_cv.rtf");
  fs.writeFileSync(rtfPath, fixtures.createRtf());

  const { runTryExtract } = require("../../scripts/talent-try-extract");
  const logs = [];
  const customLogger = {
    log: (msg) => logs.push(msg),
    error: (msg) => logs.push(msg),
  };

  const res = await runTryExtract(tempDir, { logger: customLogger });
  assert.equal(res.ok, true);
  assert.equal(res.total, 3);

  // Check that logs NEVER contain file names or resume text
  for (const log of logs) {
    assert.ok(!log.includes("sample_cv.pdf"), "Log must not contain file names");
    assert.ok(!log.includes("sample_cv.docx"), "Log must not contain file names");
    assert.ok(!log.includes("sample_cv.rtf"), "Log must not contain file names");
    assert.ok(!log.includes("Senior Full Stack Software Engineer"), "Log must not contain extracted text");
    assert.ok(!log.includes("Lead Full Stack Engineer"), "Log must not contain extracted text");
  }

  // Check that logs contain formatted lines with running numbers
  assert.ok(logs.some((l) => l.includes("[#1]") && l.includes("ext:")));
  assert.ok(logs.some((l) => l.includes("[#2]") && l.includes("ext:")));
  assert.ok(logs.some((l) => l.includes("[#3]") && l.includes("ext:")));

  fs.rmSync(tempDir, { recursive: true, force: true });
});

test("Intake Hook - Asynchronous Extraction Triggered When Flag is Enabled", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-intake-extract-"));
  const { createTalentIntake } = require("../../server/talent/intake");
  const repo = new InMemoryTalentRepository();

  const pdfPath = path.join(tempDir, "intake_test.pdf");
  const pdfBuffer = fixtures.createNormalPdf();
  fs.writeFileSync(pdfPath, pdfBuffer);

  const talentIntake = createTalentIntake({
    repository: repo,
    leadsDir: tempDir,
    extractionEnabled: true,
  });

  const lead = {
    id: "lead-extract-test-1",
    topic: "Jobs",
    name: "Sunil Gavaskar",
    email: "sunil.g@example.com",
    query: "Cricket Commentator",
  };
  const resumeFile = {
    buffer: pdfBuffer,
    originalname: "intake_test.pdf",
    stored: "intake_test.pdf",
  };

  const res = await talentIntake.ingestJobsLead(lead, resumeFile);
  assert.equal(res.status, "ok");
  const resumeId = res.resume.id;

  // Initial return before background worker finishes: resume was saved in Uploaded status
  assert.equal(res.resume.processingStatus, "Uploaded");

  // Poll briefly for the background extraction promise to settle
  let updated = null;
  for (let i = 0; i < 50; i++) {
    await new Promise((r) => setTimeout(r, 50));
    updated = repo.getResumeById(resumeId);
    if (updated && updated.processingStatus === "Extracted") break;
  }

  assert.ok(updated, "Resume must exist");
  assert.equal(updated.processingStatus, "Extracted");
  assert.ok(updated.extractedText.includes("Senior Full Stack Software Engineer"));

  fs.rmSync(tempDir, { recursive: true, force: true });
});

