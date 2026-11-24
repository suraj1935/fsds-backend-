"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const https = require("node:https");
const net = require("node:net");
const dns = require("node:dns");
const { DatabaseSync } = require("node:sqlite");

const {
  scoreCandidateMatch,
  assertJobEligibleForMatching,
  rankCandidatesForJob,
  MATCHER_VERSION,
  WEIGHT_MUST_HAVE,
  WEIGHT_NICE_TO_HAVE,
  WEIGHT_EXPERIENCE,
  WEIGHT_TEXT_SIMILARITY,
} = require("../../server/talent/matching");

const {
  tokenize,
  computeSublinearTf,
  computeIdf,
  buildTfidfVector,
  cosineSimilarity,
} = require("../../server/talent/matching/tfidf");

const { saveRankedMatchResults, runMatchCli } = require("../../scripts/talent-match");
const { SqliteTalentRepository } = require("../../server/talent/repository/sqliteTalentRepository");
const { InMemoryTalentRepository } = require("../../server/talent/repository/inMemoryTalentRepository");
const { runMigrations } = require("../../server/talent/db/migrator");

test("1. Candidate with all must-haves ranks above one missing a must-have, and missing skill is named", () => {
  const job = {
    id: "job-py-sql",
    title: "Senior Backend Developer",
    status: "open",
    confirmed: true,
    mustHaveSkills: ["Python", "SQL"],
    niceToHaveSkills: ["Docker"],
    minExperienceYears: 4,
  };

  const candA = { id: "cand-full", name: "Candidate All", experienceYears: 5 };
  const skillsA = [{ skill: "Python" }, { skill: "SQL" }, { skill: "Docker" }];

  const candB = { id: "cand-missing", name: "Candidate Missing", experienceYears: 5 };
  const skillsB = [{ skill: "Python" }, { skill: "Docker" }]; // missing SQL

  const skillsMap = new Map([
    [candA.id, skillsA],
    [candB.id, skillsB],
  ]);

  const rankings = rankCandidatesForJob({
    candidates: [candB, candA],
    candidateSkillsMap: skillsMap,
    jobRequirement: job,
  });

  assert.equal(rankings.length, 2);
  assert.equal(rankings[0].candidateId, "cand-full", "Candidate with all must-haves ranks first");
  assert.equal(rankings[1].candidateId, "cand-missing", "Candidate missing a must-have ranks second");

  // Missing skill is named in concerns
  const missingCandResult = rankings.find((r) => r.candidateId === "cand-missing");
  assert.ok(missingCandResult);
  assert.ok(
    missingCandResult.concerns.some((c) => c.includes("Missing must-have: SQL")),
    `Expected concern mentioning 'Missing must-have: SQL', got: ${missingCandResult.concerns.join("; ")}`
  );
  assert.deepEqual(missingCandResult.missingMust, ["SQL"]);
});

test("2. Experience below minimum lowers score; experience not stated does not lower and adds concern", () => {
  const job = {
    id: "job-exp-test",
    title: "Java Architect",
    status: "open",
    confirmed: true,
    mustHaveSkills: ["Java"],
    niceToHaveSkills: [],
    minExperienceYears: 5,
  };

  const candMet = { id: "c-met", experienceYears: 6 };
  const candBelow = { id: "c-below", experienceYears: 2 }; // 2 / 5 = 40%
  const candUnstated = { id: "c-unstated", experienceYears: null }; // not stated

  const skills = [{ skill: "Java" }];
  const skillsMap = new Map([
    ["c-met", skills],
    ["c-below", skills],
    ["c-unstated", skills],
  ]);

  const rankings = rankCandidatesForJob({
    candidates: [candBelow, candUnstated, candMet],
    candidateSkillsMap: skillsMap,
    jobRequirement: job,
  });

  const resMet = rankings.find((r) => r.candidateId === "c-met");
  const resBelow = rankings.find((r) => r.candidateId === "c-below");
  const resUnstated = rankings.find((r) => r.candidateId === "c-unstated");

  // Met experience gets full experience credit (100)
  assert.equal(resMet.scoreBreakdown.experienceScore, 100);
  assert.equal(resMet.experienceResult.status, "met");

  // Below experience gets partial credit (40)
  assert.equal(resBelow.scoreBreakdown.experienceScore, 40);
  assert.equal(resBelow.experienceResult.status, "below");
  assert.ok(resBelow.overallScore < resMet.overallScore, "Experience below minimum lowers the overall score");
  assert.ok(
    resBelow.concerns.some((c) => c.includes("Below minimum experience (stated 2, needs 5)")),
    "Concern states gap accurately"
  );

  // Unstated experience is neutral (score null, weight 0) + concern note
  assert.equal(resUnstated.scoreBreakdown.experienceScore, null);
  assert.equal(resUnstated.experienceResult.status, "not_stated");
  assert.ok(
    resUnstated.concerns.includes("Experience not stated"),
    "Unstated experience adds an 'Experience not stated' concern"
  );
});

test("3. Job with no must-haves is flagged with a concern", () => {
  const jobNoMust = {
    id: "job-no-must",
    title: "Generalist Engineer",
    status: "open",
    confirmed: true,
    mustHaveSkills: [],
    niceToHaveSkills: ["Docker", "Git"],
    minExperienceYears: null,
  };

  const cand = { id: "c-1", experienceYears: 3 };
  const skillsMap = new Map([["c-1", [{ skill: "Docker" }]]]);

  const rankings = rankCandidatesForJob({
    candidates: [cand],
    candidateSkillsMap: skillsMap,
    jobRequirement: jobNoMust,
  });

  assert.equal(rankings.length, 1);
  const result = rankings[0];
  assert.ok(
    result.concerns.some((c) => c.includes("Job has no must-have skills specified")),
    "Flagged with no-must-haves concern"
  );
  assert.ok(result.overallScore > 0, "Scores on nice-to-have skills and other components");
});

test("4. TF-IDF is deterministic and gives higher value for closer document", () => {
  const jobDoc = "Salesforce Apex development custom Lightning Web Components CRM integrations";
  const docClose = "Extensive hands-on experience in Salesforce Apex development and custom Lightning Web Components";
  const docDistant = "Python data science machine learning model training demand forecasting";

  const corpus = [tokenize(docClose), tokenize(docDistant), tokenize(jobDoc)];
  const idf = computeIdf(corpus);

  const vecJob = buildTfidfVector(tokenize(jobDoc), idf);
  const vecClose = buildTfidfVector(tokenize(docClose), idf);
  const vecDistant = buildTfidfVector(tokenize(docDistant), idf);

  const simClose1 = cosineSimilarity(vecJob, vecClose);
  const simClose2 = cosineSimilarity(vecJob, vecClose);
  const simDistant = cosineSimilarity(vecJob, vecDistant);

  // Determinism
  assert.equal(simClose1, simClose2, "TF-IDF similarity must be 100% deterministic");

  // Closer document scores strictly higher
  assert.ok(simClose1 > simDistant, `Close document (${simClose1}) should score higher than distant document (${simDistant})`);
  assert.ok(simClose1 > 0.4, "Close document has meaningful similarity");
  assert.equal(simDistant, 0, "Disjoint document has 0 similarity");
});

test("5. Erased candidates are excluded from matching", () => {
  const job = {
    id: "job-sec",
    title: "Cyber Security Specialist",
    status: "open",
    confirmed: true,
    mustHaveSkills: ["CyberArk"],
  };

  const candActive = { id: "cand-active", name: "Active User", erasedAt: null };
  const candErasedDate = { id: "cand-erased-date", name: "Old Name", erasedAt: "2026-11-20T10:00:00Z" };
  const candErasedName = { id: "cand-erased-name", name: "Erased", erasedAt: null };

  const skillsMap = new Map([
    ["cand-active", [{ skill: "CyberArk" }]],
    ["cand-erased-date", [{ skill: "CyberArk" }]],
    ["cand-erased-name", [{ skill: "CyberArk" }]],
  ]);

  const rankings = rankCandidatesForJob({
    candidates: [candActive, candErasedDate, candErasedName],
    candidateSkillsMap: skillsMap,
    jobRequirement: job,
  });

  assert.equal(rankings.length, 1);
  assert.equal(rankings[0].candidateId, "cand-active");
});

test("6. Draft or unconfirmed job is refused with a clear error", () => {
  const draftJob = {
    id: "job-draft",
    title: "Draft Position",
    status: "draft",
    confirmed: false,
    mustHaveSkills: ["Python"],
  };

  assert.throws(
    () => {
      rankCandidatesForJob({
        candidates: [{ id: "c1" }],
        jobRequirement: draftJob,
      });
    },
    (err) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /not eligible for matching/);
      assert.match(err.message, /Only open and confirmed jobs can be matched/);
      return true;
    }
  );
});

test("7. Stored evidence contains no names, emails, phones, or resume text", () => {
  const repo = new InMemoryTalentRepository();

  const job = {
    id: "job-priv",
    title: "Data Analyst",
    status: "open",
    confirmed: true,
    mustHaveSkills: ["SQL"],
    niceToHaveSkills: ["Power BI"],
    minExperienceYears: 3,
  };

  const cand = {
    id: "cand-pii-safe",
    name: "Sensitive Candidate Name",
    email: "sensitive@example.com",
    phone: "+1-555-123-4567",
    experienceYears: 4,
  };

  const skillsMap = new Map([["cand-pii-safe", [{ skill: "SQL" }]]]);

  const ranked = rankCandidatesForJob({
    candidates: [cand],
    candidateSkillsMap: skillsMap,
    jobRequirement: job,
  });

  saveRankedMatchResults(repo, ranked);

  const stored = repo.listMatchResultsByJobId("job-priv");
  assert.equal(stored.length, 1);
  const result = stored[0];

  const evidenceStr = JSON.stringify(result.evidence);

  // Evidence must contain skill names, counts and numbers only
  assert.ok(evidenceStr.includes("matchedMustCount"));
  assert.ok(evidenceStr.includes("totalSkillsCount"));

  // Check that NO PII exists anywhere in the stored record
  assert.ok(!evidenceStr.includes("Sensitive Candidate Name"));
  assert.ok(!evidenceStr.includes("sensitive@example.com"));
  assert.ok(!evidenceStr.includes("+1-555-123-4567"));
  assert.ok(!evidenceStr.includes("example.com"));
});

test("8. Saving twice is idempotent", () => {
  const repo = new InMemoryTalentRepository();

  const job = {
    id: "job-idem",
    title: "Cloud Consultant",
    status: "open",
    confirmed: true,
    mustHaveSkills: ["Docker"],
    niceToHaveSkills: [],
    minExperienceYears: 2,
  };

  const cand = { id: "c-idem", experienceYears: 3 };
  const skillsMap = new Map([["c-idem", [{ skill: "Docker" }]]]);

  const ranked = rankCandidatesForJob({
    candidates: [cand],
    candidateSkillsMap: skillsMap,
    jobRequirement: job,
  });

  // Run 1: created
  const save1 = saveRankedMatchResults(repo, ranked);
  assert.equal(save1.created, 1);
  assert.equal(save1.unchanged, 0);

  // Run 2: unchanged
  const save2 = saveRankedMatchResults(repo, ranked);
  assert.equal(save2.created, 0);
  assert.equal(save2.unchanged, 1);

  const results = repo.listMatchResultsByJobId("job-idem");
  assert.equal(results.length, 1);
});

test("9. Ties break stably by candidate id", () => {
  const job = {
    id: "job-tie",
    title: "Node.js Developer",
    status: "open",
    confirmed: true,
    mustHaveSkills: ["Node.js"],
    niceToHaveSkills: [],
    minExperienceYears: 3,
  };

  // Two candidates with identical skills and experience
  const candZ = { id: "cand-zz", experienceYears: 3 };
  const candA = { id: "cand-aa", experienceYears: 3 };

  const skillsMap = new Map([
    ["cand-zz", [{ skill: "Node.js" }]],
    ["cand-aa", [{ skill: "Node.js" }]],
  ]);

  const rankings = rankCandidatesForJob({
    candidates: [candZ, candA],
    candidateSkillsMap: skillsMap,
    jobRequirement: job,
  });

  assert.equal(rankings.length, 2);
  assert.equal(rankings[0].overallScore, rankings[1].overallScore, "Scores must be identical");
  assert.equal(rankings[0].candidateId, "cand-aa", "cand-aa must rank before cand-zz due to alphabetical tie-breaking");
  assert.equal(rankings[1].candidateId, "cand-zz");
});

test("10. No network calls during matching execution", () => {
  const originalFetch = global.fetch;
  const originalHttpRequest = http.request;
  const originalHttpsRequest = https.request;
  const originalNetConnect = net.connect;

  let networkAttempted = false;
  const networkTrap = () => {
    networkAttempted = true;
    throw new Error("Network call forbidden during matching execution.");
  };

  global.fetch = networkTrap;
  http.request = networkTrap;
  https.request = networkTrap;
  net.connect = networkTrap;

  try {
    const job = {
      id: "job-net-safe",
      title: "Network Security Engineer",
      status: "open",
      confirmed: true,
      mustHaveSkills: ["Python", "SQL"],
      niceToHaveSkills: ["Docker"],
      minExperienceYears: 5,
    };

    const cand = { id: "c-net", experienceYears: 5 };
    const skillsMap = new Map([["c-net", [{ skill: "Python" }, { skill: "SQL" }]]]);

    const rankings = rankCandidatesForJob({
      candidates: [cand],
      candidateSkillsMap: skillsMap,
      jobRequirement: job,
    });

    assert.equal(rankings.length, 1);
    assert.equal(networkAttempted, false, "No network call should be triggered during matching");
  } finally {
    global.fetch = originalFetch;
    http.request = originalHttpRequest;
    https.request = originalHttpsRequest;
    net.connect = originalNetConnect;
  }
});

test("11. Stored scores can be reproduced from the stored components", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  runMigrations(db);

  const repo = new SqliteTalentRepository(db);

  // Create job and candidate rows in sqlite to satisfy foreign keys
  const job = repo.createJob({
    id: "job-repro",
    title: "Fullstack Architect",
    status: "open",
    confirmed: true,
    mandatorySkills: ["React", "Node.js"],
    preferredSkills: ["PostgreSQL"],
    minimumExperience: 4,
  });

  const cand = repo.createCandidate({
    id: "cand-repro",
    name: "Reproducible Candidate",
    email: "repro@example.com",
    experienceYears: 4,
  });

  const skillsMap = new Map([
    ["cand-repro", [{ skill: "React" }, { skill: "Node.js" }, { skill: "PostgreSQL" }]],
  ]);

  const ranked = rankCandidatesForJob({
    candidates: [cand],
    candidateSkillsMap: skillsMap,
    jobRequirement: {
      ...job,
      mustHaveSkills: job.mandatorySkills,
      niceToHaveSkills: job.preferredSkills,
      minExperienceYears: job.minimumExperience,
      confirmed: true,
    },
  });

  saveRankedMatchResults(repo, ranked);

  const stored = repo.listMatchResultsByJobId("job-repro")[0];
  assert.ok(stored);

  const b = stored.scoreBreakdown;
  const w = b.weights;

  // Recompute score from components
  const recomputed =
    (b.mustHaveScore * w.mustHave) +
    (b.niceToHaveScore * w.niceToHave) +
    (b.experienceScore * w.experience) +
    (b.textSimilarityScore * w.textSimilarity);

  const roundedRecomputed = Math.min(100, Math.max(0, Math.round(recomputed * 10) / 10));

  assert.equal(
    stored.overallScore,
    roundedRecomputed,
    `Stored score (${stored.overallScore}) must reproduce exactly from component scores (${roundedRecomputed})`
  );

  db.close();
});

test("12. Match CLI: refuses non-existent DB, refuses draft job, displays rankings and supports --save", async () => {
  const silentLogger = { log: () => {}, error: () => {}, table: () => {} };

  // 1. Database does not exist
  const resNoDb = await runMatchCli({
    dbPath: "non-existent-db-path-123.sqlite",
    jobId: "any-job",
    logger: silentLogger,
  });
  assert.equal(resNoDb.ok, true);
  assert.equal(resNoDb.databaseExists, false);

  // 2. Setup temp SQLite database
  const os = require("node:os");
  const path = require("node:path");
  const fs = require("node:fs");
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-match-cli-"));
  const tmpDbPath = path.join(tmpDir, "temp-match.sqlite");

  try {
    const db = new DatabaseSync(tmpDbPath);
    db.exec("PRAGMA foreign_keys = ON;");
    runMigrations(db);
    const repo = new SqliteTalentRepository(db);

    // Create a draft job and an open job
    repo.createJob({
      id: "job-draft-cli",
      title: "Draft Frontend Role",
      status: "draft",
      mandatorySkills: ["React"],
    });

    const openJob = repo.createJob({
      id: "job-open-cli",
      title: "Open Backend Role",
      status: "open",
      mandatorySkills: ["Node.js"],
      minimumExperience: 3,
    });

    // Create candidate
    repo.createCandidate({
      id: "cand-cli-1",
      name: "Secret Real Name",
      email: "secret@example.com",
      experienceYears: 4,
    });
    repo.createCandidateSkill({
      candidateId: "cand-cli-1",
      skill: "Node.js",
      category: "Programming Languages and Core Stacks",
    });

    db.close();

    // 3. Draft job is refused
    const resDraft = await runMatchCli({
      dbPath: tmpDbPath,
      jobId: "job-draft-cli",
      logger: silentLogger,
    });
    assert.equal(resDraft.ok, false);
    assert.match(resDraft.error, /not eligible for matching/);

    // 4. Open job succeeds, names hidden by default
    const resOpen = await runMatchCli({
      dbPath: tmpDbPath,
      jobId: "job-open-cli",
      save: false,
      showNames: false,
      logger: silentLogger,
    });
    assert.equal(resOpen.ok, true);
    assert.equal(resOpen.rankings.length, 1);
    assert.equal(resOpen.rankings[0].candidateId, "cand-cli-1");

    // 5. Open job with --save persists match_results
    const resSave = await runMatchCli({
      dbPath: tmpDbPath,
      jobId: "job-open-cli",
      save: true,
      logger: silentLogger,
    });
    assert.equal(resSave.ok, true);
    assert.ok(resSave.saveSummary);
    assert.equal(resSave.saveSummary.created, 1);

    // Verify row in DB
    const verifyDb = new DatabaseSync(tmpDbPath, { readOnly: true });
    const verifyRepo = new SqliteTalentRepository(verifyDb);
    const matches = verifyRepo.listMatchResultsByJobId("job-open-cli");
    assert.equal(matches.length, 1);
    assert.equal(matches[0].candidateId, "cand-cli-1");
    assert.equal(matches[0].overallScore >= 0, true);
    verifyDb.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("13. Ambiguous skill match adds a check context concern", () => {
  const job = {
    id: "job-spring-check",
    title: "Java Backend Engineer",
    status: "open",
    confirmed: true,
    mustHaveSkills: ["Java", "Spring Framework"],
    niceToHaveSkills: [],
    minExperienceYears: 3,
  };

  const candWithSpring = { id: "cand-spring", experienceYears: 4 };
  const candNormal = { id: "cand-normal", experienceYears: 4 };

  const skillsMap = new Map([
    ["cand-spring", [{ skill: "Java" }, { skill: "Spring Framework" }]],
    ["cand-normal", [{ skill: "Java" }]],
  ]);

  const rankings = rankCandidatesForJob({
    candidates: [candWithSpring, candNormal],
    candidateSkillsMap: skillsMap,
    jobRequirement: job,
  });

  const resSpring = rankings.find((r) => r.candidateId === "cand-spring");
  assert.ok(resSpring);
  assert.ok(
    resSpring.concerns.includes("Matched an ambiguous skill: Spring Framework, check context"),
    `Expected ambiguous skill concern, got: ${resSpring.concerns.join("; ")}`
  );

  const resNormal = rankings.find((r) => r.candidateId === "cand-normal");
  assert.ok(resNormal);
  assert.ok(
    !resNormal.concerns.some((c) => c.includes("ambiguous skill")),
    "Candidate without ambiguous skill must not have ambiguous skill concern"
  );
});

test("14. Candidate with zero detected skills scores 0 on skills and gets a no skills detected concern", () => {
  const job = {
    id: "job-skills-zero",
    title: "Cloud Backend Engineer",
    status: "open",
    confirmed: true,
    mustHaveSkills: ["Go", "Kubernetes"],
    niceToHaveSkills: ["Docker"],
    minExperienceYears: 2,
  };

  const candEmpty = { id: "cand-empty", experienceYears: 3 };
  const skillsMap = new Map([["cand-empty", []]]);

  const rankings = rankCandidatesForJob({
    candidates: [candEmpty],
    candidateSkillsMap: skillsMap,
    jobRequirement: job,
  });

  assert.equal(rankings.length, 1);
  const r = rankings[0];

  assert.equal(r.scoreBreakdown.mustHaveScore, 0, "Must-have score must be 0 for candidate with 0 skills");
  assert.equal(r.scoreBreakdown.niceToHaveScore, 0, "Nice-to-have score must be 0 for candidate with 0 skills");
  assert.ok(
    r.concerns.includes("No skills detected in resume"),
    `Expected 'No skills detected in resume' concern, got: ${r.concerns.join("; ")}`
  );
});

test("15. TF-IDF math: empty doc gives 0 similarity, identical gives 1.0, sublinear TF and smooth IDF behave correctly", () => {
  // 1. Empty document gives 0 similarity
  const emptyTokens = tokenize("");
  assert.deepEqual(emptyTokens, []);
  const sampleTokens = tokenize("salesforce apex lightning developer");
  const corpus = [emptyTokens, sampleTokens];
  const idf = computeIdf(corpus);

  const emptyVec = buildTfidfVector(emptyTokens, idf);
  const sampleVec = buildTfidfVector(sampleTokens, idf);
  const simWithEmpty = cosineSimilarity(sampleVec, emptyVec);
  assert.equal(simWithEmpty, 0, "Cosine similarity with empty document must be 0");

  // 2. Identical non-empty documents give 1.0
  const simIdentical = cosineSimilarity(sampleVec, sampleVec);
  assert.ok(Math.abs(simIdentical - 1.0) < 1e-9, `Cosine similarity of identical docs must be 1.0, got ${simIdentical}`);

  // 3. Sublinear TF: tf(term) = 1 + ln(freq) for freq > 0, and 0 for freq = 0
  const tokensRepeated = ["java", "java", "java", "sql"];
  const tf = computeSublinearTf(tokensRepeated);
  assert.equal(tf.get("missing"), undefined);
  assert.equal(tf.get("sql"), 1 + Math.log(1)); // 1.0
  assert.equal(tf.get("java"), 1 + Math.log(3)); // 1 + ln(3) ≈ 2.0986
  assert.ok(tf.get("java") > tf.get("sql"), "Term with higher frequency has higher TF");
  assert.ok(tf.get("java") < 3, "Sublinear TF grows slower than raw frequency (1 + ln(3) < 3)");

  // 4. Smooth IDF: idf = ln((1 + N) / (1 + df)) + 1
  // Document A: ["java", "react"], Document B: ["java", "python"]
  // N = 2. "java" df = 2, "python" df = 1.
  const docA = ["java", "react"];
  const docB = ["java", "python"];
  const smoothIdf = computeIdf([docA, docB]);
  const expectedIdfJava = Math.log((1 + 2) / (1 + 2)) + 1; // ln(1) + 1 = 1.0
  const expectedIdfPython = Math.log((1 + 2) / (1 + 1)) + 1; // ln(1.5) + 1 ≈ 1.405
  assert.ok(Math.abs(smoothIdf.get("java") - expectedIdfJava) < 1e-9);
  assert.ok(Math.abs(smoothIdf.get("python") - expectedIdfPython) < 1e-9);
  assert.ok(smoothIdf.get("python") > smoothIdf.get("java"), "Rare term has higher IDF than ubiquitous term");
});

test("16. Full match run with fetch, http, https, net and dns stubbed to throw", () => {
  const originalFetch = global.fetch;
  const originalHttpRequest = http.request;
  const originalHttpGet = http.get;
  const originalHttpsRequest = https.request;
  const originalHttpsGet = https.get;
  const originalNetConnect = net.connect;
  const originalNetCreateConnection = net.createConnection;
  const originalDnsLookup = dns.lookup;
  const originalDnsResolve = dns.resolve;

  const throwOnNetwork = () => {
    throw new Error("Forbidden network/DNS call attempted during pure matching run.");
  };

  global.fetch = throwOnNetwork;
  http.request = throwOnNetwork;
  http.get = throwOnNetwork;
  https.request = throwOnNetwork;
  https.get = throwOnNetwork;
  net.connect = throwOnNetwork;
  net.createConnection = throwOnNetwork;
  dns.lookup = throwOnNetwork;
  dns.resolve = throwOnNetwork;

  try {
    const job = {
      id: "job-net-full",
      title: "Network Security Engineer",
      status: "open",
      confirmed: true,
      mustHaveSkills: ["Python", "SQL"],
      niceToHaveSkills: ["Docker"],
      minExperienceYears: 5,
    };

    const cand1 = { id: "c-net-1", experienceYears: 5 };
    const cand2 = { id: "c-net-2", experienceYears: 3 };
    const skillsMap = new Map([
      ["c-net-1", [{ skill: "Python" }, { skill: "SQL" }]],
      ["c-net-2", [{ skill: "Python" }, { skill: "Docker" }]],
    ]);
    const candidateProfilesMap = new Map([
      ["c-net-1", { summary: "Experienced backend engineer specializing in Python and SQL databases." }],
      ["c-net-2", { summary: "Junior developer working with Docker and basic Python scripts." }],
    ]);

    // Full match run: corpus building, TF-IDF calculation, pure scoring and ranking
    const rankings = rankCandidatesForJob({
      candidates: [cand1, cand2],
      candidateSkillsMap: skillsMap,
      candidateProfilesMap,
      jobRequirement: job,
    });

    assert.equal(rankings.length, 2);
    assert.equal(rankings[0].candidateId, "c-net-1");

    // Also verify saving to an in-memory repository succeeds with zero network calls
    const repo = new InMemoryTalentRepository();
    const saveSummary = saveRankedMatchResults(repo, rankings);
    assert.equal(saveSummary.created, 2);
  } finally {
    global.fetch = originalFetch;
    http.request = originalHttpRequest;
    http.get = originalHttpGet;
    https.request = originalHttpsRequest;
    https.get = originalHttpsGet;
    net.connect = originalNetConnect;
    net.createConnection = originalNetCreateConnection;
    dns.lookup = originalDnsLookup;
    dns.resolve = originalDnsResolve;
  }
});

test("17. Running --save twice leaves the row count and the stored values unchanged the second time", async () => {
  const os = require("node:os");
  const path = require("node:path");
  const fs = require("node:fs");
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-match-twice-"));
  const tmpDbPath = path.join(tmpDir, "temp-match.sqlite");

  try {
    const db = new DatabaseSync(tmpDbPath);
    db.exec("PRAGMA foreign_keys = ON;");
    runMigrations(db);
    const repo = new SqliteTalentRepository(db);

    repo.createJob({
      id: "job-twice",
      title: "DevOps Engineer",
      status: "open",
      mandatorySkills: ["Kubernetes", "Terraform"],
      minimumExperience: 4,
    });

    repo.createCandidate({
      id: "cand-twice-1",
      name: "Twice Candidate",
      email: "twice@example.com",
      experienceYears: 5,
    });
    repo.createCandidateSkill({
      candidateId: "cand-twice-1",
      skill: "Kubernetes",
      category: "Cloud, Infrastructure, and DevOps",
    });

    db.close();

    const silentLogger = { log: () => {}, error: () => {}, table: () => {} };

    // Run 1: --save creates 1 record
    const res1 = await runMatchCli({
      dbPath: tmpDbPath,
      jobId: "job-twice",
      save: true,
      logger: silentLogger,
    });
    assert.equal(res1.ok, true);
    assert.equal(res1.saveSummary.created, 1);
    assert.equal(res1.saveSummary.unchanged, 0);

    // Read stored values after Run 1
    const dbRead1 = new DatabaseSync(tmpDbPath, { readOnly: true });
    const repoRead1 = new SqliteTalentRepository(dbRead1);
    const rows1 = repoRead1.listMatchResultsByJobId("job-twice");
    assert.equal(rows1.length, 1);
    const record1 = JSON.parse(JSON.stringify(rows1[0]));
    dbRead1.close();

    // Run 2: --save leaves records unchanged
    const res2 = await runMatchCli({
      dbPath: tmpDbPath,
      jobId: "job-twice",
      save: true,
      logger: silentLogger,
    });
    assert.equal(res2.ok, true);
    assert.equal(res2.saveSummary.created, 0);
    assert.equal(res2.saveSummary.updated, 0);
    assert.equal(res2.saveSummary.unchanged, 1);

    // Read stored values after Run 2
    const dbRead2 = new DatabaseSync(tmpDbPath, { readOnly: true });
    const repoRead2 = new SqliteTalentRepository(dbRead2);
    const rows2 = repoRead2.listMatchResultsByJobId("job-twice");
    assert.equal(rows2.length, 1, "Row count must remain exactly 1 after running --save twice");
    const record2 = JSON.parse(JSON.stringify(rows2[0]));
    dbRead2.close();

    // Stored values must be completely identical
    assert.equal(record2.id, record1.id);
    assert.equal(record2.overallScore, record1.overallScore);
    assert.deepEqual(record2.matchedSkills, record1.matchedSkills);
    assert.deepEqual(record2.missingMandatorySkills, record1.missingMandatorySkills);
    assert.deepEqual(record2.concerns, record1.concerns);
    assert.deepEqual(record2.scoreBreakdown, record1.scoreBreakdown);
    assert.deepEqual(record2.evidence, record1.evidence);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("18. Neutral unstated experience: rescaled weights sum to 1, meeting minimum never scores lower, stored score reproduces", () => {
  const job = {
    id: "job-neutral-exp",
    title: "Senior Cloud Architect",
    status: "open",
    confirmed: true,
    mustHaveSkills: ["AWS", "Terraform"],
    niceToHaveSkills: ["Docker"],
    minExperienceYears: 5,
  };

  const candStated = { id: "c-stated", experienceYears: 5 };
  const candUnstated = { id: "c-unstated", experienceYears: null };

  const skillsMap = new Map([
    ["c-stated", [{ skill: "AWS" }, { skill: "Docker" }]],
    ["c-unstated", [{ skill: "AWS" }, { skill: "Docker" }]],
  ]);

  const rankings = rankCandidatesForJob({
    candidates: [candStated, candUnstated],
    candidateSkillsMap: skillsMap,
    jobRequirement: job,
  });

  const resStated = rankings.find((r) => r.candidateId === "c-stated");
  const resUnstated = rankings.find((r) => r.candidateId === "c-unstated");

  // Candidate who states required years never scores lower than otherwise identical candidate with unstated experience
  assert.ok(
    resStated.overallScore >= resUnstated.overallScore,
    `Stated experience candidate (${resStated.overallScore}) must score >= unstated candidate (${resUnstated.overallScore})`
  );

  // Rescaled weights sum to 1
  const w = resUnstated.scoreBreakdown.weights;
  assert.equal(w.experience, 0);
  const totalWeight = w.mustHave + w.niceToHave + w.experience + w.textSimilarity;
  assert.ok(Math.abs(totalWeight - 1.0) < 1e-9, `Rescaled weights must sum to 1, got ${totalWeight}`);

  // Stored score can be reproduced from the stored components
  const b = resUnstated.scoreBreakdown;
  const recomputed =
    b.mustHaveScore * w.mustHave +
    b.niceToHaveScore * w.niceToHave +
    ((b.experienceScore || 0) * w.experience) +
    b.textSimilarityScore * w.textSimilarity;
  const rounded = Math.min(100, Math.max(0, Math.round(recomputed * 10) / 10));
  assert.equal(resUnstated.overallScore, rounded, "Stored score must reproduce from components");

  // idfDocCount in evidence
  const ev = resUnstated.evidence.find((e) => e.type === "text_similarity");
  assert.ok(ev);
  assert.equal(typeof ev.idfDocCount, "number");
  assert.equal(ev.idfDocCount, 3, "idfDocCount should equal corpus length (2 candidates + 1 job)");
});

