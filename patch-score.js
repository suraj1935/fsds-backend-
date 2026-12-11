const fs = require("fs");
const F = "server/scoring/applicantScore.js";
let a = fs.readFileSync(F, "utf8");

const oldMax = "const MAX_SCORE = 93; // a resume alone cannot prove a perfect fit, so no application scores above this";
const newMax = "const MAX_SCORE = 92; // a resume alone cannot prove a perfect fit, so no application scores above this";

const oldCalc = [
  "  let got = 0, max = 0;",
  "  for (const k of Object.keys(parts)) { got += parts[k] * WEIGHTS[k]; max += WEIGHTS[k]; }",
  "  const rawScore = max ? Math.round((got / max) * 100) : null;",
  "  const score = rawScore == null ? null : Math.min(MAX_SCORE, rawScore);",
].join("\n");

const newCalc = [
  "  // Experience counts fully only when it is experience in work related to the role, shown by skill overlap.",
  "  if (parts.skills !== undefined && parts.experience !== undefined) {",
  "    parts.experience = parts.experience * (0.3 + 0.7 * parts.skills);",
  "  }",
  "  let got = 0, max = 0;",
  "  for (const k of Object.keys(parts)) { got += parts[k] * WEIGHTS[k]; max += WEIGHTS[k]; }",
  "  let rawScore = max ? Math.round((got / max) * 100) : null;",
  "  // A near-total skills mismatch never crosses the threshold the candidate is shown, whatever else looks good.",
  "  if (rawScore != null && parts.skills !== undefined && parts.skills < 0.3) rawScore = Math.min(rawScore, 44);",
  "  const score = rawScore == null ? null : Math.min(MAX_SCORE, rawScore);",
].join("\n");

function fail(m) { console.error("STOPPED, nothing written: " + m); process.exit(1); }
if (a.indexOf(oldMax) < 0) fail("MAX_SCORE line not found");
if (a.indexOf(oldCalc) < 0) fail("scoring calculation block not found");

if (!fs.existsSync(F + ".bak7dec2")) fs.copyFileSync(F, F + ".bak7dec2");
a = a.replace(oldMax, newMax).replace(oldCalc, newCalc);
fs.writeFileSync(F, a);
console.log("Done. Max score is now 92. Experience is scaled by skill relevance, plus a hard floor under 30% skills. Backup: " + F + ".bak7dec2");
