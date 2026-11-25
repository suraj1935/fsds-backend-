#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { SqliteTalentRepository } = require("../server/talent/repository/sqliteTalentRepository");
const { loadAndValidateLabels } = require("../server/talent/eval/labelLoader");
const { logTestRun } = require("../server/talent/eval/splitManager");
const { createPrng, computeNdcg } = require("../server/talent/eval/metrics");
const { scoreCandidateMatch } = require("../server/talent/matching/candidateMatcher");
const {
  tokenize,
  computeIdf,
  buildTfidfVector,
  cosineSimilarity,
  buildCandidateTextDocument,
  buildJobTextDocument,
} = require("../server/talent/matching/tfidf");
const { isInsideRealDir } = require("./talent-demo");

const REPO_ROOT = path.resolve(__dirname, "..");
const REAL_ROOT = path.resolve(REPO_ROOT, "data", "real");

function parseArgs(argv) {
  let runName = "run-1";
  let dbPath = path.join(REAL_ROOT, "talent-real.db");
  let labelsPath = null;
  let splitPath = null;
  let acceptancePath = path.join(REAL_ROOT, "acceptance.json");
  let targetSet = "dev";
  let confirmTest = false;
  let seed = 42;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--confirm-test") confirmTest = true;
    else if (a.startsWith("--run-name=")) runName = a.slice(11);
    else if (a === "--run-name" && i + 1 < argv.length) runName = argv[++i];
    else if (a.startsWith("--db=")) dbPath = a.slice(5);
    else if (a === "--db" && i + 1 < argv.length) dbPath = argv[++i];
    else if (a.startsWith("--labels=")) labelsPath = a.slice(9);
    else if (a === "--labels" && i + 1 < argv.length) labelsPath = argv[++i];
    else if (a.startsWith("--split=")) splitPath = a.slice(8);
    else if (a === "--split" && i + 1 < argv.length) splitPath = argv[++i];
    else if (a.startsWith("--acceptance=")) acceptancePath = a.slice(13);
    else if (a === "--acceptance" && i + 1 < argv.length) acceptancePath = argv[++i];
    else if (a.startsWith("--set=")) targetSet = a.slice(6).toLowerCase();
    else if (a === "--set" && i + 1 < argv.length) targetSet = argv[++i].toLowerCase();
    else if (a.startsWith("--seed=")) seed = parseInt(a.slice(7), 10);
    else if (a === "--seed" && i + 1 < argv.length) seed = parseInt(argv[++i], 10);
  }

  return { runName, dbPath, labelsPath, splitPath, acceptancePath, targetSet, confirmTest, seed };
}

function formatSummaryMarkdown({ stats, acceptance }) {
  const minShare = typeof acceptance.minTop5ShareOfStrongFit === "number" ? acceptance.minTop5ShareOfStrongFit : 0.6;
  const maxBottom = typeof acceptance.maxStrongFitInBottomHalf === "number" ? acceptance.maxStrongFitInBottomHalf : 0;
  const mustBeatRandom = acceptance.mustBeatRandom !== false;

  const avgTop5Share =
    stats.roleResults.length > 0
      ? stats.roleResults.reduce((s, r) => s + r.top5ShareOfStrong, 0) / stats.roleResults.length
      : 0;
  const totalStrongBottomHalf = stats.roleResults.reduce((s, r) => s + r.strongInBottomHalf, 0);
  const beatsRandom = stats.baselineNdcg5 > stats.randomNdcg5;

  const passTop5 = avgTop5Share >= minShare;
  const passBottom = totalStrongBottomHalf <= maxBottom;
  const passRandom = !mustBeatRandom || beatsRandom;

  const lines = [
    "# Owner Results Summary",
    "",
    `These numbers come from the ${stats.targetSet.toUpperCase()} set only. Because there are few resumes (${stats.resumeCount}), these numbers are rough and should be read as an early check rather than final accuracy.`,
    "",
    "## Overview",
    `- Resumes checked: ${stats.resumeCount}`,
    `- Jobs checked: ${stats.jobCount}`,
    `- Rated resume-job pairs: ${stats.pairCount}`,
    "",
    "## Strong-fit candidates (rating 3) by role",
  ];

  for (const r of stats.roleResults) {
    lines.push(
      `- ${r.jobTitle}: ${r.strongInTop3} of ${r.totalStrong} strong-fit candidates in top 3 (${Math.round(r.top3ShareOfStrong * 100)}%); ${r.strongInTop5} of ${r.totalStrong} in top 5 (${Math.round(r.top5ShareOfStrong * 100)}%); ${r.strongInBottomHalf} in the bottom half.`
    );
  }

  lines.push("");
  lines.push("## Comparison with a random order");
  lines.push(
    `- Our ranking order score (out of 1.000): ${stats.baselineNdcg5.toFixed(3)}`
  );
  lines.push(
    `- Random order score (out of 1.000): ${stats.randomNdcg5.toFixed(3)}`
  );
  lines.push(
    beatsRandom
      ? "- Result: Our ranking beat a random order."
      : "- Result: Our ranking did not beat a random order."
  );

  lines.push("");
  lines.push("## Warnings raised");
  if (stats.warningCounts.length === 0) {
    lines.push("- No warnings were raised.");
  } else {
    for (const w of stats.warningCounts) {
      lines.push(`- ${w.label}: ${w.count} time(s)`);
    }
  }

  lines.push("");
  lines.push("## Acceptance checks");
  lines.push(
    `- [${passTop5 ? "PASS" : "FAIL"}] Average share of strong-fit candidates in top 5: ${Math.round(avgTop5Share * 100)}% (target: at least ${Math.round(minShare * 100)}%)`
  );
  lines.push(
    `- [${passBottom ? "PASS" : "FAIL"}] Strong-fit candidates in the bottom half: ${totalStrongBottomHalf} (target: at most ${maxBottom})`
  );
  lines.push(
    `- [${passRandom ? "PASS" : "FAIL"}] Beats a random order: ${beatsRandom ? "yes" : "no"} (required: ${mustBeatRandom ? "yes" : "no"})`
  );

  return {
    markdown: lines.join("\n") + "\n",
    checks: { passTop5, passBottom, passRandom, allPassed: passTop5 && passBottom && passRandom },
  };
}

function summarizeFromDb({ dbPath, labelsPath, splitPath, targetSet = "dev", confirmTest = false, seed = 42 }) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  db.exec("PRAGMA query_only = ON;");
  const repo = new SqliteTalentRepository(db);

  try {
    const { labels } = loadAndValidateLabels({ csvPath: labelsPath, repo });
    let activePairs = labels;
    if (splitPath && fs.existsSync(splitPath)) {
      const splitData = JSON.parse(fs.readFileSync(splitPath, "utf8"));
      const allowed = new Set(targetSet === "test" ? splitData.testResumes : splitData.devResumes);
      activePairs = labels.filter((p) => allowed.has(p.candidateId));
    }

    if (targetSet === "test") {
      if (!confirmTest) {
        throw new Error("Evaluating the test set requires --confirm-test.");
      }
      logTestRun({ systemName: "owner-summary-baseline-1" });
    }

    const candidates = repo.listCandidates({ excludeErased: true });
    const candidatesMap = new Map(candidates.map((c) => [c.id, c]));
    const jobsMap = new Map(repo.listJobs().map((j) => [j.id, j]));

    const skillsMap = new Map();
    const profilesMap = new Map();
    const corpus = [];
    for (const p of activePairs) {
      if (!skillsMap.has(p.candidateId)) {
        const sk = repo.listCandidateSkills(p.candidateId);
        skillsMap.set(p.candidateId, sk);
        const resList = repo.listResumesByCandidateId(p.candidateId);
        const prof = resList.length > 0 ? repo.getCandidateProfileByResumeId(resList[0].id) : null;
        profilesMap.set(p.candidateId, prof ? prof.profileJson : null);
        corpus.push(tokenize(buildCandidateTextDocument({ profile: prof ? prof.profileJson : null, skills: sk, sections: null })));
      }
    }
    for (const j of jobsMap.values()) {
      corpus.push(tokenize(buildJobTextDocument(j)));
    }
    const idf = computeIdf(corpus);

    const byJob = new Map();
    const warningMap = new Map();
    const rng = createPrng(seed);

    for (const p of activePairs) {
      if (!byJob.has(p.jobId)) byJob.set(p.jobId, []);
      const cand = candidatesMap.get(p.candidateId) || { id: p.candidateId };
      const job = jobsMap.get(p.jobId) || { id: p.jobId, title: p.jobId };
      const sk = skillsMap.get(p.candidateId) || [];
      const prof = profilesMap.get(p.candidateId) || null;
      const candVec = buildTfidfVector(tokenize(buildCandidateTextDocument({ profile: prof, skills: sk, sections: null })), idf);
      const jobVec = buildTfidfVector(tokenize(buildJobTextDocument(job)), idf);
      const sim = cosineSimilarity(jobVec, candVec);

      const mRes = scoreCandidateMatch({
        candidate: cand,
        candidateSkills: sk,
        candidateProfile: prof,
        jobRequirement: job,
        textSimilarity: sim,
      });

      for (const c of mRes.concerns || []) {
        const label = c.split(":")[0].split("(")[0].trim();
        warningMap.set(label, (warningMap.get(label) || 0) + 1);
      }

      byJob.get(p.jobId).push({
        candidateId: p.candidateId,
        fit: p.fit,
        score: mRes.overallScore,
        randScore: rng() * 100,
      });
    }

    const roleResults = [];
    const baseNdcg5Vals = [];
    const randNdcg5Vals = [];

    for (const [jobId, rows] of byJob.entries()) {
      const job = jobsMap.get(jobId) || { title: jobId };
      const sortedBase = [...rows].sort((a, b) => b.score - a.score || a.candidateId.localeCompare(b.candidateId));
      const sortedRand = [...rows].sort((a, b) => b.randScore - a.randScore || a.candidateId.localeCompare(b.candidateId));

      const allFits = rows.map((r) => r.fit);
      const baseN5 = computeNdcg(sortedBase.map((r) => r.fit), allFits, 5);
      const randN5 = computeNdcg(sortedRand.map((r) => r.fit), allFits, 5);
      if (baseN5 !== null) baseNdcg5Vals.push(baseN5);
      if (randN5 !== null) randNdcg5Vals.push(randN5);

      const totalStrong = rows.filter((r) => r.fit === 3).length;
      const strongInTop3 = sortedBase.slice(0, 3).filter((r) => r.fit === 3).length;
      const strongInTop5 = sortedBase.slice(0, 5).filter((r) => r.fit === 3).length;
      const halfStart = Math.floor(sortedBase.length / 2);
      const strongInBottomHalf = sortedBase.slice(halfStart).filter((r) => r.fit === 3).length;

      roleResults.push({
        jobId,
        jobTitle: job.title || jobId,
        totalStrong,
        strongInTop3,
        strongInTop5,
        strongInBottomHalf,
        top3ShareOfStrong: totalStrong > 0 ? strongInTop3 / totalStrong : 1,
        top5ShareOfStrong: totalStrong > 0 ? strongInTop5 / totalStrong : 1,
      });
    }

    const mean = (arr) => (arr.length > 0 ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);
    const warningCounts = Array.from(warningMap.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count);

    return {
      targetSet,
      resumeCount: new Set(activePairs.map((p) => p.candidateId)).size,
      jobCount: byJob.size,
      pairCount: activePairs.length,
      roleResults,
      baselineNdcg5: mean(baseNdcg5Vals),
      randomNdcg5: mean(randNdcg5Vals),
      warningCounts,
    };
  } finally {
    db.close();
  }
}

function runOwnerSummaryCli(options = {}) {
  const logger = options.logger || console;
  const runName = (options.runName || "run-1").replace(/[^a-zA-Z0-9._-]+/g, "-");
  const dbPath = path.resolve(options.dbPath || path.join(REAL_ROOT, "talent-real.db"));
  const outDir = path.resolve(options.outDir || path.join(REAL_ROOT, runName));
  const labelsPath = path.resolve(options.labelsPath || path.join(outDir, "labels.csv"));
  const splitPath = options.splitPath ? path.resolve(options.splitPath) : path.join(outDir, "split.json");
  const acceptancePath = path.resolve(options.acceptancePath || path.join(REAL_ROOT, "acceptance.json"));
  const targetSet = (options.targetSet || "dev").toLowerCase();
  const confirmTest = Boolean(options.confirmTest);

  if (targetSet !== "dev" && targetSet !== "test") {
    const msg = `Error: --set must be 'dev' or 'test'. Got "${targetSet}".`;
    logger.error(msg);
    return { ok: false, error: msg };
  }
  if (targetSet === "test" && !confirmTest) {
    const msg = "Error: scoring the blind test set requires --confirm-test.";
    logger.error(msg);
    return { ok: false, error: msg };
  }

  const acceptance = fs.existsSync(acceptancePath)
    ? JSON.parse(fs.readFileSync(acceptancePath, "utf8"))
    : { minTop5ShareOfStrongFit: 0.6, maxStrongFitInBottomHalf: 0, mustBeatRandom: true };

  let stats = options.fixtureStats || null;
  if (!stats) {
    if (!isInsideRealDir(dbPath)) {
      const msg = `Refused: database "${dbPath}" must be inside data/real/.`;
      logger.error(msg);
      return { ok: false, error: msg };
    }
    if (!fs.existsSync(dbPath)) {
      const msg = `Error: database not found at "${dbPath}".`;
      logger.error(msg);
      return { ok: false, error: msg };
    }
    stats = summarizeFromDb({ dbPath, labelsPath, splitPath, targetSet, confirmTest, seed: options.seed });
  }

  const { markdown, checks } = formatSummaryMarkdown({ stats, acceptance });
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, "summary.md");
  fs.writeFileSync(outPath, markdown, "utf8");
  logger.log(`Wrote owner summary to ${outPath}`);
  return { ok: true, outPath, markdown, checks, stats };
}

if (require.main === module) {
  const res = runOwnerSummaryCli(parseArgs(process.argv.slice(2)));
  if (!res.ok) process.exit(1);
}

module.exports = {
  formatSummaryMarkdown,
  summarizeFromDb,
  runOwnerSummaryCli,
};
