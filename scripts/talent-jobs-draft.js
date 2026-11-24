#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { validateJobRequirementProfile } = require("../server/talent/schemas/jobRequirementProfileSchema");
const defaultTaxonomy = require("../server/talent/taxonomy/skills.json");

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildSkillPattern(term) {
  const lower = term.toLowerCase();
  if (lower === "c++") return /(?<![a-zA-Z0-9_#+])C\+\+(?![a-zA-Z0-9_#+])/;
  if (lower === "c#") return /(?<![a-zA-Z0-9_#+])C#(?![a-zA-Z0-9_#+])/;
  if (lower === ".net") return /(?<![a-zA-Z0-9_#+])\.NET(?![a-zA-Z0-9_#+])/i;
  if (lower === "node.js") return /(?<![a-zA-Z0-9_#+])Node\.js(?![a-zA-Z0-9_#+])/i;
  const escaped = escapeRegex(term);
  return new RegExp(`(?<![a-zA-Z0-9_#+])${escaped}(?![a-zA-Z0-9_#+])`, "i");
}

function buildAmbiguousSkillPattern(term) {
  if (term === "C++") return /(?<![a-zA-Z0-9_#+])C\+\+(?![a-zA-Z0-9_#+])/;
  if (term === "C#") return /(?<![a-zA-Z0-9_#+])C#(?![a-zA-Z0-9_#+])/;
  const escaped = escapeRegex(term);
  return new RegExp(`(?<![a-zA-Z0-9_#+])${escaped}(?![a-zA-Z0-9_#+])`);
}

function slugify(text) {
  if (!text || typeof text !== "string") return "job";
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "job";
}

function parseMinExperience(val) {
  if (typeof val === "number" && !Number.isNaN(val)) {
    return val >= 0 ? val : null;
  }
  if (!val || typeof val !== "string") {
    return null;
  }
  const trimmed = val.trim();
  if (!trimmed) return null;

  // Plain number: "7", "1", "0"
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    return Number(trimmed);
  }

  // Range: "8 to 12 years", "8-12 years", "8 - 12 yrs" -> take minimum
  const rangeMatch = trimmed.match(/^(\d+(\.\d+)?)\s*(?:to|-)\s*(\d+(\.\d+)?)\s*(?:\+\s*)?(?:years?|yrs?)/i);
  if (rangeMatch) {
    return Number(rangeMatch[1]);
  }

  // "5+ years", "4+ years Pardot", "5 years"
  const plusMatch = trimmed.match(/^(\d+(\.\d+)?)\s*(?:\+\s*)?(?:years?|yrs?)/i);
  if (plusMatch) {
    return Number(plusMatch[1]);
  }

  return null;
}

/**
 * Matches taxonomy skills in a given piece of text.
 * Returns array of canonical skill names found.
 */
function matchSkillsInText(text, taxonomy = defaultTaxonomy) {
  if (!text || typeof text !== "string") return [];
  const found = new Set();

  for (const entry of taxonomy.skills) {
    const isAmbiguous = Boolean(entry.ambiguous);
    const terms = [entry.name, ...(entry.aliases || [])];

    for (const term of terms) {
      const pattern = isAmbiguous
        ? buildAmbiguousSkillPattern(term)
        : buildSkillPattern(term);

      if (pattern.test(text)) {
        found.add(entry.name);
        break;
      }
    }
  }

  return Array.from(found);
}

const REQUIREMENT_PATTERN = /(?:requirements?|required|must(?:\s+have)?|mandatory|essential|minimum\s+qualifications?)\b/i;
const NICE_TO_HAVE_PATTERN = /(?:nice\s+to\s+have|preferred|optional|bonus|desirable|plus)\b/i;
const ROLE_STOP_WORDS = new Set([
  "developer", "lead", "senior", "junior", "architect", "engineer", "scientist",
  "consultant", "manager", "specialist", "administrator", "admin", "analyst",
  "with", "and", "or", "for", "in", "at", "to", "of", "a", "an", "the", "/"
]);
const GENERIC_TITLE_WORDS = new Set([
  ...ROLE_STOP_WORDS,
  "data", "business", "technical", "cloud", "security", "digital", "system", "systems"
]);

/**
 * Generates job requirement profiles from openings data.
 */
function generateJobDrafts(openingsData, options = {}) {
  const taxonomy = options.taxonomy || defaultTaxonomy;
  const openingsList = Array.isArray(openingsData)
    ? openingsData
    : (openingsData && Array.isArray(openingsData.openings) ? openingsData.openings : []);

  const profiles = [];
  const unknownSkills = [];

  for (const opening of openingsList) {
    const stableId = (opening.id && String(opening.id).trim())
      ? String(opening.id).trim()
      : slugify(opening.title);

    // Location extraction: location if present
    const locationList = Array.isArray(opening.locations)
      ? opening.locations.filter(Boolean)
      : (opening.location ? [String(opening.location).trim()] : []);
    const location = locationList.length > 0 ? locationList.join(", ") : null;

    // Experience extraction: strictly stated years, never guess
    let minExperienceYears = parseMinExperience(opening.experience);
    const experienceText = opening.experience ? String(opening.experience).trim() : null;

    // Separate text into requirement sections vs nice-to-have sections
    const mustHaveSet = new Set();
    const niceToHaveSet = new Set();

    // Check explicit requirement fields if present
    if (opening.requirements) {
      const reqSkills = matchSkillsInText(String(opening.requirements), taxonomy);
      for (const s of reqSkills) mustHaveSet.add(s);
    }
    if (Array.isArray(opening.mandatorySkills)) {
      for (const s of opening.mandatorySkills) {
        const canonical = matchSkillsInText(s, taxonomy);
        if (canonical.length > 0) {
          for (const c of canonical) mustHaveSet.add(c);
        }
      }
    }

    // Process summary/description line by line to detect required vs nice-to-have
    const fullText = [opening.summary, opening.description].filter(Boolean).join("\n");
    if (fullText) {
      const lines = fullText.split(/\r?\n/);
      let inRequirementsBlock = false;

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;

        if (NICE_TO_HAVE_PATTERN.test(trimmed)) {
          inRequirementsBlock = false;
        } else if (REQUIREMENT_PATTERN.test(trimmed)) {
          inRequirementsBlock = true;
        }

        const lineSkills = matchSkillsInText(trimmed, taxonomy);
        if (NICE_TO_HAVE_PATTERN.test(trimmed)) {
          for (const s of lineSkills) niceToHaveSet.add(s);
        } else if (inRequirementsBlock || REQUIREMENT_PATTERN.test(trimmed)) {
          for (const s of lineSkills) mustHaveSet.add(s);
        } else {
          for (const s of lineSkills) niceToHaveSet.add(s);
        }
      }
    }

    // Check opening.skills array
    if (Array.isArray(opening.skills)) {
      for (const rawSkill of opening.skills) {
        const matched = matchSkillsInText(rawSkill, taxonomy);
        if (matched.length > 0) {
          for (const s of matched) {
            // Unless opening has explicit requirement indicator, default to niceToHave
            niceToHaveSet.add(s);
          }
        } else {
          // Skill mentioned in opening that taxonomy does not know
          unknownSkills.push({
            openingId: stableId,
            openingTitle: opening.title || "",
            skill: rawSkill,
          });
        }
      }
    }

    // Also check title for skills or unknown skill terms
    if (opening.title) {
      const titleSkills = matchSkillsInText(opening.title, taxonomy);
      if (titleSkills.length > 0) {
        for (const s of titleSkills) {
          niceToHaveSet.add(s);
        }
      } else {
        // No taxonomy skills matched in title; check if non-role terms exist
        const titleTokens = opening.title
          .replace(/[/\\(),.-]/g, " ")
          .split(/\s+/)
          .filter((t) => t.trim().length > 1 && !GENERIC_TITLE_WORDS.has(t.toLowerCase()));
        for (const token of titleTokens) {
          const matchedToken = matchSkillsInText(token, taxonomy);
          if (matchedToken.length === 0) {
            unknownSkills.push({
              openingId: stableId,
              openingTitle: opening.title,
              skill: token,
            });
          }
        }
      }
    }

    // Must-have takes precedence; remove any must-haves from nice-to-have
    for (const must of mustHaveSet) {
      niceToHaveSet.delete(must);
    }

    const mustHaveSkills = Array.from(mustHaveSet).sort();
    const niceToHaveSkills = Array.from(niceToHaveSet).sort();
    const allSkills = Array.from(new Set([...mustHaveSkills, ...niceToHaveSkills])).sort();

    const profile = {
      id: stableId,
      title: opening.title || "Untitled Opening",
      locations: locationList,
      mustHaveSkills,
      niceToHaveSkills,
      minExperienceYears,
      experienceText,
      domain: opening.category || "",
      status: "draft",
      confirmed: false,
    };

    profiles.push(profile);
  }

  return { profiles, unknownSkills };
}

/**
 * Maps a simplified job requirement profile to JobRequirementProfile_v1.0 schema for validation.
 */
function toJobRequirementProfile(entry) {
  return {
    schemaVersion: "1.0",
    jobId: entry.id,
    title: entry.title,
    locations: entry.locations || [],
    mandatorySkills: entry.mustHaveSkills || [],
    preferredSkills: entry.niceToHaveSkills || [],
    allSkills: Array.from(new Set([...(entry.mustHaveSkills || []), ...(entry.niceToHaveSkills || [])])).sort(),
    minimumExperience: entry.minExperienceYears !== undefined ? entry.minExperienceYears : null,
    maximumExperience: null,
    experienceText: entry.experienceText || "",
    category: entry.domain || "",
    status: entry.status || (entry.confirmed ? "open" : "draft"),
    lastUpdatedAt: new Date().toISOString(),
  };
}

function parseArgs(args) {
  let openingsPath = null;
  let outPath = null;
  let force = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--force") {
      force = true;
    } else if (arg.startsWith("--openings=")) {
      openingsPath = arg.split("=")[1];
    } else if (arg === "--openings" && i + 1 < args.length) {
      openingsPath = args[++i];
    } else if (arg.startsWith("--out=")) {
      outPath = arg.split("=")[1];
    } else if (arg === "--out" && i + 1 < args.length) {
      outPath = args[++i];
    }
  }

  return { openingsPath, outPath, force };
}

function runDraftCli(options = {}) {
  const openingsPath = options.openingsPath || path.join(__dirname, "..", "data", "openings.json");
  const outPath = options.outPath || path.join(__dirname, "..", "data", "job-requirements.draft.json");
  const force = options.force || false;

  if (!fs.existsSync(openingsPath)) {
    console.error(`Error: openings file does not exist at: ${openingsPath}`);
    return { ok: false, error: "openings file not found" };
  }

  if (fs.existsSync(outPath) && !force) {
    console.error(`Error: Refusing to overwrite existing draft file without --force: ${outPath}`);
    return { ok: false, error: "destination file exists (use --force)" };
  }

  const raw = fs.readFileSync(openingsPath, "utf8");
  const openingsData = JSON.parse(raw);
  const { profiles, unknownSkills } = generateJobDrafts(openingsData);

  // Validate each generated profile against JobRequirementProfileSchema_v1
  for (const prof of profiles) {
    const val = validateJobRequirementProfile(toJobRequirementProfile(prof));
    if (!val.ok) {
      console.warn(`Warning: Profile ${prof.id} failed schema validation:`, val.errors);
    }
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(profiles, null, 2) + "\n", "utf8");

  console.log(`Successfully generated ${profiles.length} job requirement draft profiles to:`);
  console.log(`  ${outPath}`);

  if (unknownSkills.length > 0) {
    console.log(`\nSkills mentioned in openings not found in taxonomy (${unknownSkills.length}):`);
    for (const item of unknownSkills) {
      console.log(`  - "${item.skill}" (in job: ${item.openingId} - ${item.openingTitle})`);
    }
  } else {
    console.log("\nUnknown skills: None (all opening skills mapped to taxonomy).");
  }

  return { ok: true, count: profiles.length, profiles, unknownSkills, outPath };
}

if (require.main === module) {
  const parsed = parseArgs(process.argv.slice(2));
  const res = runDraftCli(parsed);
  process.exit(res.ok ? 0 : 1);
}

module.exports = {
  generateJobDrafts,
  toJobRequirementProfile,
  parseMinExperience,
  matchSkillsInText,
  slugify,
  runDraftCli,
};
