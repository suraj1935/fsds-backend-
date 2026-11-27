"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

const { runDemoCli } = require("../../scripts/talent-demo");
const { runRealImportCli } = require("../../scripts/talent-real-import");
const { generateRatingSheet } = require("../../scripts/talent-real-rating-sheet");
const { runOwnerSummaryCli, formatSummaryMarkdown } = require("../../scripts/talent-owner-summary");
const { SqliteTalentRepository } = require("../../server/talent/repository/sqliteTalentRepository");
const { runMigrations } = require("../../server/talent/db/migrator");

const REPO_ROOT = path.resolve(__dirname, "../..");
const REAL_ROOT = path.join(REPO_ROOT, "data", "real");
const PROD_DB = path.join(REPO_ROOT, "data", "talent", "talent.sqlite");

test("Real pack - Demo guard refuses non-real DB with --real-local and non-rehearsal DB without flag", () => {
  const synthDb = path.join(REPO_ROOT, "data", "rehearsal", "synthetic35", "talent.db");
  const errors = [];

  // Without --real-local, refuses data/real/ and data/talent/
  const rNoFlag = runDemoCli({
    dbPath: path.join(REAL_ROOT, "talent-real.db"),
    logger: { log: () => {}, error: (m) => errors.push(m) },
  });
  assert.equal(rNoFlag.ok, false);
  assert.ok(errors.some((e) => e.includes("data/rehearsal/")));

  // With --real-local, refuses data/rehearsal/ and data/talent/talent.sqlite
  const rWithFlagSynth = runDemoCli({
    realLocal: true,
    dbPath: synthDb,
    logger: { log: () => {}, error: (m) => errors.push(m) },
  });
  assert.equal(rWithFlagSynth.ok, false);
  assert.ok(errors.some((e) => e.includes("data/real/")));

  const rWithFlagProd = runDemoCli({
    realLocal: true,
    dbPath: PROD_DB,
    logger: { log: () => {}, error: (m) => errors.push(m) },
  });
  assert.equal(rWithFlagProd.ok, false);

  // With --real-local, refuses output outside data/real/
  const rBadOut = runDemoCli({
    realLocal: true,
    dbPath: path.join(REAL_ROOT, "talent-real.db"),
    outPath: path.join(REPO_ROOT, "public", "demo.html"),
    logger: { log: () => {}, error: (m) => errors.push(m) },
  });
  assert.equal(rBadOut.ok, false);
});

test("Real pack - Real-local demo HTML and rating sheet contain no email or phone patterns", () => {
  const tmpId = `test-run-${crypto.randomUUID()}`;
  const runDir = path.join(REAL_ROOT, tmpId);
  const tmpDb = path.join(REAL_ROOT, `tmp-real-${crypto.randomUUID()}.db`);

  const db = new DatabaseSync(tmpDb);
  runMigrations(db);
  const repo = new SqliteTalentRepository(db);

  try {
    const cand = repo.createCandidate({
      id: "cand-real-01",
      name: "Aarav Kulkarni",
      email: "aarav.kulkarni@realcompany.in",
      phone: "+91 98765 43210",
      experienceYears: 5,
      status: "new",
    });
    const resRec = repo.createResume({
      id: "res-real-01",
      candidateId: cand.id,
      originalFilename: "aarav_resume.pdf",
      storagePath: "local/aarav_resume.pdf",
      mimeType: "application/pdf",
      fileSizeBytes: 1000,
      sha256: "a".repeat(64),
      processingStatus: "Completed",
    });
    repo.saveCandidateProfile({
      id: "prof-real-01",
      candidateId: cand.id,
      resumeId: resRec.id,
      taxonomyVersion: "1.1.1",
      extractorVersion: "rules-1",
      profileJson: { skills: [{ skill: "SQL", levelOfEvidence: "shown_in_project" }], experience: 5, education: [], certifications: [] },
      skillsFound: 1,
    });
    const job = repo.createJob({
      id: "job-sql-1",
      title: "Data Analyst",
      mandatorySkills: ["SQL"],
      preferredSkills: [],
      minimumExperience: 3,
      confirmed: true,
      status: "open",
    });
    repo.createMatchResult({
      id: "match-real-01",
      candidateId: cand.id,
      jobId: job.id,
      overallScore: 85,
      scoreBreakdown: { overallScore: 85 },
      matchedSkills: ["SQL"],
      missingMandatorySkills: [],
      evidence: [],
      concerns: [],
      matcherVersion: "baseline-1",
    });
    repo.close();

    // 1. Demo HTML
    const demoRes = runDemoCli({
      realLocal: true,
      runName: tmpId,
      dbPath: tmpDb,
      logger: { log: () => {}, error: () => {} },
    });
    assert.equal(demoRes.ok, true);
    const html = fs.readFileSync(demoRes.outPath, "utf8");
    assert.ok(html.includes("Real resumes, anonymised, for internal testing only. Not for sharing outside the team."));
    assert.equal(html.includes("Aarav"), false);
    assert.equal(html.includes("aarav.kulkarni@realcompany.in"), false);
    assert.equal(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(html), false);
    const bodyOnly = html.replace(/<style>[\s\S]*?<\/style>/i, "");
    assert.equal(/(?:\+\d{1,3}[\s.-]?)\(?\d{2,5}\)?[\s.-]?\d{3,5}[\s.-]?\d{3,6}/.test(bodyOnly), false);

    // 2. Rating sheet
    const sheetRes = generateRatingSheet({
      runName: tmpId,
      dbPath: tmpDb,
      outDir: runDir,
      logger: { log: () => {}, error: () => {} },
    });
    assert.equal(sheetRes.ok, true);
    const csv = fs.readFileSync(sheetRes.sheetPath, "utf8");
    assert.equal(csv.includes("Aarav"), false);
    assert.equal(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(csv), false);
    assert.equal(/\+?\d[\d\s-]{7,}/.test(csv), false);
    assert.ok(fs.existsSync(sheetRes.instructionsPath));
  } finally {
    try { repo.close(); } catch { /* ignore */ }
    for (const suffix of ["", "-wal", "-shm"]) {
      if (fs.existsSync(tmpDb + suffix)) {
        try { fs.unlinkSync(tmpDb + suffix); } catch { /* ignore */ }
      }
    }
    if (fs.existsSync(runDir)) {
      fs.rmSync(runDir, { recursive: true, force: true });
    }
  }
});

test("Real pack - Import pre-check counts real contact info without printing it and defaults to dry run", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "real-precheck-"));
  try {
    fs.writeFileSync(path.join(tmpDir, "real1.txt"), "Contact: realperson@acme-corp.in | +91 98111 22334", "utf8");
    fs.writeFileSync(path.join(tmpDir, "fake1.txt"), "Contact: sample01@example.com | +91 00000 00000", "utf8");

    const logs = [];
    const res = await runRealImportCli({
      dir: tmpDir,
      dbPath: path.join(REAL_ROOT, "talent-real.db"),
      logger: { log: (m) => logs.push(m), error: (m) => logs.push(m) },
    });

    assert.equal(res.ok, true);
    assert.equal(res.dryRun, true);
    assert.equal(res.precheck.totalFiles, 2);
    assert.equal(res.precheck.readableCount, 2);
    assert.equal(res.precheck.realContactCount, 1);
    const joined = logs.join("\n");
    assert.equal(joined.includes("realperson@acme-corp.in"), false);
    assert.equal(joined.includes("98111"), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Real pack - Owner summary reproduces fixture numbers and reports failed acceptance setting", () => {
  const tmpId = `summary-test-${crypto.randomUUID()}`;
  // The thresholds come from a temp file written here, not from the owner's data/real/acceptance.json (gitignored, may differ or be missing).
  const tmpAcceptDir = fs.mkdtempSync(path.join(os.tmpdir(), "real-accept-"));
  const acceptancePath = path.join(tmpAcceptDir, "acceptance.json");
  fs.writeFileSync(acceptancePath, JSON.stringify({ minTop5ShareOfStrongFit: 0.6, maxStrongFitInBottomHalf: 0, mustBeatRandom: true }));
  const runDir = path.join(REAL_ROOT, tmpId);
  try {
    const fixtureStats = {
      targetSet: "dev",
      resumeCount: 10,
      jobCount: 1,
      pairCount: 10,
      roleResults: [
        {
          jobId: "j1",
          jobTitle: "Developer",
          totalStrong: 2,
          strongInTop3: 1,
          strongInTop5: 1,
          strongInBottomHalf: 1,
          top3ShareOfStrong: 0.5,
          top5ShareOfStrong: 0.5,
        },
      ],
      baselineNdcg5: 0.72,
      randomNdcg5: 0.55,
      warningCounts: [{ label: "Experience not stated", count: 3 }],
    };

    const res = runOwnerSummaryCli({
      runName: tmpId,
      outDir: runDir,
      acceptancePath,
      fixtureStats,
      logger: { log: () => {}, error: () => {} },
    });

    assert.equal(res.ok, true);
    assert.equal(res.checks.passTop5, false); // 0.5 < 0.6
    assert.equal(res.checks.passBottom, false); // 1 > 0
    assert.equal(res.checks.passRandom, true); // 0.72 > 0.55
    assert.ok(res.markdown.includes("[FAIL] Average share of strong-fit candidates in top 5: 50%"));
    assert.ok(res.markdown.includes("[FAIL] Strong-fit candidates in the bottom half: 1"));
    assert.ok(res.markdown.includes("[PASS] Beats a random order: yes"));
    assert.ok(res.markdown.includes("rough"));
    assert.equal(res.markdown.includes("\u2014"), false);

    // Refuses --set test without --confirm-test
    const testRefusal = runOwnerSummaryCli({
      runName: tmpId,
      outDir: runDir,
      targetSet: "test",
      confirmTest: false,
      logger: { log: () => {}, error: () => {} },
    });
    assert.equal(testRefusal.ok, false);
  } finally {
    if (fs.existsSync(runDir)) {
      fs.rmSync(runDir, { recursive: true, force: true });
    }
    fs.rmSync(tmpAcceptDir, { recursive: true, force: true });
  }
});
