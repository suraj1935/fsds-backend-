// The assess store: reads and writes candidates, consents, questions, sessions, turns,
// evaluations and reviews. It works the same over either repo (memory or Supabase) and holds
// the rules that need data (consent before a session, evaluations only on candidate answers...).
// Pure rules live in rules.js, input checks in validate.js. No Express here.
//
// Every method returns plain camelCase objects and throws AssessError on failure.
const v = require("./validate");
const rules = require("./rules");

const { AssessError } = v;
const notFound = (what) => { throw new AssessError("not_found", `${what} not found.`); };

// ---------------------------------------------------------------- row <-> object
const toCandidate = (r) => ({
  id: r.id, name: r.name, email: r.email, domain: r.domain,
  hasInviteCode: Boolean(r.invite_code_hash), // the hash itself never leaves the store
  createdAt: r.created_at, updatedAt: r.updated_at,
});
const toConsent = (r) => ({
  id: r.id, candidateId: r.candidate_id, kind: r.kind, policyVersion: r.policy_version,
  grantedAt: r.granted_at, withdrawnAt: r.withdrawn_at ?? null,
});
const toQuestion = (r) => ({
  id: r.id, domain: r.domain, type: r.type, level: r.level, text: r.text, rubric: r.rubric,
  active: r.active, createdAt: r.created_at, updatedAt: r.updated_at,
});
const toSession = (r) => ({
  id: r.id, candidateId: r.candidate_id, domain: r.domain, stage: r.stage, status: r.status,
  startedAt: r.started_at, endedAt: r.ended_at ?? null,
});
const toTurn = (r) => ({
  id: r.id, sessionId: r.session_id, seq: r.seq, speaker: r.speaker, questionId: r.question_id ?? null,
  isFollowup: r.is_followup, text: r.text, createdAt: r.created_at,
});
const toEvaluation = (r) => ({
  id: r.id, turnId: r.turn_id, sessionId: r.session_id, questionId: r.question_id ?? null,
  points: r.points ?? null, rubricPointsMet: r.rubric_points_met || [], evidenceQuotes: r.evidence_quotes || [],
  gaps: r.gaps || [], confidence: r.confidence == null ? null : Number(r.confidence), status: r.status,
  model: r.model, rubric: r.rubric, createdAt: r.created_at, updatedAt: r.updated_at,
});
const toReview = (r) => ({
  id: r.id, sessionId: r.session_id, reviewer: r.reviewer, changedScores: r.changed_scores || [],
  note: r.note, releasedAt: r.released_at ?? null, createdAt: r.created_at,
});

function createStore(repo, { now = () => new Date().toISOString() } = {}) {
  const one = async (table, match) => (await repo.select(table, match))[0] || null;

  // ---------------------------------------------------------------- candidates
  async function upsertCandidate(input) {
    const c = v.candidateInput(input);
    const row = { email: c.email, name: c.name, domain: c.domain, updated_at: now() };
    if (c.inviteCodeHash) row.invite_code_hash = c.inviteCodeHash;
    return toCandidate(await repo.upsert("candidates", row, ["email"]));
  }

  async function getCandidate(id) {
    const r = await one("candidates", { id: v.uuid(id, "candidateId") });
    return r ? toCandidate(r) : null;
  }

  async function findCandidateByInviteHash(hash) {
    if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)) return null;
    const r = await one("candidates", { invite_code_hash: hash });
    return r ? toCandidate(r) : null;
  }

  // Removes the candidate and, through the foreign keys, everything about them.
  async function deleteCandidate(id) {
    return (await repo.remove("candidates", { id: v.uuid(id, "candidateId") })) > 0;
  }

  // ---------------------------------------------------------------- consents
  async function grantConsent(input) {
    const c = v.consentInput(input);
    if (!(await one("candidates", { id: c.candidateId }))) notFound("Candidate");
    const active = await one("consents", { candidate_id: c.candidateId, kind: c.kind, withdrawn_at: null });
    if (active) return toConsent(active); // already given; granting again changes nothing
    return toConsent(await repo.insert("consents", {
      candidate_id: c.candidateId, kind: c.kind, policy_version: c.policyVersion, granted_at: now(),
    }));
  }

  // Returns true if an active consent was withdrawn.
  async function withdrawConsent({ candidateId, kind } = {}) {
    const id = v.uuid(candidateId, "candidateId");
    if (!v.CONSENT_KINDS.includes(kind)) throw new AssessError("invalid", `kind must be one of: ${v.CONSENT_KINDS.join(", ")}.`);
    const rows = await repo.update("consents", { candidate_id: id, kind, withdrawn_at: null }, { withdrawn_at: now() });
    return rows.length > 0;
  }

  async function listConsents(candidateId) {
    const rows = await repo.select("consents", { candidate_id: v.uuid(candidateId, "candidateId") }, { orderBy: "granted_at" });
    return rows.map(toConsent);
  }

  async function consentStatus(candidateId) {
    return rules.consentStatus(await listConsents(candidateId));
  }

  // ---------------------------------------------------------------- questions
  // Adds new questions and updates existing ones (same domain and text). Validates all first:
  // if any is bad, nothing is written.
  async function upsertQuestions(list) {
    if (!Array.isArray(list)) throw new AssessError("invalid", "questions must be a list.");
    const clean = list.map((q, i) => {
      try { return v.questionInput(q); } catch (e) { e.message = `question ${i + 1}: ${e.message}`; throw e; }
    });
    const out = [];
    for (const q of clean) {
      out.push(toQuestion(await repo.upsert("questions", { ...q, updated_at: now() }, ["domain", "text"])));
    }
    return out;
  }

  async function listQuestions(filter = {}) {
    const f = v.questionFilter(filter);
    const match = {};
    for (const k of ["domain", "type", "level"]) if (f[k]) match[k] = f[k];
    if (f.activeOnly) match.active = true;
    return (await repo.select("questions", match, { orderBy: "id" })).map(toQuestion);
  }

  async function getQuestion(id) {
    const r = await one("questions", { id: v.intId(id, "questionId") });
    return r ? toQuestion(r) : null;
  }

  // ---------------------------------------------------------------- sessions
  // Needs both consents (data processing and AI evaluation). The domain is the candidate's.
  async function startSession(input) {
    const s = v.sessionInput(input);
    const cand = await one("candidates", { id: s.candidateId });
    if (!cand) notFound("Candidate");
    const missing = rules.missingConsents(await listConsents(s.candidateId));
    if (missing.length) throw new AssessError("consent_required", `Consent needed first: ${missing.join(", ")}.`);
    return toSession(await repo.insert("sessions", {
      candidate_id: s.candidateId, domain: cand.domain, stage: s.stage, status: "started", started_at: now(),
    }));
  }

  async function getSession(id) {
    const r = await one("sessions", { id: v.uuid(id, "sessionId") });
    return r ? toSession(r) : null;
  }

  async function listSessions(candidateId) {
    const rows = await repo.select("sessions", { candidate_id: v.uuid(candidateId, "candidateId") }, { orderBy: "started_at" });
    return rows.map(toSession);
  }

  async function endSession(id, status = "completed") {
    const sid = v.uuid(id, "sessionId");
    if (!v.SESSION_END_STATUSES.includes(status)) throw new AssessError("invalid", `status must be one of: ${v.SESSION_END_STATUSES.join(", ")}.`);
    const [r] = await repo.update("sessions", { id: sid, status: "started" }, { status, ended_at: now() });
    if (r) return toSession(r);
    if (!(await one("sessions", { id: sid }))) notFound("Session");
    throw new AssessError("conflict", "Session has already ended.");
  }

  // ---------------------------------------------------------------- turns
  async function addTurn(input) {
    const t = v.turnInput(input);
    const session = await one("sessions", { id: t.sessionId });
    if (!session) notFound("Session");
    if (session.status !== "started") throw new AssessError("conflict", "Session has ended; no more turns can be added.");
    if (t.questionId !== null && !(await one("questions", { id: t.questionId }))) notFound("Question");
    const existing = await repo.select("turns", { session_id: t.sessionId });
    const seq = existing.reduce((m, r) => Math.max(m, r.seq), 0) + 1;
    // Two turns racing for the same seq: the unique (session_id, seq) key rejects one with "conflict".
    return toTurn(await repo.insert("turns", {
      session_id: t.sessionId, seq, speaker: t.speaker, question_id: t.questionId, is_followup: t.isFollowup, text: t.text,
    }));
  }

  async function listTurns(sessionId) {
    const rows = await repo.select("turns", { session_id: v.uuid(sessionId, "sessionId") }, { orderBy: "seq" });
    return rows.map(toTurn);
  }

  // ---------------------------------------------------------------- evaluations
  // One per candidate answer: saving again for the same turn replaces it.
  // The rubric is copied from the question unless one is passed in.
  // Returns the evaluation plus `problems` (why it was flagged needs_review, if it was).
  async function saveEvaluation(input) {
    const e = v.evaluationInput(input);
    const turn = await one("turns", { id: e.turnId });
    if (!turn) notFound("Turn");
    if (turn.speaker !== "candidate") throw new AssessError("invalid", "Only candidate answers can be evaluated.");

    let rubric = e.rubric;
    if (!rubric && turn.question_id != null) {
      const q = await one("questions", { id: turn.question_id });
      if (q) rubric = q.rubric;
    }
    if (!rubric) throw new AssessError("invalid", "No rubric: link the turn to a question or pass a rubric.");

    const check = rules.checkEvaluation({ ...e, rubric }, turn.text);
    if (check.error) throw new AssessError("invalid", check.error);

    const row = await repo.upsert("evaluations", {
      turn_id: turn.id, session_id: turn.session_id, question_id: turn.question_id ?? null,
      points: e.points, rubric_points_met: e.rubricPointsMet, evidence_quotes: e.evidenceQuotes, gaps: e.gaps,
      confidence: e.confidence, status: check.status, model: e.model, rubric, updated_at: now(),
    }, ["turn_id"]);
    return { ...toEvaluation(row), problems: check.problems };
  }

  async function listEvaluations(sessionId) {
    const rows = await repo.select("evaluations", { session_id: v.uuid(sessionId, "sessionId") }, { orderBy: "id" });
    return rows.map(toEvaluation);
  }

  // ---------------------------------------------------------------- reviews
  async function addReview(input) {
    const r = v.reviewInput(input);
    if (!(await one("sessions", { id: r.sessionId }))) notFound("Session");
    if (r.changedScores.length) {
      const ids = new Set((await repo.select("evaluations", { session_id: r.sessionId })).map((x) => x.id));
      const strangers = r.changedScores.filter((c) => !ids.has(c.evaluationId)).map((c) => c.evaluationId);
      if (strangers.length) throw new AssessError("invalid", `Evaluations not in this session: ${strangers.join(", ")}.`);
    }
    return toReview(await repo.insert("reviews", {
      session_id: r.sessionId, reviewer: r.reviewer, changed_scores: r.changedScores, note: r.note, released_at: r.releasedAt,
    }));
  }

  async function listReviews(sessionId) {
    const rows = await repo.select("reviews", { session_id: v.uuid(sessionId, "sessionId") }, { orderBy: "created_at" });
    return rows.map(toReview);
  }

  // ---------------------------------------------------------------- everything about one session
  async function getSessionDetail(id) {
    const session = await getSession(id);
    if (!session) return null;
    const [candidate, turns, evaluations, reviews] = await Promise.all([
      getCandidate(session.candidateId), listTurns(session.id), listEvaluations(session.id), listReviews(session.id),
    ]);
    return {
      session, candidate, turns, evaluations, reviews,
      result: rules.effectiveScores(evaluations, reviews),
      releasedAt: rules.releasedAt(reviews),
    };
  }

  return {
    kind: repo.kind,
    upsertCandidate, getCandidate, findCandidateByInviteHash, deleteCandidate,
    grantConsent, withdrawConsent, listConsents, consentStatus,
    upsertQuestions, listQuestions, getQuestion,
    startSession, getSession, listSessions, endSession,
    addTurn, listTurns,
    saveEvaluation, listEvaluations,
    addReview, listReviews,
    getSessionDetail,
  };
}

module.exports = { createStore };
