#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const { SqliteTalentRepository } = require("../server/talent/repository/sqliteTalentRepository");
const { processResumeProfile } = require("../server/talent/extraction/processResumeProfile");

function parseArgs(args) {
  let limit = null;
  let dryRun = false;
  let dbPath = null;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg.startsWith("--limit=")) {
      limit = parseInt(arg.split("=")[1], 10);
    } else if (arg === "--limit" && i + 1 < args.length) {
      limit = parseInt(args[++i], 10);
    } else if (arg.startsWith("--db=")) {
      dbPath = arg.split("=")[1];
    } else if (arg === "--db" && i + 1 < args.length) {
      dbPath = args[++i];
    }
  }

  return {
    limit: Number.isFinite(limit) && limit > 0 ? limit : null,
    dryRun,
    dbPath,
  };
}

async function runProfilePending(options = {}) {
  const dbPath = options.dbPath || process.env.TALENT_DB_PATH || path.join(__dirname, "..", "data", "talent", "talent.sqlite");
  const limit = options.limit !== undefined ? options.limit : null;
  const dryRun = !!options.dryRun;
  const logger = options.logger || console;

  if (!fs.existsSync(dbPath)) {
    logger.log(`Talent database does not exist at: ${dbPath}`);
    return { ok: true, databaseExists: false, total: 0 };
  }

  let db = null;
  try {
    db = new DatabaseSync(dbPath);
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA foreign_keys = ON;");

    const repo = new SqliteTalentRepository(db);
    const extractedResumes = repo.listResumes({ status: "Extracted", limit });

    const summary = {
      total: extractedResumes.length,
      completed: 0,
      reviewRequired: 0,
      failed: 0,
      dryRun,
    };

    if (dryRun) {
      logger.log(`[Dry Run] Found ${extractedResumes.length} pending resumes in "Extracted" status.`);
      return { ok: true, databaseExists: true, ...summary };
    }

    if (extractedResumes.length === 0) {
      logger.log("No pending resumes found in \"Extracted\" status.");
      return { ok: true, databaseExists: true, ...summary };
    }

    logger.log(`Processing ${extractedResumes.length} pending resumes in "Extracted" status...`);

    for (const resume of extractedResumes) {
      try {
        const res = await processResumeProfile({
          repository: repo,
          resumeId: resume.id,
          taxonomy: options.taxonomy,
          actor: "cli_profile_pending",
        });

        if (res && res.status === "Completed") {
          summary.completed++;
        } else if (res && res.status === "Review Required") {
          summary.reviewRequired++;
        } else {
          summary.failed++;
        }
      } catch (err) {
        summary.failed++;
      }
    }

    logger.log(`\nProfile Extraction Summary:
  Total Processed:  ${summary.total}
  Completed:        ${summary.completed}
  Review Required:  ${summary.reviewRequired}
  Failed:           ${summary.failed}`);

    return { ok: true, databaseExists: true, ...summary };
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // ignore close error
      }
    }
  }
}

if (require.main === module) {
  const parsed = parseArgs(process.argv.slice(2));
  runProfilePending(parsed)
    .then((result) => {
      process.exit(result.ok ? 0 : 1);
    })
    .catch((err) => {
      console.error("CLI run failed:", err && err.message);
      process.exit(1);
    });
}

module.exports = {
  runProfilePending,
  parseArgs,
};
