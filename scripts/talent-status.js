#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const dbPath = process.env.TALENT_DB_PATH || path.join(__dirname, "..", "data", "talent", "talent.sqlite");

if (!fs.existsSync(dbPath)) {
  console.log(`Talent database does not exist at: ${dbPath}`);
  process.exit(0);
}

let db = null;
try {
  db = new DatabaseSync(dbPath, { readOnly: true });
  db.exec("PRAGMA query_only = ON;");

  const tables = [
    "schema_version",
    "candidates",
    "resumes",
    "jobs",
    "candidate_skills",
    "match_results",
    "recruitment_stages",
    "recruiter_reviews",
    "audit_log",
    "applications",
    "candidate_links",
    "candidate_profiles",
  ];

  console.log("--- Talent Database Status ---");
  console.log(`Database: ${dbPath}`);
  console.log("\nTable Row Counts:");

  for (const table of tables) {
    try {
      const row = db.prepare(`SELECT COUNT(*) AS count FROM ${table};`).get();
      console.log(`  ${table}: ${row.count}`);
    } catch {
      console.log(`  ${table}: (table not found)`);
    }
  }

  console.log("\nResumes by Processing Status:");
  try {
    const statusRows = db
      .prepare("SELECT processing_status, COUNT(*) AS count FROM resumes GROUP BY processing_status ORDER BY count DESC;")
      .all();
    if (statusRows.length === 0) {
      console.log("  (no resumes)");
    } else {
      for (const row of statusRows) {
        console.log(`  ${row.processing_status}: ${row.count}`);
      }
    }
  } catch {
    console.log("  (resumes table not found)");
  }
  console.log("\nCandidate Links by Platform:");
  try {
    const linkRows = db
      .prepare("SELECT platform, COUNT(*) AS count FROM candidate_links GROUP BY platform ORDER BY count DESC;")
      .all();
    if (linkRows.length === 0) {
      console.log("  (no candidate links)");
    } else {
      for (const row of linkRows) {
        console.log(`  ${row.platform}: ${row.count}`);
      }
    }
  } catch {
    console.log("  (candidate_links table not found)");
  }
} catch (err) {
  console.error("Error reading talent database:", err && err.message);
  process.exit(1);
} finally {
  if (db) {
    try {
      db.close();
    } catch {
      /* ignore */
    }
  }
}
