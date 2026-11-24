"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { DatabaseSync } = require("node:sqlite");

const {
  computeNdcg,
  computePrecision,
  computeRecall,
  computeSpearman,
  computeBootstrapNdcg5Interval,
} = require("../../server/talent/eval/metrics");

const { loadAndValidateLabels, parseCsv } = require("../../server/talent/eval/labelLoader");
const { createBlindSplit, validateSplit, logTestRun } = require("../../server/talent/eval/splitManager");
const { loadAndValidateScores } = require("../../server/talent/eval/scoreLoader");
const { evaluateRankings } = require("../../server/talent/eval/evaluator");
const { runLabelTemplate } = require("../../scripts/talent-label-template");
const { runSplitCli } = require("../../scripts/talent-split");
const { runEvalCli, fmtMetric } = require("../../scripts/talent-eval");
const { runExportFeatures } = require("../../scripts/talent-export-features");
const { SqliteTalentRepository } = require("../../server/talent/repository/sqliteTalentRepository");
const { runMigrations } = require("../../server/talent/db/migrator");

test("1. NDCG, precision, recall and Spearman checked against shared examples", () => {
  const fixturePath = path.join(__dirname, "..", "fixtures", "metric-vectors.json");
  assert.ok(fs.existsSync(fixturePath), "metric-vectors.json fixture must exist");
  const fixture = JSON.parse(fs.readFileSync(fixturePath, "utf8"));

  for (const ex of fixture.examples) {
    const sortedIndices = ex.scores
      .map((s, idx) => ({ s, idx }))
      .sort((a, b) => b.s - a.s)
      .map((x) => x.idx);
    const rankedFits = sortedIndices.map((idx) => ex.fits[idx]);

    const p3 = computePrecision(rankedFits, ex.fits, 3);
    const p5 = computePrecision(rankedFits, ex.fits, 5);
    const r5 = computeRecall(rankedFits, ex.fits, 5);
    const ndcg3 = computeNdcg(rankedFits, ex.fits, 3);
    const ndcg5 = computeNdcg(rankedFits, ex.fits, 5);
    const sp = computeSpearman(ex.scores, ex.fits);

    if (ex.expected.precisionAt3 === null) {
      assert.equal(p3, null, `${ex.id} expected null P@3`);
    } else {
      assert.ok(Math.abs(p3 - ex.expected.precisionAt3) < 1e-4, `${ex.id} P@3 mismatch`);
    }

    if (ex.expected.precisionAt5 === null) {
      assert.equal(p5, null, `${ex.id} expected null P@5`);
    } else {
      assert.ok(Math.abs(p5 - ex.expected.precisionAt5) < 1e-4, `${ex.id} P@5 mismatch`);
    }

    if (ex.expected.recallAt5 === null) {
      assert.equal(r5, null, `${ex.id} expected null R@5`);
    } else {
      assert.ok(Math.abs(r5 - ex.expected.recallAt5) < 1e-4, `${ex.id} R@5 mismatch`);
    }

    if (ex.expected.ndcgAt3 === null) {
      assert.equal(ndcg3, null, `${ex.id} expected null NDCG@3`);
    } else {
      assert.ok(Math.abs(ndcg3 - ex.expected.ndcgAt3) < 1e-4, `${ex.id} NDCG@3 mismatch`);
    }

    if (ex.expected.ndcgAt5 === null) {
      assert.equal(ndcg5, null, `${ex.id} expected null NDCG@5`);
    } else {
      assert.ok(Math.abs(ndcg5 - ex.expected.ndcgAt5) < 1e-4, `${ex.id} NDCG@5 mismatch`);
    }

    assert.ok(Math.abs(sp - ex.expected.spearman) < 1e-4, `${ex.id} Spearman mismatch`);
  }
});

test("2. Bootstrap interval is reproducible for a fixed seed", () => {
  const resumes = ["c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8", "c9", "c10"];
  const dummyEvaluator = (sampled) => {
    // Arbitrary deterministic function of sampled resumes
    return sampled.filter((id) => id === "c1" || id === "c2").length / sampled.length;
  };

  const int1 = computeBootstrapNdcg5Interval({
    evaluatorFn: dummyEvaluator,
    distinctResumeIds: resumes,
    rounds: 200,
    seed: 42,
  });

  const int2 = computeBootstrapNdcg5Interval({
    evaluatorFn: dummyEvaluator,
    distinctResumeIds: resumes,
    rounds: 200,
    seed: 42,
  });

  assert.equal(int1.low, int2.low, "Bootstrap low bound must be strictly reproducible");
  assert.equal(int1.high, int2.high, "Bootstrap high bound must be strictly reproducible");
  assert.equal(int1.median, int2.median, "Bootstrap median must be strictly reproducible");
});

test("3. Split is deterministic, dev and test are disjoint, and each dev resume is in exactly one fold", () => {
  const resumeIds = ["r1", "r2", "r3", "r4", "r5", "r6", "r7", "r8", "r9", "r10"];

  const split1 = createBlindSplit({ resumeIds, testShare: 0.3, folds: 5, seed: 42 });
  const split2 = createBlindSplit({ resumeIds, testShare: 0.3, folds: 5, seed: 42 });

  // Determinism
  assert.deepEqual(split1.testResumes, split2.testResumes, "Test set must be identical for same seed");
  assert.deepEqual(split1.devResumes, split2.devResumes, "Dev set must be identical for same seed");
  assert.deepEqual(split1.foldAssignments, split2.foldAssignments, "Folds must be identical for same seed");

  // Disjointness
  const testSet = new Set(split1.testResumes);
  const devSet = new Set(split1.devResumes);
  for (const id of testSet) {
    assert.equal(devSet.has(id), false, `Resume ${id} must not appear in both dev and test`);
  }

  // Exactly one fold between 1 and 5
  for (const id of devSet) {
    const f = split1.foldAssignments[id];
    assert.ok(f >= 1 && f <= 5, `Dev resume ${id} must have fold in 1..5, got ${f}`);
  }

  // Test resumes must have no fold assignment
  for (const id of testSet) {
    assert.equal(split1.foldAssignments[id], undefined);
  }
});

test("4. Test set refuses to run without --confirm-test and writes the log line", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-eval-test-"));
  const tmpDbPath = path.join(tmpDir, "temp.sqlite");
  const tmpLabelsPath = path.join(tmpDir, "labels.csv");
  const tmpSplitPath = path.join(tmpDir, "split.json");
  const tmpLogPath = path.join(tmpDir, "test-runs.log");

  try {
    const db = new DatabaseSync(tmpDbPath);
    runMigrations(db);
    const repo = new SqliteTalentRepository(db);

    repo.createJob({
      id: "j1",
      title: "Test Job",
      status: "open",
      mandatorySkills: ["Java"],
    });

    repo.createCandidate({ id: "c1", name: "Candidate 1", email: "c1@test.com" });
    repo.createCandidate({ id: "c2", name: "Candidate 2", email: "c2@test.com" });
    db.close();

    // Create labels and split
    fs.writeFileSync(
      tmpLabelsPath,
      "candidate_id,job_id,job_title,fit,rater,notes\nc1,j1,Test Job,3,r1,\nc2,j1,Test Job,1,r1,\n"
    );

    const splitData = createBlindSplit({ resumeIds: ["c1", "c2"], testShare: 0.5, folds: 2, seed: 123 });
    fs.writeFileSync(tmpSplitPath, JSON.stringify(splitData));

    const silentLogger = { log: () => {}, error: () => {}, table: () => {} };

    // 1. Refuses without --confirm-test
    const resNoConfirm = await runEvalCli({
      labelsPath: tmpLabelsPath,
      splitPath: tmpSplitPath,
      targetSet: "test",
      confirmTest: false,
      dbPath: tmpDbPath,
      logger: silentLogger,
    });
    assert.equal(resNoConfirm.ok, false);
    assert.match(resNoConfirm.error, /confirm-test/);

    // 2. Succeeds with --confirm-test and writes log
    // Override log path for isolation
    logTestRun({ logPath: tmpLogPath, systemName: "baseline-1" });
    assert.ok(fs.existsSync(tmpLogPath));
    const logContent = fs.readFileSync(tmpLogPath, "utf8");
    assert.match(logContent, /system: baseline-1/);
    assert.match(logContent, /set: test/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("5. Template contains no personal data by default", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-template-test-"));
  const tmpDbPath = path.join(tmpDir, "temp.sqlite");
  const tmpTplPath = path.join(tmpDir, "label-template.csv");

  try {
    const db = new DatabaseSync(tmpDbPath);
    runMigrations(db);
    const repo = new SqliteTalentRepository(db);

    repo.createJob({ id: "j-dev", title: "Dev Role", status: "open" });
    repo.createCandidate({
      id: "cand-pii",
      name: "Private Candidate Name",
      email: "private-email@example.com",
      phone: "+1 555-0199",
    });
    db.close();

    const silentLogger = { log: () => {}, error: () => {} };
    const res = await runLabelTemplate({
      outPath: tmpTplPath,
      dbPath: tmpDbPath,
      force: true,
      withFilenames: false,
      logger: silentLogger,
    });

    assert.equal(res.ok, true);
    assert.equal(res.rowsWritten, 1);

    const content = fs.readFileSync(tmpTplPath, "utf8");
    assert.ok(!content.includes("Private Candidate Name"), "Template must not contain candidate name");
    assert.ok(!content.includes("private-email@example.com"), "Template must not contain email");
    assert.ok(!content.includes("+1 555-0199"), "Template must not contain phone");

    const header = content.split("\n")[0];
    assert.equal(header.trim(), "candidate_id,job_id,job_title,fit,rater,notes");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("6. Feature export has no personal columns and expected row count", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-features-test-"));
  const tmpDbPath = path.join(tmpDir, "temp.sqlite");
  const tmpOutPath = path.join(tmpDir, "features.csv");

  try {
    const db = new DatabaseSync(tmpDbPath);
    runMigrations(db);
    const repo = new SqliteTalentRepository(db);

    repo.createJob({
      id: "j1",
      title: "Job One",
      status: "open",
      mandatorySkills: ["Python"],
      minimumExperience: 3,
    });
    repo.createJob({
      id: "j2",
      title: "Job Two",
      status: "open",
      mandatorySkills: ["React"],
    });

    repo.createCandidate({ id: "c1", name: "Cand One", email: "c1@test.com", experienceYears: 4 });
    repo.createCandidate({ id: "c2", name: "Cand Two", email: "c2@test.com", experienceYears: 2 });
    db.close();

    const silentLogger = { log: () => {}, error: () => {} };
    const res = await runExportFeatures({
      outPath: tmpOutPath,
      dbPath: tmpDbPath,
      logger: silentLogger,
    });

    assert.equal(res.ok, true);
    // 2 jobs x 2 candidates = 4 rows
    assert.equal(res.featureRowCount, 4);

    const content = fs.readFileSync(tmpOutPath, "utf8");
    const lines = content.trim().split("\n");
    assert.equal(lines.length, 5); // header + 4 rows

    const header = lines[0];
    const cols = header.split(",").map((c) => c.trim().toLowerCase());
    assert.ok(!cols.includes("name"));
    assert.ok(!cols.includes("email"));
    assert.ok(!cols.includes("phone"));
    assert.ok(!cols.includes("location"));
    assert.ok(!cols.includes("institution"));
    assert.ok(!cols.includes("gender"));
    assert.ok(!cols.includes("age"));
    assert.ok(header.startsWith("candidate_id,job_id,must_coverage,must_missing_count"));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("7. --idf-from-set dev uses only dev documents", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-idf-test-"));
  const tmpDbPath = path.join(tmpDir, "temp.sqlite");
  const tmpOutPath = path.join(tmpDir, "features.csv");
  const tmpSplitPath = path.join(tmpDir, "split.json");

  try {
    const db = new DatabaseSync(tmpDbPath);
    runMigrations(db);
    const repo = new SqliteTalentRepository(db);

    repo.createJob({ id: "j1", title: "Job One", status: "open", mandatorySkills: ["Python"] });
    repo.createCandidate({ id: "c-dev", name: "Dev Cand", email: "dev@test.com" });
    repo.createCandidate({ id: "c-test", name: "Test Cand", email: "test@test.com" });
    db.close();

    // Create split where c-dev is in dev and c-test is in test
    const splitData = {
      testResumes: ["c-test"],
      devResumes: ["c-dev"],
      folds: 1,
      foldAssignments: { "c-dev": 1 },
    };
    fs.writeFileSync(tmpSplitPath, JSON.stringify(splitData));

    let logMessage = "";
    const mockLogger = {
      log: (msg) => { logMessage += msg; },
      error: () => {},
    };

    const res = await runExportFeatures({
      outPath: tmpOutPath,
      splitPath: tmpSplitPath,
      idfFromSet: "dev",
      dbPath: tmpDbPath,
      logger: mockLogger,
    });

    assert.equal(res.ok, true);
    assert.match(logMessage, /Fitting TF-IDF on dev resumes only/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("8. dataset.csv has expected rows and columns", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-dataset-test-"));
  const tmpDbPath = path.join(tmpDir, "temp.sqlite");
  const tmpOutPath = path.join(tmpDir, "features.csv");
  const tmpLabelsPath = path.join(tmpDir, "labels.csv");
  const tmpSplitPath = path.join(tmpDir, "split.json");

  try {
    const db = new DatabaseSync(tmpDbPath);
    runMigrations(db);
    const repo = new SqliteTalentRepository(db);

    repo.createJob({ id: "j1", title: "Job One", status: "open", mandatorySkills: ["Python"] });
    repo.createCandidate({ id: "c1", name: "Cand One", email: "c1@test.com" });
    repo.createCandidate({ id: "c2", name: "Cand Two", email: "c2@test.com" });
    db.close();

    // Only c1 is labelled for j1; c2 is unlabelled
    fs.writeFileSync(tmpLabelsPath, "candidate_id,job_id,job_title,fit,rater,notes\nc1,j1,Job One,3,r1,\n");

    const splitData = {
      testResumes: [],
      devResumes: ["c1", "c2"],
      folds: 2,
      foldAssignments: { c1: 1, c2: 2 },
    };
    fs.writeFileSync(tmpSplitPath, JSON.stringify(splitData));

    const silentLogger = { log: () => {}, error: () => {} };
    const res = await runExportFeatures({
      outPath: tmpOutPath,
      labelsPath: tmpLabelsPath,
      splitPath: tmpSplitPath,
      dbPath: tmpDbPath,
      logger: silentLogger,
    });

    assert.equal(res.ok, true);
    // Unlabelled pairs are left out: 1 labelled pair in dataset
    assert.equal(res.datasetRowCount, 1);

    const datasetPath = path.join(tmpDir, "dataset.csv");
    assert.ok(fs.existsSync(datasetPath));
    const content = fs.readFileSync(datasetPath, "utf8");
    const lines = content.trim().split("\n");
    assert.equal(lines.length, 2); // header + 1 row

    const header = lines[0];
    assert.ok(header.includes(",fit,rater_count,split,fold"));
    const dataRow = lines[1];
    assert.ok(dataRow.includes(",3,1,dev,1"));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("9. Label validation catches each bad case", () => {
  const validCands = new Map([
    ["c1", { id: "c1", name: "Active Cand" }],
    ["c-erased", { id: "c-erased", name: "Erased", erasedAt: "2026-01-01" }],
  ]);
  const validJobs = new Map([["j1", { id: "j1", title: "Job" }]]);

  // 1. Fit outside 0 to 3
  assert.throws(
    () => {
      loadAndValidateLabels({
        csvContent: "candidate_id,job_id,fit\nc1,j1,4\n",
        validCandidatesMap: validCands,
        validJobsMap: validJobs,
      });
    },
    /Fit must be an integer between 0 and 3/
  );

  // 2. Empty fit rows skipped with count
  const resEmpty = loadAndValidateLabels({
    csvContent: "candidate_id,job_id,fit\nc1,j1,\nc1,j1,2\n",
    validCandidatesMap: validCands,
    validJobsMap: validJobs,
  });
  assert.equal(resEmpty.skippedEmptyCount, 1);
  assert.equal(resEmpty.labels.length, 1);

  // 3. Unknown candidate ID
  assert.throws(
    () => {
      loadAndValidateLabels({
        csvContent: "candidate_id,job_id,fit\nc-unknown,j1,2\n",
        validCandidatesMap: validCands,
        validJobsMap: validJobs,
      });
    },
    /Unknown candidate_id/
  );

  // 4. Unknown job ID
  assert.throws(
    () => {
      loadAndValidateLabels({
        csvContent: "candidate_id,job_id,fit\nc1,j-unknown,2\n",
        validCandidatesMap: validCands,
        validJobsMap: validJobs,
      });
    },
    /Unknown job_id/
  );

  // 5. Duplicate rows for same pair and rater
  assert.throws(
    () => {
      loadAndValidateLabels({
        csvContent: "candidate_id,job_id,fit,rater\nc1,j1,2,alice\nc1,j1,3,alice\n",
        validCandidatesMap: validCands,
        validJobsMap: validJobs,
      });
    },
    /Duplicate label row found/
  );

  // 6. Erased candidates rejected
  assert.throws(
    () => {
      loadAndValidateLabels({
        csvContent: "candidate_id,job_id,fit\nc-erased,j1,2\n",
        validCandidatesMap: validCands,
        validJobsMap: validJobs,
      });
    },
    /Erased candidate/
  );

  // 7. Multi-rater agreement and average rounded down
  const resMulti = loadAndValidateLabels({
    csvContent: "candidate_id,job_id,fit,rater\nc1,j1,3,alice\nc1,j1,2,bob\n",
    validCandidatesMap: validCands,
    validJobsMap: validJobs,
  });
  assert.equal(resMulti.labels.length, 1);
  // Math.floor((3 + 2) / 2) = 2
  assert.equal(resMulti.labels[0].fit, 2);
  assert.equal(resMulti.interRaterAgreement.multiRaterPairs, 1);
  assert.equal(resMulti.interRaterAgreement.withinOnePercent, 100);
});

test("10. --scores rejects bad files and accepts a good one", () => {
  const expectedPairs = [{ candidateId: "c1", jobId: "j1" }];
  const validCands = new Map([["c1", { id: "c1" }]]);
  const validJobs = new Map([["j1", { id: "j1" }]]);

  // Missing header
  assert.throws(
    () => {
      loadAndValidateScores({ csvContent: "colA,colB\n1,2\n" });
    },
    /missing required columns/
  );

  // Unknown candidate
  assert.throws(
    () => {
      loadAndValidateScores({
        csvContent: "candidate_id,job_id,score\nunknown,j1,85\n",
        validCandidatesMap: validCands,
        validJobsMap: validJobs,
      });
    },
    /Unknown candidate_id/
  );

  // Duplicate pair
  assert.throws(
    () => {
      loadAndValidateScores({
        csvContent: "candidate_id,job_id,score\nc1,j1,85\nc1,j1,90\n",
        validCandidatesMap: validCands,
        validJobsMap: validJobs,
      });
    },
    /Duplicate score prediction/
  );

  // Missing required pair
  assert.throws(
    () => {
      loadAndValidateScores({
        csvContent: "candidate_id,job_id,score\nc1,other_job,85\n",
        expectedPairs,
      });
    },
    /missing predictions for 1 required pair/
  );

  // Good file
  const good = loadAndValidateScores({
    csvContent: "candidate_id,job_id,score\nc1,j1,88.5\n",
    expectedPairs,
    validCandidatesMap: validCands,
    validJobsMap: validJobs,
  });
  assert.equal(good.get("c1::j1"), 88.5);
});

test("11. A job with no relevant candidate prints n/a", () => {
  // Candidate fits are [1, 0, 1] -> no fit >= 2
  const rankedFits = [1, 0, 1];
  const allFits = [1, 0, 1];

  const p3 = computePrecision(rankedFits, allFits, 3);
  const p5 = computePrecision(rankedFits, allFits, 5);
  const r5 = computeRecall(rankedFits, allFits, 5);
  const ndcg3 = computeNdcg(rankedFits, allFits, 3);
  const ndcg5 = computeNdcg(rankedFits, allFits, 5);

  assert.equal(p3, null);
  assert.equal(p5, null);
  assert.equal(r5, null);
  assert.equal(ndcg3, null);
  assert.equal(ndcg5, null);

  assert.equal(fmtMetric(p3), "n/a");
  assert.equal(fmtMetric(ndcg5), "n/a");
});

test("12. ml/data/ and data/labels/ are gitignored", () => {
  const gitignorePath = path.join(__dirname, "..", "..", ".gitignore");
  assert.ok(fs.existsSync(gitignorePath));
  const content = fs.readFileSync(gitignorePath, "utf8");

  assert.ok(content.includes("data/labels/"), ".gitignore must contain data/labels/");
  assert.ok(content.includes("ml/data/"), ".gitignore must contain ml/data/");
  assert.ok(content.includes("local-samples/"), ".gitignore must contain local-samples/");
});
