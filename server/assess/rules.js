// Business rules for assessments, as plain functions over plain objects. No I/O.
const { CONSENT_KINDS } = require("./validate");

// Which consent kinds are currently active (granted and not withdrawn).
function consentStatus(consents) {
  const status = Object.fromEntries(CONSENT_KINDS.map((k) => [k, false]));
  for (const c of consents) if (!c.withdrawnAt && c.kind in status) status[c.kind] = true;
  return status;
}

// Kinds still needed before a session may start. Empty list = good to go.
function missingConsents(consents) {
  const s = consentStatus(consents);
  return CONSENT_KINDS.filter((k) => !s[k]);
}

const norm = (s) => String(s).toLowerCase().replace(/\s+/g, " ").trim();

// Checks an AI evaluation against the answer and rubric it is meant to be based on.
// Returns { status, problems }. Rubric points that are not in the rubric are refused outright
// (that is a caller bug). Evidence quotes that do not appear in the answer usually mean the model
// paraphrased or made something up, so the evaluation is kept but flagged needs_review.
function checkEvaluation(evaluation, answerText) {
  const problems = [];
  const allowed = new Set(evaluation.rubric.points);
  const unknown = evaluation.rubricPointsMet.filter((p) => !allowed.has(p));
  if (unknown.length) return { error: `rubricPointsMet has points that are not in the rubric: ${unknown.join("; ")}` };

  const answer = norm(answerText);
  const missing = evaluation.evidenceQuotes.filter((q) => !answer.includes(norm(q)));
  if (missing.length) problems.push(`evidence not found in the answer: ${missing.join(" | ")}`);

  let status = evaluation.status;
  if (problems.length && status === "done") status = "needs_review";
  return { status, problems };
}

// Final points per evaluation: the AI's points, overridden by any review (the latest review wins).
function effectiveScores(evaluations, reviews) {
  const override = new Map();
  const ordered = [...reviews].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)) || a.id - b.id);
  for (const r of ordered) for (const c of r.changedScores) override.set(c.evaluationId, c.points);
  const scores = evaluations.map((e) => {
    const reviewed = override.has(e.id);
    return { evaluationId: e.id, turnId: e.turnId, points: reviewed ? override.get(e.id) : e.points, source: reviewed ? "review" : "ai" };
  });
  const scored = scores.filter((s) => s.points !== null);
  return {
    scores,
    total: scored.reduce((t, s) => t + s.points, 0),
    max: scores.length * 5,
    unscored: scores.length - scored.length,
  };
}

// When the results were released to the candidate (earliest release), or null.
function releasedAt(reviews) {
  const dates = reviews.map((r) => r.releasedAt).filter(Boolean).sort();
  return dates[0] || null;
}

module.exports = { consentStatus, missingConsents, checkEvaluation, effectiveScores, releasedAt };
