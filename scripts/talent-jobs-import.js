#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const { SqliteTalentRepository } = require("../server/talent/repository/sqliteTalentRepository");
const { runMigrations } = require("../server/talent/db/migrator");
const defaultTaxonomy = require("../server/talent/taxonomy/skills.json");

function parseArgs(args) {
  let filePath = null;
  let dbPath = null;
  let dryRun = false;
  let createDb = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--create-db" || arg === "--create") {
      createDb = true;
    } else if (arg.startsWith("--file=")) {
      filePath = arg.split("=")[1];
    } else if (arg === "--file" && i + 1 < args.length) {
      filePath = args[++i];
    } else if (arg.startsWith("--db=")) {
      dbPath = arg.split("=")[1];
    } else if (arg === "--db" && i + 1 < args.length) {
      dbPath = args[++i];
    }
  }

  return { filePath, dbPath, dryRun, createDb };
}

const FORBIDDEN_DUPLICATE_FIELDS = [
  "jobId",
  "mandatorySkills",
  "preferredSkills",
  "allSkills",
  "minimumExperience",
  "category",
  "location",
  "schemaVersion",
];

function arraysEqual(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b)) return false;
  if (a.length !== b.length) return false;
  const sortedA = [...a].sort();
  const sortedB = [...b].sort();
  return sortedA.every((val, idx) => val === sortedB[idx]);
}

/**
 * Validates that all skills listed in the profile are canonical taxonomy names.
 * Throws an Error naming the opening and skill if an unknown skill is found.
 */
function validateProfileSkillsAgainstTaxonomy(profile, taxonomy = defaultTaxonomy) {
  const canonicalSet = new Set((taxonomy.skills || []).map((s) => s.name));
  const mustHave = Array.isArray(profile.mustHaveSkills) ? profile.mustHaveSkills : [];
  const niceToHave = Array.isArray(profile.niceToHaveSkills) ? profile.niceToHaveSkills : [];

  for (const sk of mustHave) {
    if (!canonicalSet.has(sk)) {
      throw new Error(
        `Taxonomy validation error: Skill "${sk}" in job "${profile.id || ""}" ("${profile.title || ""}") is not in the canonical skills taxonomy.`
      );
    }
  }

  for (const sk of niceToHave) {
    if (!canonicalSet.has(sk)) {
      throw new Error(
        `Taxonomy validation error: Skill "${sk}" in job "${profile.id || ""}" ("${profile.title || ""}") is not in the canonical skills taxonomy.`
      );
    }
  }
}

/**
 * Imports reviewed job requirement profiles into the database repository.
 */
function importJobRequirements(profilesData, repo, options = {}) {
  const taxonomy = options.taxonomy || defaultTaxonomy;
  const dryRun = Boolean(options.dryRun);
  const logger = options.logger || console;

  const profilesList = Array.isArray(profilesData)
    ? profilesData
    : (profilesData && Array.isArray(profilesData.jobs) ? profilesData.jobs : []);

  const summary = {
    total: profilesList.length,
    confirmed: 0,
    skippedUnconfirmed: 0,
    created: 0,
    updated: 0,
    unchanged: 0,
    wouldCreate: 0,
    wouldUpdate: 0,
    skippedEntries: [],
  };

  for (const entry of profilesList) {
    // Check for removed duplicate field names
    for (const forbidden of FORBIDDEN_DUPLICATE_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(entry, forbidden)) {
        throw new Error(
          `Import rejected for job "${entry.id || "unknown"}" ("${entry.title || ""}"): file contains removed duplicate field "${forbidden}". Use only: id, title, locations, mustHaveSkills, niceToHaveSkills, minExperienceYears, experienceText, domain, status, confirmed.`
        );
      }
    }

    const stableId = entry.id;
    const title = entry.title || "Untitled Job";

    // Taxonomy validation runs on ALL entries to ensure data integrity
    validateProfileSkillsAgainstTaxonomy(entry, taxonomy);

    // Only confirmed entries are imported as active
    if (entry.confirmed !== true) {
      summary.skippedUnconfirmed++;
      summary.skippedEntries.push({ id: stableId, title, reason: "unconfirmed" });
      logger.log(`[SKIPPED] ${stableId}: "${title}" (unconfirmed: "confirmed" is not true)`);
      continue;
    }

    summary.confirmed++;

    const mandatorySkills = Array.isArray(entry.mustHaveSkills) ? entry.mustHaveSkills : [];
    const preferredSkills = Array.isArray(entry.niceToHaveSkills) ? entry.niceToHaveSkills : [];
    const allSkills = Array.from(new Set([...mandatorySkills, ...preferredSkills])).sort();
    const minExp = entry.minExperienceYears !== undefined ? entry.minExperienceYears : null;
    const maxExp = null;
    const locations = Array.isArray(entry.locations) ? entry.locations : [];
    const domain = entry.domain || "";
    const experienceText = entry.experienceText || "";
    const summaryText = entry.summary || "";

    const jobRecord = {
      id: stableId,
      title,
      summary: summaryText,
      category: domain,
      locations,
      experienceText,
      minimumExperience: minExp,
      maximumExperience: null,
      mandatorySkills,
      preferredSkills,
      skills: allSkills,
      status: "open", // active
      jobPriority: entry.jobPriority || null,
      lastUpdatedAt: new Date().toISOString(),
    };

    const existing = repo.getJobById(stableId);

    if (!existing) {
      if (dryRun) {
        summary.wouldCreate++;
        logger.log(`[DRY-RUN] Would create active job ${stableId}: "${title}"`);
      } else {
        repo.createJob(jobRecord, "cli_jobs_import");
        summary.created++;
        logger.log(`[CREATED] Job ${stableId}: "${title}" imported as active (open)`);
      }
    } else {
      // Check for changes
      const diffFields = [];
      if (existing.title !== title) diffFields.push("title");
      if (existing.category !== domain) diffFields.push("category");
      if (existing.summary !== summaryText) diffFields.push("summary");
      if (existing.experienceText !== experienceText) diffFields.push("experienceText");
      if (existing.minimumExperience !== minExp) diffFields.push("minimumExperience");
      if (existing.maximumExperience !== maxExp) diffFields.push("maximumExperience");
      if (existing.status !== "open") diffFields.push("status");
      if (!arraysEqual(existing.locations, locations)) diffFields.push("locations");
      if (!arraysEqual(existing.mandatorySkills, mandatorySkills)) diffFields.push("mandatorySkills");
      if (!arraysEqual(existing.preferredSkills, preferredSkills)) diffFields.push("preferredSkills");

      if (diffFields.length === 0) {
        summary.unchanged++;
        logger.log(`[UNCHANGED] Job ${stableId}: "${title}" is up to date.`);
      } else {
        if (dryRun) {
          summary.wouldUpdate++;
          logger.log(`[DRY-RUN] Would update job ${stableId}: "${title}" (fields: ${diffFields.join(", ")})`);
        } else {
          repo.updateJob(
            stableId,
            {
              title,
              category: domain,
              summary: summaryText,
              experienceText,
              minimumExperience: minExp,
              maximumExperience: maxExp,
              locations,
              mandatorySkills,
              preferredSkills,
              skills: allSkills,
              status: "open",
              lastUpdatedAt: new Date().toISOString(),
            },
            "cli_jobs_import"
          );
          summary.updated++;
          logger.log(`[UPDATED] Job ${stableId}: "${title}" updated (fields: ${diffFields.join(", ")})`);
        }
      }
    }
  }

  return summary;
}

function runImportCli(options = {}) {
  const filePath = options.filePath || path.join(__dirname, "..", "data", "job-requirements.json");
  const dbPath = options.dbPath || process.env.TALENT_DB_PATH || path.join(__dirname, "..", "data", "talent", "talent.sqlite");
  const dryRun = Boolean(options.dryRun);
  const createDb = Boolean(options.createDb);

  // 1. Check file existence. Never fall back to draft file.
  if (!fs.existsSync(filePath)) {
    console.error(`Error: File not found: ${filePath}`);
    console.error("The reviewed requirements file (data/job-requirements.json) must exist before importing.");
    console.error("Run scripts/talent-jobs-draft.js first, review the draft, and save it as data/job-requirements.json.");
    console.error("(Import never reads the draft file directly).");
    return { ok: false, error: "requirements file missing" };
  }

  // 2. Check database existence. Never create unless explicit flag is passed.
  if (!fs.existsSync(dbPath) && !createDb) {
    console.log(`Talent database does not exist at: ${dbPath}`);
    console.log("To create and initialize the database, re-run with --create-db.");
    return { ok: true, databaseExists: false };
  }

  let db = null;
  try {
    if (!fs.existsSync(dbPath) && createDb) {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }

    db = new DatabaseSync(dbPath);
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA foreign_keys = ON;");

    if (createDb) {
      runMigrations(db);
    }

    const repo = new SqliteTalentRepository(db);
    const raw = fs.readFileSync(filePath, "utf8");
    const profilesData = JSON.parse(raw);

    console.log(`--- Importing Job Requirements (${dryRun ? "DRY RUN" : "LIVE"}) ---`);
    console.log(`File:     ${filePath}`);
    console.log(`Database: ${dbPath}\n`);

    const summary = importJobRequirements(profilesData, repo, { dryRun });

    console.log(`\nImport Summary:
  Total in file:       ${summary.total}
  Confirmed (active):  ${summary.confirmed}
  Skipped unconfirmed: ${summary.skippedUnconfirmed}
  Created:             ${dryRun ? summary.wouldCreate + " (dry-run)" : summary.created}
  Updated:             ${dryRun ? summary.wouldUpdate + " (dry-run)" : summary.updated}
  Unchanged:           ${summary.unchanged}`);

    return { ok: true, databaseExists: true, summary };
  } catch (err) {
    console.error("Import failed:", err && err.message);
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
  const res = runImportCli(parsed);
  process.exit(res.ok ? 0 : 1);
}

module.exports = {
  importJobRequirements,
  validateProfileSkillsAgainstTaxonomy,
  FORBIDDEN_DUPLICATE_FIELDS,
  runImportCli,
  parseArgs,
};
