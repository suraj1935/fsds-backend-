"use strict";

/**
 * Years a candidate has spent in a job's field, measured from the resume.
 * Two sources, the larger one is used:
 *  - roles: dated roles whose own text names one of the field skills (overlapping roles are counted once)
 *  - stated: "5 years of hands-on work in Pardot" style statements
 * Returns { years, source } or { years: null, source: null } when nothing could be measured, so the caller can
 * fall back to total years and say so.
 */

function mergedMonths(ranges) {
  const sorted = ranges.slice().sort((a, b) => a.start - b.start);
  let total = 0;
  let cur = null;
  for (const r of sorted) {
    if (!cur || r.start > cur.end) {
      if (cur) total += cur.end - cur.start;
      cur = { start: r.start, end: r.end };
    } else if (r.end > cur.end) {
      cur.end = r.end;
    }
  }
  if (cur) total += cur.end - cur.start;
  return total;
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

function fieldExperience(profile, fieldSkills) {
  const none = { years: null, source: null };
  const wanted = new Set((Array.isArray(fieldSkills) ? fieldSkills : []).map((x) => String(x).trim().toLowerCase()).filter(Boolean));
  if (!profile || wanted.size === 0) return none;

  const roles = Array.isArray(profile.roles) ? profile.roles : null;
  const stated = profile.statedSkillYears && typeof profile.statedSkillYears === "object" ? profile.statedSkillYears : null;

  let roleYears = null;
  if (roles && roles.length > 0) {
    const hit = roles.filter((r) => Array.isArray(r.skills) && r.skills.some((s) => wanted.has(String(s).toLowerCase())));
    roleYears = round1(mergedMonths(hit) / 12);
  }

  let statedYears = null;
  if (stated) {
    for (const [skill, y] of Object.entries(stated)) {
      if (wanted.has(skill.toLowerCase()) && Number.isFinite(y) && (statedYears === null || y > statedYears)) statedYears = y;
    }
  }

  if (roleYears === null && statedYears === null) return none;
  if (statedYears !== null && (roleYears === null || statedYears > roleYears)) return { years: statedYears, source: "stated" };
  return { years: roleYears, source: "roles" };
}

module.exports = { fieldExperience, mergedMonths };
