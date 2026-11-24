#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const { runMigrations } = require("../server/talent/db/migrator");
const { SqliteTalentRepository } = require("../server/talent/repository/sqliteTalentRepository");
const { detectResumeFormat } = require("../server/talent/intake/talentIntake");
const { ExtractorQueue } = require("../server/talent/extraction/extractorQueue");
const { extractLinks } = require("../server/talent/extraction/linkExtractor");
const { extractResumeText } = require("../server/talent/extraction/extractResumeText");
const { processResumeProfile } = require("../server/talent/extraction/processResumeProfile");
const { extractCandidateProfile } = require("../server/talent/extraction/profileExtractor");
const { normalizeEmail, normalizePhone } = require("../server/talent/utils/normalizers");

function parseArgs(args) {
  let folder = null;
  let commit = false;
  let createDb = false;
  let purgeSamples = false;
  let yes = false;
  let showFilenames = false;
  let dbPath = null;
  let managedDir = null;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--commit") {
      commit = true;
    } else if (a === "--create-db" || a === "--create") {
      createDb = true;
    } else if (a === "--purge-samples" || a === "--purge") {
      purgeSamples = true;
    } else if (a === "--yes" || a === "-y") {
      yes = true;
    } else if (a === "--show-filenames") {
      showFilenames = true;
    } else if (a.startsWith("--db=")) {
      dbPath = a.split("=")[1];
    } else if (a === "--db" && i + 1 < args.length) {
      dbPath = args[++i];
    } else if (a.startsWith("--managed-dir=")) {
      managedDir = a.split("=")[1];
    } else if (a === "--managed-dir" && i + 1 < args.length) {
      managedDir = args[++i];
    } else if (!a.startsWith("-") && !folder) {
      folder = a;
    }
  }

  return {
    folder,
    commit,
    createDb,
    purgeSamples,
    yes,
    showFilenames,
    dbPath,
    managedDir,
  };
}

/**
 * Extracts candidate contact info (email and phone) from cleaned resume text.
 * Strictly uses normalizers without guessing or inventing contacts.
 */
function extractContactFromText(text) {
  if (!text || typeof text !== "string") {
    return { email: "", normalizedEmail: "", phone: "", normalizedPhone: "" };
  }

  let foundEmail = "";
  let foundNormEmail = "";
  const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  const emailMatches = text.match(emailRegex) || [];
  for (const m of emailMatches) {
    const norm = normalizeEmail(m);
    if (norm) {
      foundEmail = m;
      foundNormEmail = norm;
      break;
    }
  }

  let foundPhone = "";
  let foundNormPhone = "";
  // Robust phone candidate search across lines
  const lines = text.split("\n");
  for (const line of lines) {
    // Only search lines that have phone-like punctuation or digits
    const phoneCandidates = line.match(/(?:\+?\d{1,3}[\s.-]?)?\(?\d{2,5}\)?[\s.-]?\d{2,5}[\s.-]?\d{3,6}/g) || [];
    for (const cand of phoneCandidates) {
      const norm = normalizePhone(cand);
      if (norm) {
        foundPhone = cand.trim();
        foundNormPhone = norm;
        break;
      }
    }
    if (foundNormPhone) break;
  }

  return {
    email: foundEmail,
    normalizedEmail: foundNormEmail,
    phone: foundPhone,
    normalizedPhone: foundNormPhone,
  };
}

async function runImportLocal(options = {}, { logger = console } = {}) {
  const dbPath =
    options.dbPath ||
    process.env.TALENT_DB_PATH ||
    path.join(__dirname, "..", "data", "talent", "talent.sqlite");
  const managedDir =
    options.managedDir || path.join(__dirname, "..", "data", "talent-resumes");
  const commit = Boolean(options.commit);
  const createDb = Boolean(options.createDb);
  const purgeSamples = Boolean(options.purgeSamples);
  const yes = Boolean(options.yes);
  const showFilenames = Boolean(options.showFilenames);
  const folder = options.folder;

  // Handle Purge Mode
  if (purgeSamples) {
    return runPurgeSamples({ dbPath, managedDir, yes, logger });
  }

  if (!folder) {
    logger.error("Usage: scripts/talent-import-local.js <folder> [--commit] [--create-db] [--show-filenames]");
    logger.error("   or: scripts/talent-import-local.js --purge-samples [--yes]");
    return { ok: false, error: "missing folder" };
  }

  const folderResolved = path.resolve(folder);
  if (!fs.existsSync(folderResolved) || !fs.statSync(folderResolved).isDirectory()) {
    logger.error(`Error: target directory "${folder}" does not exist or is not a directory.`);
    return { ok: false, error: "folder not found" };
  }

  // Database Existence Check: never create DB unless --create-db is explicitly passed
  const dbExists = fs.existsSync(dbPath);
  if (!dbExists) {
    if (!createDb) {
      logger.log(`Talent database does not exist at: ${dbPath}`);
      logger.log("Refusing to create database without --create-db.");
      return { ok: false, databaseExists: false, error: "database does not exist" };
    }
  }

  // Connect to DB if commit mode, or if DB already exists
  let db = null;
  let repo = null;
  if (dbExists || (createDb && commit)) {
    if (!dbExists && createDb && commit) {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    db = new DatabaseSync(dbPath);
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA foreign_keys = ON;");
    if (!dbExists && createDb && commit) {
      runMigrations(db);
    }
    repo = new SqliteTalentRepository(db);
  }

  // Read files in folder (direct files only, not subdirectories)
  const entries = fs.readdirSync(folderResolved, { withFileTypes: true });
  const files = entries
    .filter((e) => e.isFile())
    .map((e) => ({
      name: e.name,
      path: path.join(folderResolved, e.name),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  if (files.length === 0) {
    logger.log(`No files found in "${folder}".`);
    if (db) db.close();
    return { ok: true, imported: 0, skipped: 0, failed: 0 };
  }

  logger.log(`Scanning "${folder}" (${files.length} file(s))... Mode: ${commit ? "COMMIT" : "DRY RUN"}`);
  logger.log("--------------------------------------------------------------------------------");

  const queue = new ExtractorQueue({ concurrency: 1 });
  const counts = {
    imported: 0,
    skipped: 0,
    failed: 0,
  };
  const skipReasons = {};
  const failReasons = {};

  const recordSkip = (reason) => {
    counts.skipped++;
    skipReasons[reason] = (skipReasons[reason] || 0) + 1;
  };

  const recordFail = (reason) => {
    counts.failed++;
    failReasons[reason] = (failReasons[reason] || 0) + 1;
  };

  try {
    for (const f of files) {
      let buf;
      try {
        buf = fs.readFileSync(f.path);
      } catch (readErr) {
        recordFail(`read error: ${readErr.message}`);
        continue;
      }

      const detected = detectResumeFormat(buf);
      const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
      const shortId = `Sample ${sha256.slice(0, 8)}`;
      const fileLabel = showFilenames ? `${shortId} (${f.name})` : shortId;

      // Handle unsupported or non-standard formats
      if (detected.format === "rtf") {
        logger.log(`[${fileLabel}] format: rtf | skipped: RTF format not supported (needs manual conversion)`);
        recordSkip("RTF format not supported (needs manual conversion)");
        continue;
      }

      if (detected.format === "unknown") {
        logger.log(`[${fileLabel}] format: unknown | skipped: unrecognized file format`);
        recordSkip("unrecognized file format");
        continue;
      }

      // Check for duplicate sha256 in DB
      if (repo) {
        const existingResume = repo.findResumeBySha256(sha256);
        if (existingResume) {
          logger.log(`[${fileLabel}] format: ${detected.format} | skipped: already imported (duplicate sha256)`);
          recordSkip("already imported (duplicate sha256)");
          continue;
        }
      }

      // Extract text, links, and contact
      let outcome;
      try {
        outcome = await queue.runTask({
          filePath: f.path,
          mimeType: detected.mimeType,
          originalName: f.name,
        });
      } catch (err) {
        logger.log(`[${fileLabel}] format: ${detected.format} | failed: worker error: ${err.message}`);
        recordFail(`worker error: ${err.message}`);
        continue;
      }

      const text = outcome.text || "";
      const rawLinks = outcome.rawLinks || [];
      const links = extractLinks({ text, rawLinks });
      const contact = extractContactFromText(text);

      if (!contact.normalizedEmail && !contact.normalizedPhone) {
        logger.log(`[${fileLabel}] format: ${detected.format} | skipped: no contact details (email or phone) found`);
        recordSkip("no contact details (email or phone) found");
        continue;
      }

      // Profile extraction
      const profile = extractCandidateProfile(text);
      const skillsCount = profile.skills.length;
      const status = outcome.status === "Failed" ? "Failed" : skillsCount > 0 ? "Completed" : "Review Required";

      if (outcome.status === "Failed") {
        logger.log(`[${fileLabel}] format: ${detected.format} | failed: extraction failed (${outcome.reason || outcome.error || "error"})`);
        recordFail(outcome.reason || outcome.error || "extraction failed");
        continue;
      }

      if (!commit) {
        // DRY RUN: print what would be done, touch nothing
        logger.log(
          `[${fileLabel}] format: ${detected.format.padEnd(4)} | status: ${status.padEnd(15)} | skills: ${String(skillsCount).padStart(2)} | links: ${String(links.length).padStart(2)} (dry run)`
        );
        counts.imported++;
      } else {
        // COMMIT MODE: copy to managed path and insert into DB
        if (!fs.existsSync(managedDir)) {
          fs.mkdirSync(managedDir, { recursive: true });
        }
        const managedFilename = `${sha256}.${detected.format}`;
        const managedFilePath = path.join(managedDir, managedFilename);

        // Copy file if not already in managed folder
        if (!fs.existsSync(managedFilePath)) {
          fs.copyFileSync(f.path, managedFilePath);
        }

        const now = new Date().toISOString();

        // Check if candidate already exists by email or phone
        let candidate = repo.findCandidateByEmailOrPhone({
          email: contact.email,
          phone: contact.phone,
        });

        if (!candidate) {
          candidate = repo.createCandidate(
            {
              id: crypto.randomUUID(),
              name: shortId,
              email: contact.email,
              normalizedEmail: contact.normalizedEmail,
              phone: contact.phone,
              normalizedPhone: contact.normalizedPhone,
              status: "local_sample",
              createdAt: now,
              updatedAt: now,
            },
            "talent_import_local"
          );
        }

        // Create Resume record pointing to managed file
        const resume = repo.createResume(
          {
            candidateId: candidate.id,
            originalFilename: showFilenames ? f.name : `${shortId}.${detected.format}`,
            safeFilename: managedFilename,
            storagePath: path.resolve(managedFilePath),
            mimeType: detected.mimeType,
            fileSizeBytes: buf.length,
            sha256,
            processingStatus: "Uploaded",
          },
          "talent_import_local"
        );

        // Run full extraction pipeline inside DB
        await extractResumeText(resume.id, {
          repository: repo,
          leadsDir: "",
          queue,
          actor: "talent_import_local",
        });

        // Run profile extraction inside DB
        await processResumeProfile({
          repository: repo,
          resumeId: resume.id,
          actor: "talent_import_local",
        });

        logger.log(
          `[${fileLabel}] format: ${detected.format.padEnd(4)} | status: ${status.padEnd(15)} | skills: ${String(skillsCount).padStart(2)} | links: ${String(links.length).padStart(2)} (imported)`
        );
        counts.imported++;
      }
    }

    logger.log("--------------------------------------------------------------------------------");
    logger.log(`Summary (${commit ? "Committed" : "Dry Run"}):`);
    logger.log(`  Imported: ${counts.imported}`);
    logger.log(`  Skipped:  ${counts.skipped}`);
    for (const [r, c] of Object.entries(skipReasons)) {
      logger.log(`    - ${r}: ${c}`);
    }
    logger.log(`  Failed:   ${counts.failed}`);
    for (const [r, c] of Object.entries(failReasons)) {
      logger.log(`    - ${r}: ${c}`);
    }

    return {
      ok: true,
      imported: counts.imported,
      skipped: counts.skipped,
      failed: counts.failed,
      skipReasons,
      failReasons,
    };
  } finally {
    if (db) db.close();
  }
}

/**
 * Purges local sample candidates and removes their managed resume files.
 * Dry run by default; requires --yes to execute.
 * STRICT SAFETY: Only deletes files inside managedDir, NEVER touches the original folder.
 */
function runPurgeSamples({ dbPath, managedDir, yes = false, logger = console }) {
  if (!fs.existsSync(dbPath)) {
    logger.log(`Database does not exist at: ${dbPath}. Nothing to purge.`);
    return { ok: true, anonymised: 0, filesDeleted: 0 };
  }

  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  const repo = new SqliteTalentRepository(db);

  try {
    const candidates = repo.listCandidates({ status: "local_sample" }) || [];
    const managedDirResolved = path.resolve(managedDir);

    // Identify managed files to delete
    const filesToDelete = new Set();
    for (const cand of candidates) {
      const resumes = repo.listResumesByCandidateId(cand.id) || [];
      for (const r of resumes) {
        if (r.storagePath) {
          const resolvedPath = path.resolve(r.storagePath);
          // STRICT SAFETY CHECK: only include if located strictly inside managedDirResolved
          if (resolvedPath.startsWith(managedDirResolved + path.sep)) {
            filesToDelete.add(resolvedPath);
          }
        }
      }
    }

    if (!yes) {
      logger.log("Purge Samples (DRY RUN):");
      logger.log(`  Candidates to anonymise: ${candidates.length}`);
      logger.log(`  Managed files to delete: ${filesToDelete.size}`);
      logger.log("Run with --yes to perform the purge.");
      return {
        ok: true,
        dryRun: true,
        candidatesCount: candidates.length,
        filesCount: filesToDelete.size,
      };
    }

    // Execute purge: anonymise each candidate and delete managed files
    let anonymisedCount = 0;
    for (const cand of candidates) {
      repo.anonymiseCandidate(cand.id, "purge_samples");
      anonymisedCount++;
    }

    let deletedFilesCount = 0;
    for (const filePath of filesToDelete) {
      try {
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
          deletedFilesCount++;
        }
      } catch (err) {
        logger.error(`Error deleting managed file "${filePath}": ${err.message}`);
      }
    }

    logger.log(`Purge Complete:`);
    logger.log(`  Anonymised candidates: ${anonymisedCount}`);
    logger.log(`  Deleted managed files: ${deletedFilesCount}`);

    return {
      ok: true,
      anonymised: anonymisedCount,
      filesDeleted: deletedFilesCount,
    };
  } finally {
    db.close();
  }
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  runImportLocal(args).catch((err) => {
    console.error("Fatal error during talent-import-local:", err);
    process.exit(1);
  });
}

module.exports = {
  runImportLocal,
  runPurgeSamples,
  extractContactFromText,
  parseArgs,
};
