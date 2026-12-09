"use strict";

const defaultTaxonomy = require("../taxonomy/skills.json");

const REPLY_JSON_SCHEMA = {
  type: "object",
  required: ["skills", "learningOnlySkills", "statedYears", "jobs", "flags"],
  additionalProperties: false,
  properties: {
    skills: {
      type: "array",
      items: {
        type: "object",
        required: ["name", "evidence"],
        properties: {
          name: { type: "string" },
          evidence: { type: "string" },
          inProject: { type: "boolean" },
        },
      },
    },
    learningOnlySkills: {
      type: "array",
      items: {
        type: "object",
        required: ["name", "evidence"],
        properties: {
          name: { type: "string" },
          evidence: { type: "string" },
        },
      },
    },
    statedYears: { type: ["number", "null"] },
    jobs: {
      type: "array",
      items: {
        type: "object",
        required: ["title", "startYear", "endYear"],
        properties: {
          title: { type: "string" },
          startMonth: { type: ["integer", "null"] },
          startYear: { type: "integer" },
          endMonth: { type: ["integer", "null"] },
          endYear: { type: ["integer", "string"] },
        },
      },
    },
    flags: {
      type: "array",
      items: { type: "string" },
    },
  },
};

function normalizeWhitespace(str) {
  return String(str || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripJsonFences(raw) {
  const trimmed = String(raw || "").trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

/**
 * Checks whether an evidence quote appears in the normalized resume text.
 * Collapses whitespace and ignores case, while enforcing alphanumeric word
 * boundaries at the edges so short quotes (e.g. "go") cannot match inside
 * unrelated words (e.g. "algorithms").
 */
function isEvidenceSupported(evidence, normalizedResume) {
  const normEv = normalizeWhitespace(evidence);
  if (!normEv || normEv.length < 2) return false;
  const escaped = escapeRegExp(normEv);
  const prefix = /^[a-z0-9]/i.test(normEv) ? "(?<![a-z0-9])" : "";
  const suffix = /[a-z0-9]$/i.test(normEv) ? "(?![a-z0-9])" : "";
  const pattern = new RegExp(`${prefix}${escaped}${suffix}`, "i");
  return pattern.test(normalizedResume);
}

/**
 * Computes total experience in years from structured job date ranges,
 * merging overlapping or contiguous month intervals (matching profileExtractor.js).
 */
function computeExperienceFromJobs(jobs) {
  if (!Array.isArray(jobs) || jobs.length === 0) return null;

  const ranges = [];
  for (const job of jobs) {
    if (!job || typeof job !== "object") continue;
    const startYear = Number(job.startYear);
    if (!Number.isInteger(startYear) || startYear < 1950 || startYear > 2030) continue;
    const startMonth =
      Number.isInteger(job.startMonth) && job.startMonth >= 1 && job.startMonth <= 12 ? job.startMonth : 6;
    const startTotal = startYear * 12 + (startMonth - 1);

    let endTotal;
    if (typeof job.endYear === "string" && /^present|current|now|ongoing$/i.test(job.endYear.trim())) {
      endTotal = 2026 * 12 + 10; // Late 2026 reference
    } else {
      const endYear = Number(job.endYear);
      if (!Number.isInteger(endYear) || endYear < 1950 || endYear > 2030) continue;
      const endMonth =
        Number.isInteger(job.endMonth) && job.endMonth >= 1 && job.endMonth <= 12 ? job.endMonth : 6;
      endTotal = endYear * 12 + (endMonth - 1);
    }

    if (endTotal >= startTotal) {
      ranges.push({ start: startTotal, end: endTotal + 1 });
    }
  }

  if (ranges.length === 0) return null;

  ranges.sort((a, b) => a.start - b.start);
  const merged = [];
  for (const range of ranges) {
    if (!merged.length || range.start > merged[merged.length - 1].end) {
      merged.push({ start: range.start, end: range.end });
    } else {
      merged[merged.length - 1].end = Math.max(merged[merged.length - 1].end, range.end);
    }
  }

  const totalMonths = merged.reduce((sum, r) => sum + (r.end - r.start), 0);
  const totalYears = Math.round((totalMonths / 12) * 10) / 10;
  return totalYears > 0 ? totalYears : null;
}

/** True when the quote contains the skill name or one of its alternate names as whole words (a plural is fine). */
function quoteNamesSkill(evidence, canonical, aliases) {
  const text = String(evidence || "").toLowerCase();
  const terms = [canonical, ...(Array.isArray(aliases) ? aliases : [])];
  for (const term of terms) {
    const t = String(term || "").trim().toLowerCase();
    if (!t) continue;
    const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp("(?<![a-z0-9])" + escaped + "(?:s|es)?(?![a-z0-9])").test(text)) return true;
  }
  return false;
}

/**
 * Validates an LLM reply against REPLY_JSON_SCHEMA, verifies every skill's
 * evidence quote against the redacted resume text, and computes total years
 * from structured job date ranges in code when no total is stated.
 */
function validateAndFilterReply(rawReply, redactedResumeText, taxonomy = defaultTaxonomy) {
  const errors = [];
  let parsed = rawReply;

  if (typeof rawReply === "string") {
    try {
      parsed = JSON.parse(stripJsonFences(rawReply));
    } catch (err) {
      return {
        validJson: false,
        validSchema: false,
        errors: [`Invalid JSON: ${err.message}`],
        profile: {
          skills: [],
          learningSkills: [],
          experience: null,
          experienceSource: null,
          experienceDiscrepancy: null,
          jobs: [],
          flags: [],
        },
        unsupportedSkills: [],
        droppedUnknownSkills: [],
      };
    }
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      validJson: true,
      validSchema: false,
      errors: ["Reply must be a JSON object."],
      profile: {
        skills: [],
        learningSkills: [],
        experience: null,
        experienceSource: null,
        experienceDiscrepancy: null,
        jobs: [],
        flags: [],
      },
      unsupportedSkills: [],
      droppedUnknownSkills: [],
    };
  }

  if (!Array.isArray(parsed.skills)) errors.push("skills must be an array");
  if (!Array.isArray(parsed.learningOnlySkills)) errors.push("learningOnlySkills must be an array");
  if (parsed.statedYears !== null && parsed.statedYears !== undefined && (typeof parsed.statedYears !== "number" || Number.isNaN(parsed.statedYears))) {
    errors.push("statedYears must be a number or null");
  }
  if (!Array.isArray(parsed.jobs)) errors.push("jobs must be an array");
  if (!Array.isArray(parsed.flags)) errors.push("flags must be an array");

  const canonicalByLower = new Map();
  const categoryByCanonical = new Map();
  for (const entry of taxonomy.skills || []) {
    canonicalByLower.set(entry.name.toLowerCase(), entry.name);
    categoryByCanonical.set(entry.name, entry.category || "general");
  }
  // The model often writes a known alternate name ("Vlocity", "OmniScripts"). Accept it and map it to the
  // canonical skill. Ambiguous entries (short names that mean other things) keep exact-name matching only.
  // The word-for-word quote check below still applies to every skill.
  for (const entry of taxonomy.skills || []) {
    if (entry.ambiguous) continue;
    for (const alias of entry.aliases || []) {
      const key = String(alias).trim().toLowerCase();
      if (key && !canonicalByLower.has(key)) canonicalByLower.set(key, entry.name);
    }
  }

  const aliasesByCanonical = new Map();
  for (const entry of taxonomy.skills || []) aliasesByCanonical.set(entry.name, entry.aliases || []);

  const normalizedResume = normalizeWhitespace(redactedResumeText);
  const keptSkillsMap = new Map();
  const unsupportedSkills = [];
  const droppedUnknownSkills = [];

  if (Array.isArray(parsed.skills)) {
    for (const item of parsed.skills) {
      if (!item || typeof item !== "object" || typeof item.name !== "string") {
        errors.push("Each skill entry must have a string name");
        continue;
      }
      const canonical = canonicalByLower.get(item.name.trim().toLowerCase());
      if (!canonical) {
        droppedUnknownSkills.push(item.name);
        continue;
      }
      const evidence = typeof item.evidence === "string" ? item.evidence : "";
      if (!isEvidenceSupported(evidence, normalizedResume)) {
        unsupportedSkills.push({ name: canonical, evidence });
        continue;
      }
      // The quote must really name the skill (its name or a known alternate name). A quote that exists in the
      // resume but says something else ("SOQL" for SQL, "Apex" for JavaScript) is not proof of the skill.
      if (!quoteNamesSkill(evidence, canonical, aliasesByCanonical.get(canonical))) {
        unsupportedSkills.push({ name: canonical, evidence });
        continue;
      }
      if (!keptSkillsMap.has(canonical)) {
        keptSkillsMap.set(canonical, {
          skill: canonical,
          levelOfEvidence: item.inProject ? "shown_in_project" : "mentioned",
          sourceLocation: item.inProject ? "Experience" : "Skills",
          category: categoryByCanonical.get(canonical) || "general",
          evidence,
        });
      }
    }
  }

  const learningSkillsMap = new Map();
  if (Array.isArray(parsed.learningOnlySkills)) {
    for (const item of parsed.learningOnlySkills) {
      const name = typeof item === "string" ? item : item && item.name;
      const evidence = typeof item === "object" && item && typeof item.evidence === "string" ? item.evidence : "";
      if (typeof name !== "string") continue;
      const canonical = canonicalByLower.get(name.trim().toLowerCase());
      if (!canonical || keptSkillsMap.has(canonical)) continue;
      if (evidence && !isEvidenceSupported(evidence, normalizedResume)) {
        unsupportedSkills.push({ name: canonical, evidence });
        continue;
      }
      learningSkillsMap.set(canonical, {
        skill: canonical,
        levelOfEvidence: "learning_only",
        sourceLocation: "Learning",
        category: categoryByCanonical.get(canonical) || "general",
      });
    }
  }

  const statedYears =
    typeof parsed.statedYears === "number" && !Number.isNaN(parsed.statedYears) && parsed.statedYears >= 0 && parsed.statedYears <= 60
      ? Math.round(parsed.statedYears * 10) / 10
      : null;

  const jobsList = Array.isArray(parsed.jobs) ? parsed.jobs : [];
  const datesYears = computeExperienceFromJobs(jobsList);

  let finalExperience = null;
  let experienceSource = null;
  let experienceDiscrepancy = null;

  if (statedYears !== null) {
    finalExperience = statedYears;
    experienceSource = "stated";
    if (datesYears !== null && Math.abs(statedYears - datesYears) > 2) {
      experienceDiscrepancy = {
        stated: statedYears,
        fromDates: datesYears,
        diff: Math.round(Math.abs(statedYears - datesYears) * 10) / 10,
      };
    }
  } else if (datesYears !== null && datesYears > 0) {
    finalExperience = datesYears;
    experienceSource = "from dates";
  }

  const flags = Array.isArray(parsed.flags)
    ? parsed.flags.filter((f) => typeof f === "string" && f.trim().length > 0).map((f) => f.trim())
    : [];

  return {
    validJson: true,
    validSchema: errors.length === 0,
    errors,
    profile: {
      skills: Array.from(keptSkillsMap.values()),
      learningSkills: Array.from(learningSkillsMap.values()),
      experience: finalExperience,
      experienceSource,
      experienceDiscrepancy,
      jobs: jobsList,
      flags,
    },
    unsupportedSkills,
    droppedUnknownSkills,
  };
}

function applyAddOnlyMode({ rulesSkills = [], rulesYears = null, llmProfile = null }) {
  const baseSkills = Array.isArray(rulesSkills) ? [...rulesSkills] : [];
  const existing = new Set(baseSkills.map((s) => String(typeof s === "string" ? s : s.skill).toLowerCase()));
  const suggestedSkills = [];

  const llmSkills = llmProfile && Array.isArray(llmProfile.skills) ? llmProfile.skills : [];
  for (const sk of llmSkills) {
    if (!sk || !sk.skill || !sk.evidence) continue;
    const key = sk.skill.toLowerCase();
    if (!existing.has(key)) {
      existing.add(key);
      suggestedSkills.push({
        ...sk,
        status: "suggested, needs review",
      });
    }
  }

  return {
    skills: [...baseSkills, ...suggestedSkills],
    suggestedSkills,
    experience: rulesYears,
  };
}

module.exports = {
  REPLY_JSON_SCHEMA,
  isEvidenceSupported,
  computeExperienceFromJobs,
  validateAndFilterReply,
  applyAddOnlyMode,
};
