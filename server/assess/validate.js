// Plain input checks for the assess module. No Express, no database.
// Each function takes untrusted input and returns a clean object, or throws AssessError("invalid").

const DOMAINS = ["data", "ai", "cyber", "salesforce"];
const QUESTION_TYPES = ["concept", "scenario", "problem_solving"];
const LEVELS = ["basic", "intermediate", "advanced"];
const STAGES = ["initial", "final"];
const SESSION_END_STATUSES = ["completed", "abandoned"];
const SPEAKERS = ["interviewer", "candidate"];
const EVAL_STATUSES = ["pending", "done", "needs_review"];
const CONSENT_KINDS = ["data_processing", "ai_evaluation"];

// code: invalid | not_found | conflict | consent_required | config | storage
// Routes can map these to HTTP statuses (400, 404, 409, 403, 500, 502).
class AssessError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "AssessError";
    this.code = code;
  }
}

const fail = (msg) => { throw new AssessError("invalid", msg); };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HASH_RE = /^[0-9a-f]{64}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Removes control characters (keeps tab and newline) and trims.
function cleanText(v, field, { max, min = 0, required = false } = {}) {
  if (v === undefined || v === null) v = "";
  if (typeof v !== "string") fail(`${field} must be text.`);
  const s = v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
  if (required && !s) fail(`${field} is required.`);
  if (s.length < min) fail(`${field} must be at least ${min} characters.`);
  if (max && s.length > max) fail(`${field} must be at most ${max} characters.`);
  return s;
}

function oneOf(v, list, field) {
  if (!list.includes(v)) fail(`${field} must be one of: ${list.join(", ")}.`);
  return v;
}

function uuid(v, field) {
  if (typeof v !== "string" || !UUID_RE.test(v)) fail(`${field} must be a valid id.`);
  return v.toLowerCase();
}

function intId(v, field) {
  const n = typeof v === "string" && /^\d+$/.test(v) ? Number(v) : v;
  if (!Number.isSafeInteger(n) || n <= 0) fail(`${field} must be a positive whole number.`);
  return n;
}

function textList(v, field, { maxItems = 20, maxLen = 500 } = {}) {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) fail(`${field} must be a list.`);
  if (v.length > maxItems) fail(`${field} can have at most ${maxItems} items.`);
  return v.map((x, i) => cleanText(x, `${field}[${i}]`, { max: maxLen })).filter(Boolean);
}

function bool(v, field, dflt) {
  if (v === undefined) return dflt;
  if (typeof v !== "boolean") fail(`${field} must be true or false.`);
  return v;
}

// A rubric is { points: [string, ...] }. A bare list of strings is accepted and wrapped.
function rubric(v, field = "rubric") {
  if (Array.isArray(v)) v = { points: v };
  if (!v || typeof v !== "object") fail(`${field} must be an object with a points list.`);
  const points = textList(v.points, `${field}.points`, { maxItems: 15, maxLen: 300 });
  if (!points.length) fail(`${field}.points needs at least one point.`);
  if (new Set(points).size !== points.length) fail(`${field}.points has duplicates.`);
  return { points };
}

function candidateInput(b = {}) {
  const email = cleanText(b.email, "email", { required: true, max: 254 }).toLowerCase();
  if (!EMAIL_RE.test(email)) fail("email is not a valid address.");
  const out = {
    email,
    name: cleanText(b.name, "name", { max: 120 }),
    domain: oneOf(b.domain, DOMAINS, "domain"),
  };
  if (b.inviteCodeHash !== undefined) {
    if (typeof b.inviteCodeHash !== "string" || !HASH_RE.test(b.inviteCodeHash)) fail("inviteCodeHash must be 64 hex characters.");
    out.inviteCodeHash = b.inviteCodeHash;
  }
  return out;
}

function consentInput(b = {}) {
  return {
    candidateId: uuid(b.candidateId, "candidateId"),
    kind: oneOf(b.kind, CONSENT_KINDS, "kind"),
    policyVersion: cleanText(b.policyVersion, "policyVersion", { required: true, max: 40 }),
  };
}

function questionInput(b = {}) {
  return {
    domain: oneOf(b.domain, DOMAINS, "domain"),
    type: oneOf(b.type, QUESTION_TYPES, "type"),
    level: oneOf(b.level, LEVELS, "level"),
    text: cleanText(b.text, "text", { required: true, min: 10, max: 2000 }),
    rubric: rubric(b.rubric),
    active: bool(b.active, "active", true),
  };
}

function questionFilter(f = {}) {
  const out = {};
  if (f.domain !== undefined) out.domain = oneOf(f.domain, DOMAINS, "domain");
  if (f.type !== undefined) out.type = oneOf(f.type, QUESTION_TYPES, "type");
  if (f.level !== undefined) out.level = oneOf(f.level, LEVELS, "level");
  out.activeOnly = bool(f.activeOnly, "activeOnly", true);
  return out;
}

function sessionInput(b = {}) {
  return {
    candidateId: uuid(b.candidateId, "candidateId"),
    stage: oneOf(b.stage, STAGES, "stage"),
  };
}

function turnInput(b = {}) {
  return {
    sessionId: uuid(b.sessionId, "sessionId"),
    speaker: oneOf(b.speaker, SPEAKERS, "speaker"),
    text: cleanText(b.text, "text", { required: true, max: 10000 }),
    questionId: b.questionId === undefined || b.questionId === null ? null : intId(b.questionId, "questionId"),
    isFollowup: bool(b.isFollowup, "isFollowup", false),
  };
}

function evaluationInput(b = {}) {
  let points = null;
  if (b.points !== undefined && b.points !== null) {
    if (!Number.isInteger(b.points) || b.points < 0 || b.points > 5) fail("points must be a whole number from 0 to 5.");
    points = b.points;
  }
  let confidence = null;
  if (b.confidence !== undefined && b.confidence !== null) {
    if (typeof b.confidence !== "number" || !(b.confidence >= 0 && b.confidence <= 1)) fail("confidence must be a number from 0 to 1.");
    confidence = Math.round(b.confidence * 100) / 100;
  }
  const status = b.status === undefined ? (points === null ? "pending" : "done") : oneOf(b.status, EVAL_STATUSES, "status");
  if (status === "done" && points === null) fail("points are required when status is done.");
  return {
    turnId: intId(b.turnId, "turnId"),
    points,
    rubricPointsMet: textList(b.rubricPointsMet, "rubricPointsMet", { maxItems: 15, maxLen: 300 }),
    evidenceQuotes: textList(b.evidenceQuotes, "evidenceQuotes", { maxItems: 10, maxLen: 1000 }),
    gaps: textList(b.gaps, "gaps", { maxItems: 15, maxLen: 500 }),
    confidence,
    status,
    model: cleanText(b.model, "model", { max: 100 }),
    rubric: b.rubric === undefined || b.rubric === null ? null : rubric(b.rubric),
  };
}

function reviewInput(b = {}) {
  const changed = b.changedScores === undefined ? [] : b.changedScores;
  if (!Array.isArray(changed)) fail("changedScores must be a list.");
  if (changed.length > 200) fail("changedScores has too many items.");
  const seen = new Set();
  const changedScores = changed.map((c, i) => {
    if (!c || typeof c !== "object") fail(`changedScores[${i}] must be an object.`);
    const evaluationId = intId(c.evaluationId, `changedScores[${i}].evaluationId`);
    if (seen.has(evaluationId)) fail(`changedScores lists evaluation ${evaluationId} twice.`);
    seen.add(evaluationId);
    if (!Number.isInteger(c.points) || c.points < 0 || c.points > 5) fail(`changedScores[${i}].points must be a whole number from 0 to 5.`);
    return { evaluationId, points: c.points };
  });
  let releasedAt = null;
  if (b.releasedAt !== undefined && b.releasedAt !== null) {
    const d = new Date(b.releasedAt);
    if (Number.isNaN(d.getTime())) fail("releasedAt must be a date.");
    releasedAt = d.toISOString();
  }
  return {
    sessionId: uuid(b.sessionId, "sessionId"),
    reviewer: cleanText(b.reviewer, "reviewer", { required: true, max: 254 }),
    changedScores,
    note: cleanText(b.note, "note", { max: 5000 }),
    releasedAt,
  };
}

module.exports = {
  AssessError,
  DOMAINS, QUESTION_TYPES, LEVELS, STAGES, SESSION_END_STATUSES, SPEAKERS, EVAL_STATUSES, CONSENT_KINDS,
  cleanText, uuid, intId, rubric,
  candidateInput, consentInput, questionInput, questionFilter, sessionInput, turnInput, evaluationInput, reviewInput,
};
