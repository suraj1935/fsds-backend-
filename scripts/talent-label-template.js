#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { SqliteTalentRepository } = require("../server/talent/repository/sqliteTalentRepository");

function parseArgs(args) {
  let outPath = path.join(__dirname, "..", "data", "labels", "label-template.csv");
  let withFilenames = false;
  let force = false;
  let dbPath = process.env.TALENT_DB_PATH || path.join(__dirname, "..", "data", "talent", "talent.sqlite");

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--with-filenames") {
      withFilenames = true;
    } else if (a === "--force") {
      force = true;
    } else if (a.startsWith("--out=")) {
      outPath = a.split("=")[1];
    } else if (a === "--out" && i + 1 < args.length) {
      outPath = args[++i];
    } else if (a.startsWith("--db=")) {
      dbPath = a.split("=")[1];
    } else if (a === "--db" && i + 1 < args.length) {
      dbPath = args[++i];
    }
  }

  return { outPath, withFilenames, force, dbPath };
}

function csvEscape(val) {
  if (val === undefined || val === null) return "";
  const str = String(val);
  if (str.includes(",") || str.includes('"') || str.includes("\n") || str.includes("\r")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

async function runLabelTemplate(options = {}) {
  const { outPath, withFilenames, force, dbPath } = options;
  const logger = options.logger || console;

  if (fs.existsSync(outPath) && !force) {
    logger.error(`Error: Destination file "${outPath}" already exists. Pass --force to overwrite.`);
    return { ok: false, error: "file exists" };
  }

  if (!fs.existsSync(dbPath)) {
    logger.error(`Error: Database not found at "${dbPath}".`);
    return { ok: false, error: "database not found" };
  }

  const db = new DatabaseSync(dbPath, { readOnly: true });
  db.exec("PRAGMA query_only = ON;");
  const repo = new SqliteTalentRepository(db);

  try {
    const candidates = repo.listCandidates({ excludeErased: true });
    // Open confirmed jobs only
    const allJobs = repo.listJobs({ status: "open" });
    const confirmedJobs = allJobs.filter((j) => j.confirmed === undefined || j.confirmed === true);

    if (confirmedJobs.length === 0) {
      logger.log("No confirmed open jobs found in database.");
      return { ok: true, rowsWritten: 0 };
    }

    // Build map of resume original filename if requested
    const candidateFileMap = new Map();
    if (withFilenames) {
      for (const cand of candidates) {
        const resumes = repo.listResumesByCandidateId(cand.id);
        const originalName = resumes.length > 0 ? (resumes[0].originalFilename || "") : "";
        candidateFileMap.set(cand.id, originalName);
      }
    }

    // Header
    const headerCols = ["candidate_id", "job_id", "job_title", "fit", "rater", "notes"];
    if (withFilenames) {
      headerCols.push("resume_filename");
    }

    const lines = [headerCols.join(",")];
    let rowCount = 0;

    for (const job of confirmedJobs) {
      for (const cand of candidates) {
        // Exclude erased
        if (cand.erasedAt || cand.name === "Erased") continue;

        const row = [
          csvEscape(cand.id),
          csvEscape(job.id),
          csvEscape(job.title || ""),
          "", // fit (blank)
          "", // rater (blank)
          "", // notes (blank)
        ];

        if (withFilenames) {
          row.push(csvEscape(candidateFileMap.get(cand.id) || ""));
        }

        lines.push(row.join(","));
        rowCount++;
      }
    }

    const dir = path.dirname(outPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    fs.writeFileSync(outPath, lines.join("\n") + "\n", "utf8");
    logger.log(`Wrote ${rowCount} label template rows to: ${outPath}`);
    return { ok: true, rowsWritten: rowCount, outPath };
  } finally {
    db.close();
  }
}

if (require.main === module) {
  const opts = parseArgs(process.argv.slice(2));
  runLabelTemplate(opts).catch((err) => {
    console.error("Label template error:", err);
    process.exit(1);
  });
}

module.exports = {
  runLabelTemplate,
  parseArgs,
};
