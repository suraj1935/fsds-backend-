"use strict";

/**
 * Turns a job from the careers page into a requirement list that the matcher can score against.
 * The draft is only a suggestion. A person reviews it, changes it if needed and confirms it.
 */

const defaultTaxonomy = require("../taxonomy/skills.json");
require("../taxonomy/customSkills").load(); // skills staff added by hand join the list

function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function termRegex(term, ambiguous) {
  const t = String(term).trim();
  const lower = t.toLowerCase();
  const edge = "(?<![a-zA-Z0-9_#+])";
  const edgeEnd = "(?![a-zA-Z0-9_#+])";
  if (lower === "c++") return /(?<![a-zA-Z0-9_#+])C\+\+(?![a-zA-Z0-9_#+])/;
  if (lower === "c#") return /(?<![a-zA-Z0-9_#+])C#(?![a-zA-Z0-9_#+])/;
  return new RegExp(edge + escapeRegex(t) + "(?:s|es)?" + edgeEnd, ambiguous ? "" : "i");
}

/** Canonical skill names found in a piece of text, in taxonomy order. */
function skillsInText(text, taxonomy = defaultTaxonomy) {
  const s = String(text || "");
  if (!s.trim()) return [];
  const found = [];
  for (const entry of taxonomy.skills || []) {
    const terms = [entry.name, ...(entry.aliases || [])];
    if (terms.some((t) => termRegex(t, Boolean(entry.ambiguous)).test(s))) found.push(entry.name);
  }
  return found;
}

/** First number in an experience text such as "5+ years", "8 to 12 years", "4+ years Pardot" or "7". */
function parseMinYears(text) {
  if (typeof text === "number" && Number.isFinite(text) && text >= 0) return text;
  const m = String(text || "").match(/(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : null;
}

/**
 * Suggested requirements for one opening.
 * Skills named in the job's skill list or title are suggested as must-have.
 * Skills that only appear in the short summary are suggested as nice-to-have.
 */
function deriveDraft(opening, taxonomy = defaultTaxonomy) {
  const listed = skillsInText([...(opening.skills || []), opening.title || ""].join(", "), taxonomy);
  const inSummary = skillsInText(opening.summary || "", taxonomy).filter((s) => !listed.includes(s));
  // Years are counted in the skills named in the job title, but not a general skill that is only part of a longer
  // one in the same title (Salesforce inside Salesforce Vlocity). The reviewer can change this.
  const inTitle = skillsInText(opening.title || "", taxonomy);
  const experienceSkills = inTitle.filter((a) => !inTitle.some((b) => b !== a && b.toLowerCase().includes(a.toLowerCase())));
  return { mustHave: listed, niceToHave: inSummary, minYears: parseMinYears(opening.experience), experienceSkills };
}

/** Maps typed names (canonical or alternate names) to canonical skills. Reports names that are not in the skill list. */
function normalizeSkills(list, taxonomy = defaultTaxonomy) {
  const byLower = new Map();
  for (const e of taxonomy.skills || []) byLower.set(e.name.toLowerCase(), e.name);
  for (const e of taxonomy.skills || []) {
    if (e.ambiguous) continue;
    for (const a of e.aliases || []) {
      const k = String(a).trim().toLowerCase();
      if (k && !byLower.has(k)) byLower.set(k, e.name);
    }
  }
  const skills = [];
  const unknown = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const name = String(raw == null ? "" : raw).trim();
    if (!name) continue;
    const canonical = byLower.get(name.toLowerCase());
    if (!canonical) unknown.push(name.slice(0, 60));
    else if (!skills.includes(canonical)) skills.push(canonical);
  }
  return { skills, unknown };
}

/** not_set: nothing confirmed yet. confirmed: saved and the careers listing has not changed since. changed: listing edited after. */
function stateFor(opening, job) {
  if (!job) return "not_set";
  const jobTime = Date.parse(job.lastUpdatedAt || job.updatedAt || "");
  const openTime = Date.parse(opening.updatedAt || "");
  if (Number.isFinite(jobTime) && Number.isFinite(openTime) && openTime > jobTime) return "changed";
  return "confirmed";
}

module.exports = { skillsInText, parseMinYears, deriveDraft, normalizeSkills, stateFor };
