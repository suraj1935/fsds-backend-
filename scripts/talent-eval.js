#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { SqliteTalentRepository } = require("../server/talent/repository/sqliteTalentRepository");
const { loadAndValidateLabels } = require("../server/talent/eval/labelLoader");
const { loadAndValidateScores } = require("../server/talent/eval/scoreLoader");
const { logTestRun } = require("../server/talent/eval/splitManager");
const { evaluateRankings } = require("../server/talent/eval/evaluator");

function parseArgs(args) {
  let labelsPath = null;
  let splitPath = path.join(__dirname, "..", "data", "labels", "split.json");
  let targetSet = "dev";
  let confirmTest = false;
  let scoresPath = null;
  let seed = 42;
  let dbPath = process.env.TALENT_DB_PATH || path.join(__dirname, "..", "data", "talent", "talent.sqlite");

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--confirm-test") {
      confirmTest = true;
    } else if (a.startsWith("--labels=")) {
      labelsPath = a.split("=")[1];
    } else if (a === "--labels" && i + 1 < args.length) {
      labelsPath = args[++i];
    } else if (a.startsWith("--split=")) {
      splitPath = a.split("=")[1];
    } else if (a === "--split" && i + 1 < args.length) {
      splitPath = args[++i];
    } else if (a.startsWith("--set=")) {
      targetSet = a.split("=")[1].toLowerCase();
    } else if (a === "--set" && i + 1 < args.length) {
      targetSet = args[++i].toLowerCase();
    } else if (a.startsWith("--scores=")) {
      scoresPath = a.split("=")[1];
    } else if (a === "--scores" && i + 1 < args.length) {
      scoresPath = args[++i];
    } else if (a.startsWith("--seed=")) {
      seed = parseInt(a.split("=")[1], 10);
    } else if (a === "--seed" && i + 1 < args.length) {
      seed = parseInt(args[++i], 10);
    } else if (a.startsWith("--db=")) {
      dbPath = a.split("=")[1];
    } else if (a === "--db" && i + 1 < args.length) {
      dbPath = args[++i];
    }
  }

  return { labelsPath, splitPath, targetSet, confirmTest, scoresPath, seed, dbPath };
}

function fmtMetric(val) {
  if (val === null || val === undefined) return "n/a";
  if (typeof val === "number") {
    return (Math.round(val * 1000) / 1000).toFixed(3);
  }
  return String(val);
}

async function runEvalCli(options = {}) {
  const { labelsPath, splitPath, targetSet, confirmTest, scoresPath, seed, dbPath } = options;
  const logger = options.logger || console;

  if (!labelsPath) {
    logger.error("Error: --labels <file> is required.");
    return { ok: false, error: "missing labels path" };
  }

  if (targetSet !== "dev" && targetSet !== "test") {
    logger.error(`Error: --set must be either 'dev' or 'test'. Got "${targetSet}".`);
    return { ok: false, error: "invalid set" };
  }

  if (targetSet === "test" && !confirmTest) {
    logger.error(
      "Error: Evaluation on the test set requires the --confirm-test flag. Test set evaluations are logged to prevent data peeking."
    );
    return { ok: false, error: "missing confirm-test flag" };
  }

  if (!fs.existsSync(labelsPath)) {
    logger.error(`Error: Labels file not found at: ${labelsPath}`);
    return { ok: false, error: "labels file not found" };
  }

  if (!fs.existsSync(dbPath)) {
    logger.error(`Error: Database not found at: ${dbPath}`);
    return { ok: false, error: "database not found" };
  }

  const db = new DatabaseSync(dbPath, { readOnly: true });
  db.exec("PRAGMA query_only = ON;");
  const repo = new SqliteTalentRepository(db);

  try {
    // 1. Load and validate labels
    const { labels, skippedEmptyCount, interRaterAgreement } = loadAndValidateLabels({
      csvPath: labelsPath,
      repo,
    });

    if (labels.length === 0) {
      logger.error("Error: No valid labels found in label file.");
      return { ok: false, error: "no labels" };
    }

    logger.log(
      `Loaded ${labels.length} aggregated label pairs (${skippedEmptyCount} empty fit rows skipped).`
    );
    if (interRaterAgreement.multiRaterPairs > 0) {
      logger.log(
        `Multi-rater pairs: ${interRaterAgreement.multiRaterPairs} (Exact match: ${interRaterAgreement.exactAgreementPercent}%, Within 1 point: ${interRaterAgreement.withinOnePercent}%).`
      );
    }

    // 2. Filter by dev/test split
    let splitData = null;
    if (splitPath && fs.existsSync(splitPath)) {
      splitData = JSON.parse(fs.readFileSync(splitPath, "utf8"));
    }

    let activePairs = labels;
    if (splitData) {
      const allowedResumes = new Set(
        targetSet === "test" ? splitData.testResumes : splitData.devResumes
      );
      activePairs = labels.filter((p) => allowedResumes.has(p.candidateId));
      logger.log(
        `Evaluating set "${targetSet}": ${activePairs.length} pairs across ${allowedResumes.size} resumes.`
      );
    } else {
      logger.log(`Evaluating all ${labels.length} labelled pairs (no split.json found).`);
    }

    if (activePairs.length === 0) {
      logger.error(`Error: No labelled pairs found for set "${targetSet}".`);
      return { ok: false, error: "empty set pairs" };
    }

    // 3. Log test run if evaluating test set
    if (targetSet === "test") {
      logTestRun({
        systemName: scoresPath ? `outside-model (${path.basename(scoresPath)})` : "baseline-1",
      });
      logger.log("Logged test run to data/labels/test-runs.log.");
    }

    // 4. Preload candidates and jobs
    const candidatesMap = new Map();
    for (const c of repo.listCandidates({ excludeErased: true })) {
      candidatesMap.set(c.id, c);
    }

    const jobsMap = new Map();
    for (const j of repo.listJobs()) {
      jobsMap.set(j.id, j);
    }

    // Preload candidate skills and profiles
    const candidateSkillsMap = new Map();
    const candidateProfilesMap = new Map();
    const resumeSectionsMap = new Map();

    const distinctCands = Array.from(new Set(activePairs.map((p) => p.candidateId)));
    for (const candId of distinctCands) {
      const skills = repo.listCandidateSkills(candId);
      candidateSkillsMap.set(candId, skills);

      const resumes = repo.listResumesByCandidateId(candId);
      if (resumes.length > 0) {
        const latestResume = resumes[0];
        const prof = repo.getCandidateProfileByResumeId(latestResume.id);
        if (prof) {
          candidateProfilesMap.set(candId, prof);
        }
      }
    }

    // 5. Outside scores if provided
    let outsideScoresMap = null;
    if (scoresPath) {
      outsideScoresMap = loadAndValidateScores({
        csvPath: scoresPath,
        expectedPairs: activePairs,
        validCandidatesMap: candidatesMap,
        validJobsMap: jobsMap,
      });
      logger.log(`Loaded ${outsideScoresMap.size} outside model prediction scores from: ${scoresPath}`);
    }

    // 6. Run evaluation
    const evalResults = evaluateRankings({
      labelledPairs: activePairs,
      candidatesMap,
      jobsMap,
      candidateSkillsMap,
      candidateProfilesMap,
      resumeSectionsMap,
      outsideScoresMap,
      seed,
    });

    // 7. Print results
    logger.log(`\n================ EVALUATION RESULTS (Set: ${targetSet.toUpperCase()}) ================`);

    for (const [systemName, sysRes] of Object.entries(evalResults)) {
      logger.log(`\n--- System: ${systemName} ---`);
      const tableRows = sysRes.jobs.map((j) => ({
        Job: j.jobTitle.length > 28 ? j.jobTitle.slice(0, 25) + "..." : j.jobTitle,
        Pairs: j.pairCount,
        Resumes: j.resumeCount,
        "NDCG@3": fmtMetric(j.ndcg3),
        "NDCG@5": fmtMetric(j.ndcg5),
        "P@3": fmtMetric(j.p3),
        "P@5": fmtMetric(j.p5),
        "R@5": fmtMetric(j.r5),
        Spearman: fmtMetric(j.spearman),
      }));

      if (typeof logger.table === "function") {
        logger.table(tableRows);
      } else {
        console.table(tableRows);
      }

      const o = sysRes.overall;
      const ci = sysRes.ndcg5Interval;
      const ciStr = `[${fmtMetric(ci.low)}, ${fmtMetric(ci.high)}]`;
      logger.log(
        `Overall (across ${sysRes.jobs.length} jobs, ${o.totalPairs} pairs, ${o.totalResumes} resumes):`
      );
      logger.log(
        `  NDCG@3: ${fmtMetric(o.ndcg3)} | NDCG@5: ${fmtMetric(o.ndcg5)} (95% CI: ${ciStr})`
      );
      logger.log(
        `  P@3: ${fmtMetric(o.p3)} | P@5: ${fmtMetric(o.p5)} | R@5: ${fmtMetric(o.r5)} | Spearman: ${fmtMetric(o.spearman)}`
      );
    }

    return { ok: true, evalResults, set: targetSet };
  } finally {
    db.close();
  }
}

if (require.main === module) {
  const opts = parseArgs(process.argv.slice(2));
  runEvalCli(opts).catch((err) => {
    console.error("Evaluation CLI error:", err.message);
    process.exit(1);
  });
}

module.exports = {
  runEvalCli,
  parseArgs,
  fmtMetric,
};
