// Turns the interview transcript into a plain profile for the recruiter. No scoring, no pass or fail.
// Everything comes from the candidate's own words (short quotes), so a recruiter can check it.
// Communication style is not rated on purpose: confident writing must not count as skill.
const { skillsInText } = require("../talent/jobs/careersJobs");

const clean = (s, n) => String(s == null ? "" : s).replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim().slice(0, n);
const sentences = (t) => String(t || "").split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
const pick = (t, re) => { const s = sentences(t).find((x) => re.test(x)); return s ? clean(s, 220) : ""; };

function cleanInterview(raw) {
  let v = raw;
  if (typeof raw === "string") { try { v = JSON.parse(raw); } catch { v = null; } }
  if (!v || typeof v !== "object") return null;
  const t = (Array.isArray(v.transcript) ? v.transcript : []).slice(0, 6).map((x) => ({
    id: clean(x && x.id, 40), kind: x && x.kind === "followup" ? "followup" : "core", q: clean(x && x.q, 300),
    a: String((x && x.a) == null ? "" : x.a).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, 800), notWorked: !!(x && x.skipped),
  })).filter((x) => x.q && (x.a || x.notWorked));
  if (!t.length) return null;
  return { callMe: clean(v.callMe, 60), role: clean(v.role, 160), transcript: t };
}

function buildProfile(interview) {
  if (!interview) return null;
  const by = (id) => interview.transcript.filter((x) => x.id === id || x.id === "followup-" + id).map((x) => x.a).join(" ");
  const bg = by("background"), tech = by("technical"), proj = by("project"), avail = by("availability");
  const all = interview.transcript.map((x) => x.a).join("\n");
  const yrs = [...bg.matchAll(/(\d+(?:\.\d+)?)\s*\+?\s*(?:years?|yrs?)/gi)].map((m) => Number(m[1]));
  const notWorked = interview.transcript.filter((x) => x.notWorked).map((x) => x.id);
  const own = /\b(i|my)\s+(built|build|developed|designed|configured|implemented|wrote|created|deployed|set up|trained|tuned|fixed|led|managed|owned)\b/i;
  const teamOnly = /\b(we|our team|the team)\b/i;
  let contribution = "not stated";
  if (own.test(proj + " " + tech)) contribution = "describes own hands-on work";
  else if (teamOnly.test(proj + " " + tech)) contribution = "describes team work, own part unclear";
  const nums = /\d+\s*(%|percent|k\b|lakh|million|users|records|hours|days)/i;
  const skills = skillsInText(all);
  const notice = avail.match(/(\d+)\s*(day|week|month)/i);
  return {
    totalYearsMentioned: yrs.length ? yrs : [],
    technicalSkills: skills,
    projectNote: clean(proj, 300),
    individualContribution: contribution,
    technicalDetail: { namedSkills: skills.length, usedNumbers: nums.test(all), words: (all.match(/\S+/g) || []).length },
    problemSolving: pick(all, /\b(issue|problem|bug|fail|error|fixed|resolved|debug|optimi[sz]ed|slow)\b/i),
    ownership: pick(all, /\b(led|lead|managed|owned|mentored|guided|reviewed)\b/i),
    businessImpact: pick(all, /\b(reduced|increased|saved|improved|grew|cut|boosted)\b/i),
    availability: { text: clean(avail, 200), noticeMentioned: notice ? notice[0] : "", immediate: /\bimmediate(ly)?\b/i.test(avail), mode: ["onsite", "hybrid", "remote"].filter((m) => new RegExp("\\b" + m, "i").test(avail)) },
    notWorkedWith: notWorked,
    communication: "not rated",
    note: "Built from the candidate's own words. Not a score. A recruiter makes the decision.",
  };
}

module.exports = { cleanInterview, buildProfile };
