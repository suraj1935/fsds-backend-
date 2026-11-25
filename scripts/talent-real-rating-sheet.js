#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { SqliteTalentRepository } = require("../server/talent/repository/sqliteTalentRepository");
const { createPrng } = require("../server/talent/eval/metrics");
const { isInsideRealDir } = require("./talent-demo");

const REPO_ROOT = path.resolve(__dirname, "..");
const REAL_ROOT = path.resolve(REPO_ROOT, "data", "real");

function csvEscape(val) {
  if (val === undefined || val === null) return "";
  const str = String(val);
  if (str.includes(",") || str.includes('"') || str.includes("\n") || str.includes("\r")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function makePseudonym(cand, index) {
  if (cand && typeof cand.name === "string" && /^Sample\s+[a-f0-9]{6,}/i.test(cand.name.trim())) {
    return cand.name.trim();
  }
  return `Candidate ${String(index + 1).padStart(2, "0")}`;
}

function parseArgs(argv) {
  let runName = "run-1";
  let dbPath = path.join(REAL_ROOT, "talent-real.db");
  let seed = 42;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--run-name=")) runName = a.slice(11);
    else if (a === "--run-name" && i + 1 < argv.length) runName = argv[++i];
    else if (a.startsWith("--db=")) dbPath = a.slice(5);
    else if (a === "--db" && i + 1 < argv.length) dbPath = argv[++i];
    else if (a.startsWith("--seed=")) seed = parseInt(argv[i].slice(7), 10);
    else if (a === "--seed" && i + 1 < argv.length) seed = parseInt(argv[++i], 10);
  }
  return { runName, dbPath, seed };
}

function generateRatingSheet(options = {}) {
  const logger = options.logger || console;
  const runName = (options.runName || "run-1").replace(/[^a-zA-Z0-9._-]+/g, "-");
  const dbPath = path.resolve(options.dbPath || path.join(REAL_ROOT, "talent-real.db"));
  const outDir = path.resolve(options.outDir || path.join(REAL_ROOT, runName));
  const seed = typeof options.seed === "number" && !Number.isNaN(options.seed) ? options.seed : 42;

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

  const db = new DatabaseSync(dbPath, { readOnly: true });
  db.exec("PRAGMA query_only = ON;");
  const repo = new SqliteTalentRepository(db);

  try {
    const candidates = repo.listCandidates({ excludeErased: true });
    const allJobs = repo.listJobs({ status: "open" });
    const confirmedJobs = allJobs.filter((j) => j.confirmed === undefined || j.confirmed === true);

    if (candidates.length === 0 || confirmedJobs.length === 0) {
      const msg = "Error: database needs at least 1 candidate and 1 open confirmed job.";
      logger.error(msg);
      return { ok: false, error: msg };
    }

    const rng = createPrng(seed);
    const sortedCands = [...candidates].sort((a, b) => a.id.localeCompare(b.id));
    const jobById = new Map(confirmedJobs.map((j) => [j.id, j]));

    const lines = ["pseudonym,job_title,fit,notes"];
    let rowCount = 0;

    sortedCands.forEach((cand, idx) => {
      const pseudonym = makePseudonym(cand, idx);
      const apps = typeof repo.listApplicationsByCandidateId === "function"
        ? repo.listApplicationsByCandidateId(cand.id)
        : [];
      let appliedJob = null;
      for (const app of apps) {
        if (app.jobId && jobById.has(app.jobId)) {
          appliedJob = jobById.get(app.jobId);
          break;
        }
      }
      if (!appliedJob) {
        appliedJob = confirmedJobs[0];
      }

      const otherJobs = confirmedJobs.filter((j) => j.id !== appliedJob.id);
      // Fisher-Yates partial shuffle for up to 2 extra roles
      for (let i = otherJobs.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [otherJobs[i], otherJobs[j]] = [otherJobs[j], otherJobs[i]];
      }
      const selectedJobs = [appliedJob, ...otherJobs.slice(0, 2)];

      for (const job of selectedJobs) {
        lines.push([csvEscape(pseudonym), csvEscape(job.title || job.id), "", ""].join(","));
        rowCount++;
      }
    });

    fs.mkdirSync(outDir, { recursive: true });
    const sheetPath = path.join(outDir, "rating-sheet.csv");
    const instructionsPath = path.join(outDir, "rating-instructions.txt");

    fs.writeFileSync(sheetPath, lines.join("\n") + "\n", "utf8");
    fs.writeFileSync(
      instructionsPath,
      [
        "How to fill in rating-sheet.csv",
        "",
        "For each row (one candidate pseudonym paired with one job title), write a number from 0 to 3 in the fit column:",
        "  0 = Not a fit (wrong field or missing core skills)",
        "  1 = Weak fit (some overlap, but missing key requirements)",
        "  2 = Decent fit (could do the job with some gaps)",
        "  3 = Strong fit (clear match on skills and experience)",
        "",
        "Leave notes blank or add a short plain note (do not include candidate names, emails, or phone numbers).",
      ].join("\n") + "\n",
      "utf8"
    );

    logger.log(`Wrote ${rowCount} rows to ${sheetPath} and instructions to ${instructionsPath}`);
    return { ok: true, sheetPath, instructionsPath, rowCount };
  } finally {
    db.close();
  }
}

if (require.main === module) {
  const res = generateRatingSheet(parseArgs(process.argv.slice(2)));
  if (!res.ok) process.exit(1);
}

module.exports = {
  generateRatingSheet,
};
