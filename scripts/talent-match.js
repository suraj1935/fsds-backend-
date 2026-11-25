#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const { SqliteTalentRepository } = require("../server/talent/repository/sqliteTalentRepository");
const { rankCandidatesForJob } = require("../server/talent/matching");
const { parseResumeSections } = require("../server/talent/extraction/profileExtractor");

function parseArgs(args) {
  let jobId = null;
  let top = null;
  let save = false;
  let showNames = false;
  let dbPath = null;
  let reqPath = null;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--save") {
      save = true;
    } else if (arg === "--show-names") {
      showNames = true;
    } else if (arg.startsWith("--job=")) {
      jobId = arg.split("=")[1];
    } else if (arg === "--job" && i + 1 < args.length) {
      jobId = args[++i];
    } else if (arg.startsWith("--top=")) {
      top = parseInt(arg.split("=")[1], 10);
    } else if (arg === "--top" && i + 1 < args.length) {
      top = parseInt(args[++i], 10);
    } else if (arg.startsWith("--db=")) {
      dbPath = arg.split("=")[1];
    } else if (arg === "--db" && i + 1 < args.length) {
      dbPath = args[++i];
    } else if (arg.startsWith("--requirements=")) {
      reqPath = arg.split("=")[1];
    } else if (arg === "--requirements" && i + 1 < args.length) {
      reqPath = args[++i];
    }
  }

  return {
    jobId,
    top: Number.isFinite(top) && top > 0 ? top : null,
    save,
    showNames,
    dbPath,
    reqPath,
  };
}

function arraysEqual(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b)) return false;
  if (a.length !== b.length) return false;
  return a.every((val, idx) => val === b[idx]);
}

function deepObjectsEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Saves ranked match results to repository idempotently.
 */
function saveRankedMatchResults(repo, rankedResults, actor = "cli_matcher") {
  const summary = {
    total: rankedResults.length,
    created: 0,
    updated: 0,
    unchanged: 0,
  };

  for (const res of rankedResults) {
    const existing = repo.findMatchResult(res.candidateId, res.jobId, res.matcherVersion);
    const matchedSkills = [...res.matchedMust, ...res.matchedNice];
    const missingMandatorySkills = [...res.missingMust];

    const record = {
      candidateId: res.candidateId,
      jobId: res.jobId,
      overallScore: res.overallScore,
      scoreBreakdown: res.scoreBreakdown,
      matchedSkills,
      missingMandatorySkills,
      evidence: res.evidence,
      concerns: res.concerns,
      matcherVersion: res.matcherVersion,
    };

    if (!existing) {
      repo.createMatchResult(record, actor);
      summary.created++;
    } else {
      // Check for changes to preserve idempotency
      const scoreDiff = Math.abs(existing.overallScore - res.overallScore) > 0.001;
      const skillsDiff = !arraysEqual(existing.matchedSkills, matchedSkills);
      const missingDiff = !arraysEqual(existing.missingMandatorySkills, missingMandatorySkills);
      const concernsDiff = !arraysEqual(existing.concerns, res.concerns);
      const breakdownDiff = !deepObjectsEqual(existing.scoreBreakdown, res.scoreBreakdown);
      const evidenceDiff = !deepObjectsEqual(existing.evidence, res.evidence);

      if (!scoreDiff && !skillsDiff && !missingDiff && !concernsDiff && !breakdownDiff && !evidenceDiff) {
        summary.unchanged++;
      } else {
        repo.updateMatchResult(existing.id, record, actor);
        summary.updated++;
      }
    }
  }

  return summary;
}

function formatRankingsTable(rankedResults, options = {}) {
  const showNames = Boolean(options.showNames);
  const rows = [];

  for (let i = 0; i < rankedResults.length; i++) {
    const r = rankedResults[i];
    const breakdown = r.scoreBreakdown || {};

    const row = {
      Rank: i + 1,
      "Candidate ID": r.candidateId,
      ...(showNames ? { Name: r.candidateName || "(hidden)" } : {}),
      Score: r.overallScore,
      "Must %": breakdown.mustHaveScore !== undefined ? `${breakdown.mustHaveScore}%` : "-",
      "Nice %": breakdown.niceToHaveScore !== undefined ? `${breakdown.niceToHaveScore}%` : "-",
      "Exp %": breakdown.experienceScore !== null && breakdown.experienceScore !== undefined ? `${breakdown.experienceScore}%` : "neutral",
      "Text %": breakdown.textSimilarityScore !== undefined ? `${breakdown.textSimilarityScore}%` : "-",
      Concerns: r.concerns && r.concerns.length > 0 ? r.concerns.join("; ") : "None",
    };
    rows.push(row);
  }

  return rows;
}

async function runMatchCli(options = {}) {
  const dbPath = options.dbPath || process.env.TALENT_DB_PATH || path.join(__dirname, "..", "data", "talent", "talent.sqlite");
  const jobId = options.jobId;
  const top = options.top || null;
  const save = Boolean(options.save);
  const showNames = Boolean(options.showNames);
  const logger = options.logger || console;

  if (!jobId) {
    logger.error("Error: --job <id> is required.");
    return { ok: false, error: "missing job id" };
  }

  if (!fs.existsSync(dbPath)) {
    logger.log(`Talent database does not exist at: ${dbPath}`);
    return { ok: true, databaseExists: false };
  }

  let db = null;
  try {
    // Open in readOnly mode unless --save is passed
    db = new DatabaseSync(dbPath, { readOnly: !save });
    if (!save) {
      db.exec("PRAGMA query_only = ON;");
    } else {
      db.exec("PRAGMA journal_mode = WAL;");
      db.exec("PRAGMA foreign_keys = ON;");
    }

    const repo = new SqliteTalentRepository(db);

    // 1. Fetch job requirement from database
    const job = repo.getJobById(jobId);
    if (!job) {
      logger.error(`Error: Job with id "${jobId}" not found in database.`);
      return { ok: false, error: "job not found" };
    }

    // 2. Fetch all candidates and filter out erased
    const candidates = repo.listCandidates().filter((c) => !c.erasedAt && c.name !== "Erased");

    // 3. Fetch skills, profiles, and resume sections for eligible candidates
    const candidateSkillsMap = new Map();
    const candidateProfilesMap = new Map();
    const resumeSectionsMap = new Map();

    for (const cand of candidates) {
      const skills = repo.listCandidateSkills(cand.id);
      candidateSkillsMap.set(cand.id, skills);

      const resumes = repo.listResumesByCandidateId(cand.id);
      if (resumes.length > 0) {
        const latestResume = resumes[0];
        cand.resumeStatus = latestResume.processingStatus;

        const prof = repo.getCandidateProfileByResumeId(latestResume.id);
        if (prof && prof.profileJson) {
          candidateProfilesMap.set(cand.id, prof.profileJson);
        }

        const resumeText = latestResume.extractedText || latestResume.cleanedText || "";
        if (resumeText) {
          const sections = parseResumeSections(resumeText);
          resumeSectionsMap.set(cand.id, sections);
        }
      }
    }

    // 4. Run matching and ranking
    const allRanked = rankCandidatesForJob({
      candidates,
      candidateSkillsMap,
      candidateProfilesMap,
      resumeSectionsMap,
      jobRequirement: job,
    });

    const displayRanked = top ? allRanked.slice(0, top) : allRanked;

    logger.log(`\n=== Baseline Matcher (${job.title} [${job.id}]) ===`);
    logger.log(`Status: ${job.status} | Total Candidates: ${candidates.length} | Matches: ${allRanked.length}\n`);

    if (displayRanked.length === 0) {
      logger.log("(No eligible candidates found for matching)");
    } else {
      const tableData = formatRankingsTable(displayRanked, { showNames });
      logger.table(tableData);
    }

    // 5. If --save is passed, persist match_results idempotently
    let saveSummary = null;
    if (save && allRanked.length > 0) {
      saveSummary = saveRankedMatchResults(repo, allRanked, "cli_talent_match");
      logger.log(`\nSaved Match Results:
  Total Scored: ${saveSummary.total}
  Created:      ${saveSummary.created}
  Updated:      ${saveSummary.updated}
  Unchanged:    ${saveSummary.unchanged}`);
    }

    return {
      ok: true,
      databaseExists: true,
      jobId,
      totalMatched: allRanked.length,
      rankings: displayRanked,
      saveSummary,
    };
  } catch (err) {
    logger.error("Matching failed:", err && err.message);
    return { ok: false, error: err && err.message };
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        /* ignore */
      }
    }
  }
}

if (require.main === module) {
  const parsed = parseArgs(process.argv.slice(2));
  runMatchCli(parsed)
    .then((res) => {
      process.exit(res.ok ? 0 : 1);
    })
    .catch((err) => {
      console.error("Match CLI unexpected error:", err && err.message);
      process.exit(1);
    });
}

module.exports = {
  runMatchCli,
  saveRankedMatchResults,
  formatRankingsTable,
  parseArgs,
};
