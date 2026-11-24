#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const { SqliteTalentRepository } = require("../server/talent/repository/sqliteTalentRepository");

function parseArgs(args) {
  let filePath = null;
  let dbPath = null;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith("--file=")) {
      filePath = arg.split("=")[1];
    } else if (arg === "--file" && i + 1 < args.length) {
      filePath = args[++i];
    } else if (arg.startsWith("--db=")) {
      dbPath = arg.split("=")[1];
    } else if (arg === "--db" && i + 1 < args.length) {
      dbPath = args[++i];
    } else if (!arg.startsWith("-") && !filePath) {
      filePath = arg;
    }
  }

  return { filePath, dbPath };
}

function truncate(str, maxLen = 30) {
  if (!str) return "";
  const s = String(str);
  return s.length > maxLen ? s.slice(0, maxLen - 3) + "..." : s;
}

function formatJobTable(jobs) {
  if (!jobs || jobs.length === 0) {
    return "(no jobs found)";
  }

  const rows = jobs.map((j) => {
    const id = j.id || j.jobId || "";
    const title = j.title || "";
    const status = j.status || (j.confirmed ? "open" : "draft");
    const must = (j.mustHaveSkills || j.mandatorySkills || []).join(", ") || "-";
    const nice = (j.niceToHaveSkills || j.preferredSkills || []).join(", ") || "-";
    const minYears = j.minExperienceYears !== undefined && j.minExperienceYears !== null
      ? String(j.minExperienceYears)
      : (j.minimumExperience !== undefined && j.minimumExperience !== null
        ? String(j.minimumExperience)
        : "-");
    const domain = j.domain || j.category || "-";
    const confirmation = j.confirmed !== undefined
      ? (j.confirmed ? "confirmed" : "draft")
      : (status === "open" ? "confirmed" : "draft");

    return {
      ID: id,
      Title: title,
      Status: status,
      "Must-Have Skills": must,
      "Nice-To-Have Skills": nice,
      "Min Years": minYears,
      Domain: domain,
      "Confirmed / Draft": confirmation,
    };
  });

  return rows;
}

function printJobTable(jobs, logger = console) {
  const formatted = formatJobTable(jobs);
  if (typeof formatted === "string") {
    logger.log(formatted);
    return;
  }
  logger.table(formatted);
}

function runListCli(options = {}) {
  let { filePath, dbPath } = options;

  // If neither specified, check default paths
  if (!filePath && !dbPath) {
    const defaultJson = path.join(__dirname, "..", "data", "job-requirements.json");
    const defaultDraft = path.join(__dirname, "..", "data", "job-requirements.draft.json");
    const defaultDb = process.env.TALENT_DB_PATH || path.join(__dirname, "..", "data", "talent", "talent.sqlite");

    if (fs.existsSync(defaultJson)) {
      filePath = defaultJson;
    } else if (fs.existsSync(defaultDb)) {
      dbPath = defaultDb;
    } else if (fs.existsSync(defaultDraft)) {
      filePath = defaultDraft;
    } else {
      console.log("No job profiles found (checked data/job-requirements.json, talent.sqlite, and draft).");
      return { ok: true, jobs: [] };
    }
  }

  // 1. Read from JSON file if given
  if (filePath) {
    if (!fs.existsSync(filePath)) {
      console.error(`Error: File not found: ${filePath}`);
      return { ok: false, error: "file not found" };
    }
    const raw = fs.readFileSync(filePath, "utf8");
    const data = JSON.parse(raw);
    const jobs = Array.isArray(data) ? data : (data.jobs || data.profiles || []);
    console.log(`--- Job Requirement Profiles (${filePath}) ---\n`);
    printJobTable(jobs);
    return { ok: true, source: "file", jobs };
  }

  // 2. Read from Database if given
  if (dbPath) {
    if (!fs.existsSync(dbPath)) {
      console.error(`Error: Database not found: ${dbPath}`);
      return { ok: false, error: "db not found" };
    }
    let db = null;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
      db.exec("PRAGMA query_only = ON;");
      const repo = new SqliteTalentRepository(db);
      const jobs = repo.listJobs();
      console.log(`--- Job Requirement Profiles from Database (${dbPath}) ---\n`);
      printJobTable(jobs);
      return { ok: true, source: "db", jobs };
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

  return { ok: true, jobs: [] };
}

if (require.main === module) {
  const parsed = parseArgs(process.argv.slice(2));
  const res = runListCli(parsed);
  process.exit(res.ok ? 0 : 1);
}

module.exports = {
  formatJobTable,
  printJobTable,
  runListCli,
  parseArgs,
};
