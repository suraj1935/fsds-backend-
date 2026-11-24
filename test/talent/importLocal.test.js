"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const http = require("node:http");
const https = require("node:https");
const net = require("node:net");
const dns = require("node:dns");

const { DatabaseSync } = require("node:sqlite");
const { runMigrations } = require("../../server/talent/db/migrator");
const { SqliteTalentRepository } = require("../../server/talent/repository/sqliteTalentRepository");
const { runImportLocal, runPurgeSamples } = require("../../scripts/talent-import-local");
const { makeZip, createRtf } = require("../fixtures/fixtureGenerator");
const { computeSpearman } = require("../../server/talent/eval/metrics");
const { evaluateRankings } = require("../../server/talent/eval/evaluator");

function makeTestPdf(lines) {
  const content =
    `BT /F1 12 Tf 50 700 Td ` +
    lines.map((l) => `(${l.replace(/[()\\]/g, "")}) Tj T*`).join(" ") +
    ` ET`;
  const streamLen = Buffer.byteLength(content);
  return Buffer.from(
    "%PDF-1.4\n" +
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n" +
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n" +
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >> endobj\n" +
    "4 0 obj << /Length " + streamLen + " >> stream\n" +
    content + "\n" +
    "endstream\nendobj\n" +
    "xref\n0 5\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \n0000000115 00000 n \n0000000214 00000 n \n" +
    "trailer << /Size 5 /Root 1 0 R >>\nstartxref\n320\n%%EOF"
  );
}

function makeTestDocx(paragraphs) {
  const bodyXml = paragraphs
    .map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`)
    .join("");
  return makeZip([
    {
      name: "[Content_Types].xml",
      content:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    },
    {
      name: "_rels/.rels",
      content:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    },
    {
      name: "word/document.xml",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${bodyXml}</w:body></w:document>`,
    },
  ]);
}

function computeDirChecksums(dir) {
  const files = fs.readdirSync(dir).sort();
  const checksums = {};
  for (const f of files) {
    const fullPath = path.join(dir, f);
    if (fs.statSync(fullPath).isFile()) {
      const data = fs.readFileSync(fullPath);
      checksums[f] = crypto.createHash("sha256").update(data).digest("hex");
    }
  }
  return checksums;
}

function setupTestDir() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-local-test-"));
  const samplesDir = path.join(tmpDir, "local-samples");
  const managedDir = path.join(tmpDir, "talent-resumes");
  const dbDir = path.join(tmpDir, "db");
  fs.mkdirSync(samplesDir, { recursive: true });
  fs.mkdirSync(dbDir, { recursive: true });
  const dbPath = path.join(dbDir, "test.sqlite");

  // Create sample 1: valid PDF with contact and skills (>100 chars to pass OCR check)
  const pdf1 = makeTestPdf([
    "Alice Smith - Senior Full Stack Software Engineer with extensive experience in Node.js, distributed databases, cloud architecture.",
    "Email: alice@example.com Phone: +91 9876543210 Skills: Node.js, Python, Docker, PostgreSQL",
    "Proven track record of designing high-throughput REST APIs, implementing microservices, scaling web platforms, and mentoring engineers.",
  ]);
  fs.writeFileSync(path.join(samplesDir, "alice_resume.pdf"), pdf1);

  // Create sample 2: valid DOCX with contact and skills
  const docx1 = makeTestDocx([
    "Bob Developer",
    "Email: bob@example.com",
    "Phone: +91 9876543211",
    "Skills: React, JavaScript, TypeScript, CSS",
    "Experience: 3 years frontend development in designing scalable interactive user interfaces",
  ]);
  fs.writeFileSync(path.join(samplesDir, "bob_resume.docx"), docx1);

  // Create sample 3: valid PDF with NO contact details (should be skipped, >100 chars)
  const pdfNoContact = makeTestPdf([
    "Anonymous Candidate - Experienced Software Architect with extensive background in distributed systems.",
    "Skills: Java, Spring Boot, MySQL, Kubernetes, Docker, Microservices architecture and cloud deployments.",
    "Experience: 4 years backend development across large scale enterprise platforms and data engineering pipelines.",
  ]);
  fs.writeFileSync(path.join(samplesDir, "no_contact.pdf"), pdfNoContact);

  // Create sample 4: RTF file (should be skipped with reason)
  const rtfFile = createRtf();
  fs.writeFileSync(path.join(samplesDir, "candidate.rtf"), rtfFile);

  return { tmpDir, samplesDir, managedDir, dbPath };
}

test("1. Dry run writes nothing to DB or managed folder", async () => {
  const { samplesDir, managedDir, dbPath } = setupTestDir();
  const logs = [];
  const customLogger = {
    log: (msg) => logs.push(msg),
    error: (msg) => logs.push(msg),
  };

  const res = await runImportLocal(
    {
      folder: samplesDir,
      dbPath,
      managedDir,
      commit: false,
      createDb: true,
    },
    { logger: customLogger }
  );

  assert.equal(res.ok, true);
  assert.equal(res.imported, 2); // alice and bob would be imported
  assert.equal(res.skipped, 2);  // no_contact and rtf skipped

  // DB file must not exist because dry-run never creates it
  assert.equal(fs.existsSync(dbPath), false, "Database must not be created during dry run");
  assert.equal(fs.existsSync(managedDir), false, "Managed folder must not be created during dry run");
});

test("2. Commit imports expected count and marks candidates as local_sample", async () => {
  const { samplesDir, managedDir, dbPath } = setupTestDir();
  const logs = [];
  const customLogger = {
    log: (msg) => logs.push(msg),
    error: (msg) => logs.push(msg),
  };

  const res = await runImportLocal(
    {
      folder: samplesDir,
      dbPath,
      managedDir,
      commit: true,
      createDb: true,
    },
    { logger: customLogger }
  );

  assert.equal(res.ok, true);
  assert.equal(res.imported, 2);
  assert.equal(res.skipped, 2);
  assert.equal(res.failed, 0);

  // Inspect database
  const db = new DatabaseSync(dbPath);
  const repo = new SqliteTalentRepository(db);
  const candidates = repo.listCandidates();
  assert.equal(candidates.length, 2);

  for (const c of candidates) {
    assert.equal(c.status, "local_sample", "Candidate status must be local_sample");
    assert.match(c.name, /^Sample [0-9a-f]{8}$/, "Candidate name must be pseudonymous Sample <8-char-hex>");
    assert.ok(!c.name.includes("Alice"), "Real name must not be stored");
    assert.ok(!c.name.includes("Bob"), "Real name must not be stored");
  }

  // Check resumes in managed folder
  const managedFiles = fs.readdirSync(managedDir);
  assert.equal(managedFiles.length, 2, "Managed directory must contain exactly 2 copied resumes");

  db.close();
});

test("3. Running twice is idempotent and changes nothing", async () => {
  const { samplesDir, managedDir, dbPath } = setupTestDir();
  const customLogger = { log: () => {}, error: () => {} };

  // First run
  const res1 = await runImportLocal(
    { folder: samplesDir, dbPath, managedDir, commit: true, createDb: true },
    { logger: customLogger }
  );
  assert.equal(res1.imported, 2);

  // Second run
  const res2 = await runImportLocal(
    { folder: samplesDir, dbPath, managedDir, commit: true, createDb: false },
    { logger: customLogger }
  );
  assert.equal(res2.imported, 0, "Second run must import 0 files");
  assert.equal(res2.skipped, 4, "Second run must skip all 4 files (2 duplicates + 2 skipped formats/contacts)");
  assert.equal(res2.skipReasons["already imported (duplicate sha256)"], 2);

  const db = new DatabaseSync(dbPath);
  const repo = new SqliteTalentRepository(db);
  const candidates = repo.listCandidates();
  assert.equal(candidates.length, 2, "Candidate count must not increase on second run");
  db.close();
});

test("4. File with no contact details is skipped with reason", async () => {
  const { samplesDir, managedDir, dbPath } = setupTestDir();
  const customLogger = { log: () => {}, error: () => {} };

  const res = await runImportLocal(
    { folder: samplesDir, dbPath, managedDir, commit: true, createDb: true },
    { logger: customLogger }
  );

  assert.ok(res.skipReasons["no contact details (email or phone) found"] >= 1);
  assert.ok(res.skipReasons["RTF format not supported (needs manual conversion)"] >= 1);
});

test("5. Originals remain byte-identical after import and purge", async () => {
  const { samplesDir, managedDir, dbPath } = setupTestDir();
  const customLogger = { log: () => {}, error: () => {} };

  const initialChecksums = computeDirChecksums(samplesDir);

  // Run import
  await runImportLocal(
    { folder: samplesDir, dbPath, managedDir, commit: true, createDb: true },
    { logger: customLogger }
  );

  const postImportChecksums = computeDirChecksums(samplesDir);
  assert.deepEqual(postImportChecksums, initialChecksums, "Originals must be byte-identical after import");

  // Run purge with --yes
  runPurgeSamples({ dbPath, managedDir, yes: true, logger: customLogger });

  const postPurgeChecksums = computeDirChecksums(samplesDir);
  assert.deepEqual(postPurgeChecksums, initialChecksums, "Originals must be byte-identical after purge");
});

test("6. Purge removes only managed copies and anonymises local sample candidates", async () => {
  const { samplesDir, managedDir, dbPath } = setupTestDir();
  const customLogger = { log: () => {}, error: () => {} };

  // Commit import first
  await runImportLocal(
    { folder: samplesDir, dbPath, managedDir, commit: true, createDb: true },
    { logger: customLogger }
  );
  assert.equal(fs.readdirSync(managedDir).length, 2);

  // Dry run purge writes nothing
  const dryPurge = runPurgeSamples({ dbPath, managedDir, yes: false, logger: customLogger });
  assert.equal(dryPurge.dryRun, true);
  assert.equal(dryPurge.candidatesCount, 2);
  assert.equal(fs.readdirSync(managedDir).length, 2, "Dry run purge must delete no files");

  // Actual purge with yes: true
  const realPurge = runPurgeSamples({ dbPath, managedDir, yes: true, logger: customLogger });
  assert.equal(realPurge.anonymised, 2);
  assert.equal(realPurge.filesDeleted, 2);
  assert.equal(fs.readdirSync(managedDir).length, 0, "Managed folder must have 0 files after purge");

  // Verify candidate records are anonymised
  const db = new DatabaseSync(dbPath);
  const repo = new SqliteTalentRepository(db);
  const candidates = repo.listCandidates({ status: "local_sample" });
  assert.equal(candidates.length, 2);
  for (const c of candidates) {
    assert.equal(c.name, "Erased", "Candidate name must be Erased");
    assert.equal(c.email, "", "Email must be cleared");
    assert.equal(c.phone, "", "Phone must be cleared");
    assert.ok(c.erasedAt !== null, "erasedAt must be set");
  }
  db.close();
});

test("7. Anonymised output hides filenames by default and shows with --show-filenames", async () => {
  const { samplesDir, managedDir, dbPath } = setupTestDir();
  const logsDefault = [];
  const logsWithNames = [];

  await runImportLocal(
    { folder: samplesDir, dbPath, managedDir, commit: false, createDb: true, showFilenames: false },
    { logger: { log: (m) => logsDefault.push(m), error: () => {} } }
  );

  const defaultCombined = logsDefault.join("\n");
  assert.ok(!defaultCombined.includes("alice_resume.pdf"), "Default output must not show original filenames");
  assert.ok(!defaultCombined.includes("bob_resume.docx"), "Default output must not show original filenames");
  assert.ok(defaultCombined.includes("Sample "), "Default output must use pseudonymous ID");

  await runImportLocal(
    { folder: samplesDir, dbPath, managedDir, commit: false, createDb: true, showFilenames: true },
    { logger: { log: (m) => logsWithNames.push(m), error: () => {} } }
  );

  const withNamesCombined = logsWithNames.join("\n");
  assert.ok(withNamesCombined.includes("alice_resume.pdf"), "--show-filenames must reveal filenames");
  assert.ok(withNamesCombined.includes("bob_resume.docx"), "--show-filenames must reveal filenames");
});

test("8. Refuses to create database without --create-db", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-no-db-"));
  const nonExistentDb = path.join(tmpDir, "missing.sqlite");
  const samplesDir = path.join(tmpDir, "samples");
  fs.mkdirSync(samplesDir, { recursive: true });

  const logs = [];
  const res = await runImportLocal(
    { folder: samplesDir, dbPath: nonExistentDb, createDb: false },
    { logger: { log: (m) => logs.push(m), error: (m) => logs.push(m) } }
  );

  assert.equal(res.ok, false);
  assert.equal(res.databaseExists, false);
  assert.equal(fs.existsSync(nonExistentDb), false, "Database must not be created");
});

test("9. Offline guarantee: network calls throw and import succeeds offline", async () => {
  const { samplesDir, managedDir, dbPath } = setupTestDir();

  // Stub network APIs to throw if invoked
  const originalHttp = http.request;
  const originalHttps = https.request;
  const originalFetch = global.fetch;
  const originalNet = net.connect;
  const originalDns = dns.lookup;

  let networkAttempted = false;
  const failNetwork = () => {
    networkAttempted = true;
    throw new Error("Network call attempted during offline talent-import-local!");
  };

  http.request = failNetwork;
  https.request = failNetwork;
  global.fetch = failNetwork;
  net.connect = failNetwork;
  dns.lookup = failNetwork;

  try {
    const res = await runImportLocal(
      { folder: samplesDir, dbPath, managedDir, commit: true, createDb: true },
      { logger: { log: () => {}, error: () => {} } }
    );
    assert.equal(res.ok, true);
    assert.equal(networkAttempted, false, "Zero network calls must be made");
  } finally {
    http.request = originalHttp;
    https.request = originalHttps;
    global.fetch = originalFetch;
    net.connect = originalNet;
    dns.lookup = originalDns;
  }
});

test("10. Spearman correlation returns null (formats as n/a) for fewer than 3 pairs", () => {
  // Direct function checks
  assert.equal(computeSpearman([90, 80], [3, 2]), null, "2 pairs must return null Spearman");
  assert.equal(computeSpearman([90], [3]), null, "1 pair must return null Spearman");
  assert.equal(computeSpearman([], []), null, "0 pairs must return null Spearman");

  // 3 pairs with variance computes standard correlation
  const sp3 = computeSpearman([90, 80, 70], [3, 2, 1]);
  assert.ok(typeof sp3 === "number", "3 pairs must compute numeric Spearman");
  assert.equal(Math.round(sp3 * 1000) / 1000, 1.0);

  // Integration with evaluateRankings
  const jobsMap = new Map([
    ["job-1", { id: "job-1", title: "Role with 2 pairs", mandatorySkills: [], preferredSkills: [] }],
  ]);
  const candidatesMap = new Map([
    ["c1", { id: "c1" }],
    ["c2", { id: "c2" }],
  ]);
  const mockPairs = [
    { candidateId: "c1", jobId: "job-1", fit: 3 },
    { candidateId: "c2", jobId: "job-1", fit: 1 },
  ];

  const evalRes = evaluateRankings({
    labelledPairs: mockPairs,
    candidatesMap,
    jobsMap,
  });

  const job1 = evalRes["baseline-1"].jobs.find((j) => j.jobId === "job-1");
  assert.ok(job1);
  assert.equal(job1.spearman, null, "Job with 2 pairs must have null spearman");
  assert.equal(evalRes["baseline-1"].overall.spearman, null, "Overall spearman across only <3 jobs must be null");
});
