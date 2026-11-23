#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const { SqliteTalentRepository } = require("../server/talent/repository/sqliteTalentRepository");
const { ExtractorQueue } = require("../server/talent/extraction/extractorQueue");
const { extractResumeText } = require("../server/talent/extraction/extractResumeText");

function parseArgs(args) {
  let limit = null;
  let concurrency = 1;
  let dryRun = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg.startsWith("--limit=")) {
      limit = parseInt(arg.split("=")[1], 10);
    } else if (arg === "--limit" && i + 1 < args.length) {
      limit = parseInt(args[++i], 10);
    } else if (arg.startsWith("--concurrency=")) {
      concurrency = parseInt(arg.split("=")[1], 10);
    } else if (arg === "--concurrency" && i + 1 < args.length) {
      concurrency = parseInt(args[++i], 10);
    }
  }

  return {
    limit: Number.isFinite(limit) && limit > 0 ? limit : null,
    concurrency: Number.isFinite(concurrency) && concurrency > 0 ? concurrency : 1,
    dryRun,
  };
}

async function runPendingExtraction(options = {}) {
  const dbPath = options.dbPath || process.env.TALENT_DB_PATH || path.join(__dirname, "..", "data", "talent", "talent.sqlite");
  const leadsDir = options.leadsDir || process.env.LEADS_DIR || path.join(__dirname, "..", "leads");
  const limit = options.limit !== undefined ? options.limit : null;
  const concurrency = options.concurrency || 1;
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
    const pendingResumes = repo.listResumes({ status: "Uploaded", limit });

    const summary = {
      total: pendingResumes.length,
      extracted: 0,
      reviewRequired: 0,
      failed: 0,
      dryRun,
    };

    if (dryRun) {
      logger.log(`[Dry Run] Found ${pendingResumes.length} pending resumes in "Uploaded" status.`);
      return { ok: true, databaseExists: true, ...summary };
    }

    if (pendingResumes.length === 0) {
      logger.log("No pending resumes found in \"Uploaded\" status.");
      return { ok: true, databaseExists: true, ...summary };
    }

    logger.log(`Processing ${pendingResumes.length} pending resumes (concurrency: ${concurrency})...`);

    const queue = new ExtractorQueue({ concurrency });

    // Process all pending resumes
    for (const resume of pendingResumes) {
      try {
        const res = await extractResumeText(resume.id, {
          repository: repo,
          leadsDir,
          queue,
          actor: "cli_extract_pending",
          mockDocText: options.mockDocText,
        });

        if (res && res.status === "Extracted") {
          summary.extracted++;
        } else if (res && res.status === "Review Required") {
          summary.reviewRequired++;
        } else {
          summary.failed++;
        }
      } catch (err) {
        summary.failed++;
      }
    }

    logger.log("--- Extraction Summary ---");
    logger.log(`Total Processed:  ${summary.total}`);
    logger.log(`Extracted:        ${summary.extracted}`);
    logger.log(`Review Required:  ${summary.reviewRequired}`);
    logger.log(`Failed:           ${summary.failed}`);

    return { ok: true, databaseExists: true, ...summary };
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        /* ignore close error */
      }
    }
  }
}

if (require.main === module) {
  const options = parseArgs(process.argv.slice(2));
  runPendingExtraction(options)
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("Extraction script error:", err.message);
      process.exit(1);
    });
}

module.exports = {
  parseArgs,
  runPendingExtraction,
};
