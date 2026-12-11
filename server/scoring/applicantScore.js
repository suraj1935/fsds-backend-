// A plain, local match score for one application. Rules only, nothing leaves this server.
// It reads the resume text, the years the applicant typed, and their interview answers, and compares them with the
// opening the applicant chose. Name, gender, age, photo, college and location are never used.
// The score is a hint for the recruiter. It never rejects anyone.
const { skillsInText, parseMinYears } = require("../talent/jobs/careersJobs");

const SHOW_AT = 50; // the applicant sees the score from this value up
const WEIGHTS = { skills: 50, experience: 25, resume: 15, interview: 10 };
const MAX_SCORE = 92; // a resume alone cannot prove a perfect fit, so no application scores above this

// Years of work measured from the dated roles in the resume (for example "June 2023 to Present"), overlaps counted once.
// Lines about study are skipped. Returns null when the resume has no usable dates.
const MON = "jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec";
const RANGE = new RegExp("(?:(" + MON + ")[a-z]*\\.?,?\\s+)?((?:19|20)\\d{2})\\s*(?:-|\u2013|\u2014|to|until|till)\\s*(?:(?:(" + MON + ")[a-z]*\\.?,?\\s+)?((?:19|20)\\d{2})|(present|current|now|till date|date|ongoing))", "gi");
const STUDY = /\b(b\.?\s?tech|m\.?\s?tech|b\.?\s?e\b|b\.?\s?sc|m\.?\s?sc|bca|mca|mba|bachelor|master|degree|diploma|university|college|school|class\s?(x|xii|10|12)|hsc|ssc|cgpa|gpa|percentage)\b/i;
function datedYears(text, now = new Date()) {
  const monthIndex = (m) => (m ? MON.split("|").indexOf(m.slice(0, 3).toLowerCase()) : 6);
  const nowIdx = now.getFullYear() * 12 + now.getMonth();
  const spans = [];
  for (const line of String(text).split(/[\n\r]+/)) {
    if (STUDY.test(line)) continue;
    for (const m of line.matchAll(RANGE)) {
      const a = Number(m[2]) * 12 + monthIndex(m[1]);
      const b = m[5] ? nowIdx : Number(m[4]) * 12 + monthIndex(m[3]);
      if (b > a && b - a <= 12 * 45 && a <= nowIdx) spans.push([a, Math.min(b, nowIdx)]);
    }
  }
  if (!spans.length) return null;
  spans.sort((x, y) => x[0] - y[0]);
  let months = 0, [s, e] = spans[0];
  for (const [a, b] of spans.slice(1)) { if (a <= e) e = Math.max(e, b); else { months += e - s; s = a; e = b; } }
  months += e - s;
  return Math.round((months / 12) * 10) / 10;
}

const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const hasTerm = (text, term) => new RegExp("(?<![a-zA-Z0-9_#+])" + esc(term.trim()) + "(?:s|es)?(?![a-zA-Z0-9_#+])", "i").test(text);

async function readText(file) {
  if (!file || !file.buffer || !file.buffer.length) return "";
  const name = String(file.originalname || file.name || "").toLowerCase();
  const run = async () => {
    if (name.endsWith(".pdf")) {
      const { getDocumentProxy, extractText } = require("unpdf");
      const pdf = await getDocumentProxy(new Uint8Array(file.buffer), { isEvalSupported: false, useSystemFonts: true, verbosity: 0 });
      if ((pdf.numPages || 0) > 30) return "";
      const r = await extractText(pdf, { mergePages: true });
      return r.text || "";
    }
    if (name.endsWith(".docx")) {
      const mammoth = require("mammoth");
      return (await mammoth.extractRawText({ buffer: file.buffer })).value || "";
    }
    if (name.endsWith(".doc")) {
      const WordExtractor = require("word-extractor");
      return (await new WordExtractor().extract(file.buffer)).getBody() || "";
    }
    return "";
  };
  try {
    return String(await Promise.race([run(), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 8000))])).slice(0, 60000);
  } catch { return ""; }
}


// The opening's experience line can name a domain: "5+ years Salesforce MCN" asks for 5 years in Salesforce MCN only.
// Total career years then do not count. "5+ years" alone keeps the old total-years check.
function experienceDomains(text) {
  const rest = String(text || "").replace(/\d+(?:\.\d+)?\s*\+?/g, " ").replace(/\b(?:years?|yrs?|of|in|on|with|experience|relevant|minimum|min|atleast|at least|plus|to)\b/gi, " ").replace(/[()\-:]/g, " ");
  return rest.split(/,|\/|\bor\b|\band\b|&/i).map((x) => x.replace(/\s+/g, " ").trim()).filter((x) => x.length >= 2).slice(0, 4);
}
// Years the resume ties to the domain: a number of years written close to the domain name, in the same line or sentence.
function domainYears(text, domains) {
  let best = null, present = false;
  for (const chunk of String(text).split(/[\n\r;|]+|(?<!\d)\.(?!\d)/)) {
    const hit = domains.some((d) => hasTerm(chunk, d));
    if (!hit) continue;
    present = true;
    for (const m of chunk.matchAll(/(\d{1,2}(?:\.\d)?)\s*\+?\s*(?:years?|yrs?)/gi)) { const n = Number(m[1]); if (n <= 40 && (best == null || n > best)) best = n; }
  }
  if (!present) present = domains.some((d) => hasTerm(text, d));
  return { years: best, present };
}

function scoreApplication({ resumeText = "", opening = null, roleTitle = "", experience = "", interview = null }) {
  const text = String(resumeText || "");
  const words = (text.match(/\S+/g) || []).length;
  if (words < 40) return { score: null, reason: "resume could not be read", parts: {}, matched: [], missing: [] };

  // Skills the opening asks for (listed skills and the title), compared with what the resume names.
  const asked = [...((opening && opening.skills) || []), (opening && opening.title) || roleTitle || ""].join(", ");
  const canon = skillsInText(asked);
  const raw = ((opening && opening.skills) || []).map((s) => String(s).trim()).filter(Boolean);
  const inResume = new Set(skillsInText(text));
  const required = [...new Set([...canon, ...raw.filter((r) => !skillsInText(r).length)])].slice(0, 20);
  const matched = required.filter((r) => inResume.has(r) || hasTerm(text, r));
  const missing = required.filter((r) => !matched.includes(r));

  const parts = {};
  if (required.length) parts.skills = matched.length / required.length;

  const need = parseMinYears(opening && opening.experience);
  const domains = experienceDomains(opening && opening.experience);
  let stated = NaN, domainNote = "";
  if (domains.length) {
    // Experience in the named domain only. The total years the applicant typed are not used here.
    const d = domainYears(text, domains);
    stated = d.years == null ? NaN : d.years;
    if (need && need > 0) {
      if (!d.present) { parts.experience = 0; domainNote = "No mention of " + domains.join(" / ") + " in the resume."; }
      else if (d.years == null) { parts.experience = 0.4; domainNote = "Resume names " + domains.join(" / ") + " but not how many years. Please check."; }
      else parts.experience = Math.min(1, d.years / need);
    }
  } else {
    // Measured from the dated roles in the resume. What the applicant typed is used only when the resume has no dates.
    const dated = datedYears(text);
    stated = dated != null ? dated : parseFloat(String(experience).replace(/[^\d.]/g, ""));
    if (!Number.isFinite(stated)) {
      const found = [...text.matchAll(/(\d{1,2}(?:\.\d)?)\s*\+?\s*(?:years?|yrs?)/gi)].map((m) => Number(m[1])).filter((n) => n <= 40);
      stated = found.length ? Math.max(...found) : NaN;
    }
    if (need && need > 0 && Number.isFinite(stated)) parts.experience = Math.min(1, stated / need);
  }

  const sections = ["experience", "education", "skills", "projects"].filter((s) => new RegExp("\\b" + s + "\\b", "i").test(text)).length;
  const contact = /[\w.+-]+@[\w-]+\.[\w.]+/.test(text) || /\d{10}/.test(text.replace(/[\s\-()+]/g, "")) ? 1 : 0;
  parts.resume = Math.min(1, words / 250) * 0.4 + (sections / 4) * 0.4 + contact * 0.2;

  const ans = ((interview && interview.transcript) || []).filter((x) => x.a);
  if (ans.length) {
    const long = ans.filter((x) => (x.a.match(/\S+/g) || []).length >= 15).length;
    parts.interview = Math.min(1, ans.length / 4) * 0.5 + (long / ans.length) * 0.5;
  }

  // Parts that do not apply (no listed skills, no years asked, no chat) are left out and the rest is scaled to 100.
  // Experience counts fully only when it is experience in work related to the role, shown by skill overlap.
  if (parts.skills !== undefined && parts.experience !== undefined) {
    parts.experience = parts.experience * (0.3 + 0.7 * parts.skills);
  }
  let got = 0, max = 0;
  for (const k of Object.keys(parts)) { got += parts[k] * WEIGHTS[k]; max += WEIGHTS[k]; }
  let rawScore = max ? Math.round((got / max) * 100) : null;
  // A near-total skills mismatch never crosses the threshold the candidate is shown, whatever else looks good.
  if (rawScore != null && parts.skills !== undefined && parts.skills < 0.3) rawScore = Math.min(rawScore, 44);
  const score = rawScore == null ? null : Math.min(MAX_SCORE, rawScore);
  const out = {};
  for (const k of Object.keys(parts)) out[k] = Math.round(parts[k] * 100);
  return {
    score, parts: out, matched, missing,
    yearsStated: Number.isFinite(stated) ? stated : null, yearsAsked: need || null, domain: domains.length ? domains.join(" / ") : null, domainNote: domainNote || null,
    resumeWords: words, capped: rawScore != null && rawScore > MAX_SCORE, lowMatch: score != null && score < SHOW_AT,
    note: "Rules based hint from the resume, the years given and the chat. It does not decide anything.",
  };
}

// What the applicant is allowed to see. Nothing at all under the threshold.
function applicantView(r) {
  if (!r || r.score == null || r.score < SHOW_AT) return null;
  return { score: r.score, matched: r.matched.slice(0, 8), missing: r.missing.slice(0, 5), yearsStated: r.yearsStated, yearsAsked: r.yearsAsked, domain: r.domain || null };
}

module.exports = { readText, scoreApplication, applicantView, datedYears, SHOW_AT, MAX_SCORE };
