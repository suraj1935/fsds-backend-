#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const { SqliteTalentRepository } = require("../server/talent/repository/sqliteTalentRepository");
const { parseResumeSections } = require("../server/talent/extraction/profileExtractor");
const { getDefaultTaxonomy } = require("../server/talent/extraction/processResumeProfile");

const STOP_WORDS = new Set([
  "and", "the", "or", "in", "on", "at", "to", "for", "with", "of", "a", "an",
  "is", "are", "was", "were", "be", "been", "being", "have", "has", "had",
  "do", "does", "did", "can", "could", "will", "would", "shall", "should",
  "may", "might", "must", "skills", "technical", "technologies", "proficient",
  "experience", "knowledge", "hands", "working", "strong", "good", "basic",
  "intermediate", "advanced", "years", "year", "familiar", "expertise",
  "tools", "frameworks", "libraries", "languages", "environments", "platforms",
  "methodologies", "practices", "concepts", "overview", "core", "proficiencies",
  "etc", "including", "such", "well", "using", "used", "across", "various"
]);

function parseArgs(args) {
  let top = 50;
  let dbPath = null;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith("--top=")) {
      top = parseInt(arg.split("=")[1], 10);
    } else if (arg === "--top" && i + 1 < args.length) {
      top = parseInt(args[++i], 10);
    } else if (arg.startsWith("--db=")) {
      dbPath = arg.split("=")[1];
    } else if (arg === "--db" && i + 1 < args.length) {
      dbPath = args[++i];
    }
  }

  return {
    top: Number.isFinite(top) && top > 0 ? top : 50,
    dbPath,
  };
}

function buildKnownTermsSet(taxonomy) {
  const known = new Set();
  const add = (str) => {
    if (!str || typeof str !== "string") return;
    known.add(str.trim().toLowerCase());
  };

  const skills = Array.isArray(taxonomy.skills) ? taxonomy.skills : [];
  for (const item of skills) {
    add(item.name);
    if (Array.isArray(item.aliases)) {
      for (const al of item.aliases) add(al);
    }
  }

  const certs = Array.isArray(taxonomy.certifications) ? taxonomy.certifications : [];
  for (const cert of certs) {
    if (typeof cert === "string") add(cert);
    else if (cert && cert.name) add(cert.name);
  }

  return known;
}

function extractSkillSectionTokens(skillsText, knownTerms) {
  if (!skillsText) return [];
  // Tokenize by commas, slashes, bullets, newlines, semicolons, pipe, and tabs
  const rawSegments = skillsText.split(/[,;\n\r\t•|/]+/);
  const candidates = [];

  for (let segment of rawSegments) {
    segment = segment.trim();
    if (!segment) continue;

    // Clean leading/trailing bullets, dashes, colons
    segment = segment.replace(/^[-*•:\s]+|[-*•:\s]+$/g, "").trim();
    if (segment.length < 2 || segment.length > 40) continue;

    const lower = segment.toLowerCase();
    if (STOP_WORDS.has(lower)) continue;
    if (knownTerms.has(lower)) continue;
    if (/^\d+(\.\d+)?(\+)?$/.test(segment)) continue;

    candidates.push(segment);
  }

  return candidates;
}

async function runSkillGaps(options = {}) {
  const dbPath = options.dbPath || process.env.TALENT_DB_PATH || path.join(__dirname, "..", "data", "talent", "talent.sqlite");
  const top = options.top || 50;
  const logger = options.logger || console;
  const taxonomy = options.taxonomy || getDefaultTaxonomy();

  if (!fs.existsSync(dbPath)) {
    logger.log(`Talent database does not exist at: ${dbPath}`);
    return { ok: true, databaseExists: false, gaps: [] };
  }

  let db = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    db.exec("PRAGMA query_only = ON;");

    const repo = new SqliteTalentRepository(db);
    const resumes = repo.listResumes();

    const knownTerms = buildKnownTermsSet(taxonomy);
    const counts = new Map();

    let scannedCount = 0;
    for (const resume of resumes) {
      if (!resume.extractedText) continue;
      scannedCount++;
      const sections = parseResumeSections(resume.extractedText);
      const skillsText = sections.Skills || sections.skills || "";
      if (!skillsText) continue;

      const tokens = extractSkillSectionTokens(skillsText, knownTerms);
      for (const t of tokens) {
        const canonical = t.toLowerCase();
        counts.set(canonical, (counts.get(canonical) || 0) + 1);
      }
    }

    const sortedGaps = Array.from(counts.entries())
      .map(([token, count]) => ({ token, count }))
      .sort((a, b) => b.count - a.count || a.token.localeCompare(b.token))
      .slice(0, top);

    logger.log(`\n--- Skill Gaps Analysis (Top ${top}) ---`);
    logger.log(`Resumes Scanned: ${scannedCount}`);
    logger.log(`Distinct Non-Taxonomy Tokens: ${counts.size}\n`);

    if (sortedGaps.length === 0) {
      logger.log("  (no unmapped skill tokens found)");
    } else {
      for (let i = 0; i < sortedGaps.length; i++) {
        const item = sortedGaps[i];
        logger.log(`  ${String(i + 1).padStart(2)}. ${item.token} (${item.count})`);
      }
    }

    return { ok: true, databaseExists: true, scannedCount, gaps: sortedGaps };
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
  runSkillGaps(parsed)
    .then((res) => {
      process.exit(res.ok ? 0 : 1);
    })
    .catch((err) => {
      console.error("Skill gaps analysis failed:", err && err.message);
      process.exit(1);
    });
}

module.exports = {
  runSkillGaps,
  parseArgs,
  buildKnownTermsSet,
  extractSkillSectionTokens,
};
