// Tests for server/assess: input checks, business rules, invite codes, the store (run against
// both the in-memory repo and the Supabase repo over a fake client), and question seeding.
// No network: the real Supabase client is never used (every store is created with an explicit
// `supabase` option, so a SUPABASE_URL in .env cannot leak in).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const { createAssessStore, AssessError, hashInviteCode, newInviteCode, normaliseInviteCode } = require("../../server/assess");
const v = require("../../server/assess/validate");
const rules = require("../../server/assess/rules");
const { parseQuestionFile, seedQuestions } = require("../../server/assess/seed");
const { createSupabaseRepo, toAssessError } = require("../../server/assess/repo/supabaseRepo");
const { createFakeSupabase } = require("./helpers/fakeSupabase");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PEPPER = "test-pepper-not-a-real-secret";

// Asserts that fn rejects with an AssessError of the given code.
async function rejectsWith(fn, code, msg) {
  await assert.rejects(fn, (e) => {
    assert.ok(e instanceof AssessError, `expected AssessError, got ${e && e.name}: ${e && e.message}`);
    assert.equal(e.code, code, `expected code ${code}, got ${e.code}: ${e.message}`);
    if (msg) assert.match(e.message, msg);
    return true;
  });
}
const throwsWith = (fn, code, msg) => rejectsWith(async () => fn(), code, msg);

const Q1 = {
  domain: "data", type: "concept", level: "basic",
  text: "What is the difference between precision and recall?",
  rubric: { points: ["defines precision", "defines recall", "gives a trade-off example"] },
};
const Q2 = {
  domain: "data", type: "scenario", level: "intermediate",
  text: "A forecast is wrong in festival weeks. How would you fix it?",
  rubric: { points: ["checks error by segment", "adds holiday features"] },
};
const ANSWER = "Precision is the share of predicted positives that are right. Recall is the share of real positives we catch.";

// ================================================================= validate.js
test("validate: candidate input is cleaned and checked", async () => {
  const c = v.candidateInput({ email: "  Asha@Example.COM ", name: " Asha\u0007 ", domain: "data" });
  assert.deepEqual(c, { email: "asha@example.com", name: "Asha", domain: "data" });
  await throwsWith(() => v.candidateInput({ email: "asha@example.com", domain: "devops" }), "invalid", /domain/);
  await throwsWith(() => v.candidateInput({ email: "not-an-email", domain: "data" }), "invalid", /email/);
  await throwsWith(() => v.candidateInput({ email: "a@b.co", domain: "data", inviteCodeHash: "abc" }), "invalid", /inviteCodeHash/);
});

test("validate: question type, level and rubric", async () => {
  const q = v.questionInput({ ...Q1, rubric: ["one point", "two points"] });
  assert.deepEqual(q.rubric, { points: ["one point", "two points"] }, "a bare list is wrapped");
  assert.equal(q.active, true);
  for (const type of v.QUESTION_TYPES) assert.equal(v.questionInput({ ...Q1, type }).type, type);
  for (const level of v.LEVELS) assert.equal(v.questionInput({ ...Q1, level }).level, level);
  await throwsWith(() => v.questionInput({ ...Q1, type: "technical" }), "invalid", /type/);
  await throwsWith(() => v.questionInput({ ...Q1, level: "senior" }), "invalid", /level/);
  await throwsWith(() => v.questionInput({ ...Q1, rubric: { points: [] } }), "invalid", /at least one/);
  await throwsWith(() => v.questionInput({ ...Q1, rubric: ["same", "same"] }), "invalid", /duplicates/);
  await throwsWith(() => v.questionInput({ ...Q1, text: "short" }), "invalid", /at least 10/);
});

test("validate: evaluation points, confidence and status", async () => {
  assert.equal(v.evaluationInput({ turnId: 1 }).status, "pending", "no points -> pending");
  assert.equal(v.evaluationInput({ turnId: 1, points: 3 }).status, "done", "points -> done");
  assert.equal(v.evaluationInput({ turnId: "7", points: 0, confidence: 0.876 }).confidence, 0.88);
  await throwsWith(() => v.evaluationInput({ turnId: 1, points: 6 }), "invalid", /0 to 5/);
  await throwsWith(() => v.evaluationInput({ turnId: 1, points: 2.5 }), "invalid", /0 to 5/);
  await throwsWith(() => v.evaluationInput({ turnId: 1, confidence: 1.2 }), "invalid", /confidence/);
  await throwsWith(() => v.evaluationInput({ turnId: 1, status: "done" }), "invalid", /points are required/);
  await throwsWith(() => v.evaluationInput({ turnId: 0 }), "invalid", /turnId/);
});

test("validate: review changed scores", async () => {
  const sessionId = "4b0b7c2e-9d3a-4f7e-8a1b-2c3d4e5f6a7b";
  const r = v.reviewInput({ sessionId, reviewer: "lead@fsds", changedScores: [{ evaluationId: 3, points: 4 }], releasedAt: "2026-12-14T10:00:00Z" });
  assert.deepEqual(r.changedScores, [{ evaluationId: 3, points: 4 }]);
  assert.equal(r.releasedAt, "2026-12-14T10:00:00.000Z");
  assert.equal(r.note, "");
  await throwsWith(() => v.reviewInput({ sessionId, reviewer: "x", changedScores: [{ evaluationId: 3, points: 1 }, { evaluationId: 3, points: 2 }] }), "invalid", /twice/);
  await throwsWith(() => v.reviewInput({ sessionId, reviewer: "" }), "invalid", /reviewer/);
  await throwsWith(() => v.reviewInput({ sessionId: "1", reviewer: "x" }), "invalid", /sessionId/);
  await throwsWith(() => v.reviewInput({ sessionId, reviewer: "x", decision: "advance", releasedAt: "soon" }), "invalid", /releasedAt/);
});

// ================================================================= rules.js
test("rules: both consents are needed and withdrawn ones do not count", () => {
  assert.deepEqual(rules.missingConsents([]), ["data_processing", "ai_evaluation"]);
  assert.deepEqual(rules.missingConsents([{ kind: "data_processing", withdrawnAt: null }]), ["ai_evaluation"]);
  assert.deepEqual(rules.missingConsents([
    { kind: "data_processing", withdrawnAt: null },
    { kind: "ai_evaluation", withdrawnAt: "2026-12-01T00:00:00Z" },
  ]), ["ai_evaluation"]);
  assert.deepEqual(rules.missingConsents([
    { kind: "data_processing", withdrawnAt: null }, { kind: "ai_evaluation", withdrawnAt: null },
  ]), []);
});

test("rules: evaluation is checked against rubric and answer", () => {
  const base = { rubric: Q1.rubric, rubricPointsMet: ["defines precision"], evidenceQuotes: [], status: "done" };
  assert.match(rules.checkEvaluation({ ...base, rubricPointsMet: ["made up point"] }, ANSWER).error, /not in the rubric/);

  const ok = rules.checkEvaluation({ ...base, evidenceQuotes: ["PRECISION is the share  of predicted positives"] }, ANSWER);
  assert.deepEqual(ok, { status: "done", problems: [] }, "quotes match ignoring case and spacing");

  const flagged = rules.checkEvaluation({ ...base, evidenceQuotes: ["I used XGBoost"] }, ANSWER);
  assert.equal(flagged.status, "needs_review");
  assert.match(flagged.problems[0], /XGBoost/);

  const pending = rules.checkEvaluation({ ...base, status: "pending", evidenceQuotes: ["not there"] }, ANSWER);
  assert.equal(pending.status, "pending", "only done is downgraded");
});

test("rules: reviewed scores override AI scores, latest review wins", () => {
  const evals = [{ id: 1, turnId: 10, points: 2 }, { id: 2, turnId: 12, points: 4 }, { id: 3, turnId: 14, points: null }];
  const reviews = [
    { id: 2, createdAt: "2026-12-02", changedScores: [{ evaluationId: 1, points: 5 }], releasedAt: "2026-12-02" },
    { id: 1, createdAt: "2026-12-01", changedScores: [{ evaluationId: 1, points: 3 }], releasedAt: null },
  ];
  const r = rules.effectiveScores(evals, reviews);
  assert.deepEqual(r.scores.map((s) => [s.evaluationId, s.points, s.source]), [[1, 5, "review"], [2, 4, "ai"], [3, null, "ai"]]);
  assert.equal(r.total, 9);
  assert.equal(r.max, 15);
  assert.equal(r.unscored, 1);
  assert.equal(rules.releasedAt(reviews), "2026-12-02");
  assert.equal(rules.releasedAt([]), null);
});

// ================================================================= invite.js
test("invite: codes are hashed with a pepper and normalised", async () => {
  const code = newInviteCode();
  assert.match(code, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  assert.notEqual(newInviteCode(), code);
  const h = hashInviteCode(code, PEPPER);
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.equal(hashInviteCode(code.toLowerCase().replace(/-/g, " "), PEPPER), h, "case and separators don't matter");
  assert.notEqual(hashInviteCode(code, PEPPER + "x"), h, "a different pepper gives a different hash");
  assert.equal(normaliseInviteCode(" ab-cd "), "ABCD");
  await throwsWith(() => hashInviteCode(code, ""), "config", /ASSESS_INVITE_PEPPER/);
  await throwsWith(() => hashInviteCode("ABC", PEPPER), "invalid");
});

// ================================================================= the store, on both repos
const backends = {
  memory: () => ({ store: createAssessStore({ supabase: null }) }),
  "supabase (fake client)": () => {
    const sb = createFakeSupabase();
    return { store: createAssessStore({ supabase: sb }), sb };
  },
};

for (const [name, make] of Object.entries(backends)) {
  test(`store [${name}]`, async (t) => {
    // A candidate with both consents, ready for a session.
    async function ready(store, email = "asha@example.com", domain = "data") {
      const c = await store.upsertCandidate({ email, name: "Asha", domain });
      await store.grantConsent({ candidateId: c.id, kind: "data_processing", policyVersion: "2026-12" });
      await store.grantConsent({ candidateId: c.id, kind: "ai_evaluation", policyVersion: "2026-12" });
      return c;
    }

    await t.test("uses the expected backend", () => {
      const { store } = make();
      assert.equal(store.kind, name.startsWith("memory") ? "memory" : "supabase");
    });

    await t.test("candidates: uuid ids, upsert by email, invite hash kept private", async () => {
      const { store } = make();
      const hash = hashInviteCode("K7PQ-M3XA-9RTW", PEPPER);
      const a = await store.upsertCandidate({ email: "Asha@Example.com", name: "Asha", domain: "data", inviteCodeHash: hash });
      assert.match(a.id, UUID_RE);
      assert.equal(a.email, "asha@example.com");
      assert.equal(a.hasInviteCode, true);
      assert.equal("inviteCodeHash" in a, false);
      assert.equal("invite_code_hash" in a, false);

      const again = await store.upsertCandidate({ email: "asha@example.com", name: "Asha R", domain: "ai" });
      assert.equal(again.id, a.id, "same email -> same candidate");
      assert.equal(again.name, "Asha R");
      assert.equal(again.domain, "ai");
      assert.equal(again.hasInviteCode, true, "leaving the hash out keeps the old one");

      assert.equal((await store.findCandidateByInviteHash(hash)).id, a.id);
      assert.equal(await store.findCandidateByInviteHash(hashInviteCode("ZZZZ-ZZZZ-ZZZZ", PEPPER)), null);
      assert.equal(await store.findCandidateByInviteHash("not a hash"), null);
      assert.equal(await store.getCandidate("00000000-0000-4000-8000-000000000000"), null);
      await rejectsWith(() => store.getCandidate("123"), "invalid");

      const b = await store.upsertCandidate({ email: "ben@example.com", domain: "cyber" });
      await rejectsWith(() => store.upsertCandidate({ email: "ben@example.com", domain: "cyber", inviteCodeHash: hash }), "conflict");
      assert.notEqual(b.id, a.id);
    });

    await t.test("consents: required before a session; grant is idempotent; withdraw blocks", async () => {
      const { store } = make();
      const c = await store.upsertCandidate({ email: "c@example.com", domain: "data" });
      await rejectsWith(() => store.startSession({ candidateId: c.id, stage: "initial" }), "consent_required", /data_processing, ai_evaluation/);

      const first = await store.grantConsent({ candidateId: c.id, kind: "data_processing", policyVersion: "v1" });
      const again = await store.grantConsent({ candidateId: c.id, kind: "data_processing", policyVersion: "v1" });
      assert.equal(again.id, first.id);
      await rejectsWith(() => store.startSession({ candidateId: c.id, stage: "initial" }), "consent_required", /ai_evaluation/);
      await rejectsWith(() => store.grantConsent({ candidateId: c.id, kind: "audio_recording", policyVersion: "v1" }), "invalid", /kind/);
      await rejectsWith(() => store.grantConsent({ candidateId: "00000000-0000-4000-8000-000000000000", kind: "ai_evaluation", policyVersion: "v1" }), "not_found");

      await store.grantConsent({ candidateId: c.id, kind: "ai_evaluation", policyVersion: "v1" });
      assert.deepEqual(await store.consentStatus(c.id), { data_processing: true, ai_evaluation: true });
      const s = await store.startSession({ candidateId: c.id, stage: "initial" });
      assert.match(s.id, UUID_RE);

      assert.equal(await store.withdrawConsent({ candidateId: c.id, kind: "ai_evaluation" }), true);
      assert.equal(await store.withdrawConsent({ candidateId: c.id, kind: "ai_evaluation" }), false, "nothing left to withdraw");
      assert.deepEqual(await store.consentStatus(c.id), { data_processing: true, ai_evaluation: false });
      await rejectsWith(() => store.startSession({ candidateId: c.id, stage: "final" }), "consent_required");

      // Granting again after a withdrawal adds a new record; the old one is kept.
      await store.grantConsent({ candidateId: c.id, kind: "ai_evaluation", policyVersion: "v2" });
      const history = await store.listConsents(c.id);
      assert.equal(history.length, 3);
      assert.equal(history.filter((x) => x.kind === "ai_evaluation" && x.withdrawnAt).length, 1);
    });

    await t.test("sessions: domain comes from the candidate, stage is checked, ending works once", async () => {
      const { store } = make();
      const c = await ready(store, "s@example.com", "ai");
      const s = await store.startSession({ candidateId: c.id, stage: "final", domain: "data" });
      assert.equal(s.domain, "ai", "a domain in the input is ignored");
      assert.equal(s.stage, "final");
      assert.equal(s.status, "started");
      assert.equal(s.endedAt, null);
      await rejectsWith(() => store.startSession({ candidateId: c.id, stage: "middle" }), "invalid", /stage/);

      const done = await store.endSession(s.id);
      assert.equal(done.status, "completed");
      assert.ok(done.endedAt);
      await rejectsWith(() => store.endSession(s.id, "abandoned"), "conflict");
      await rejectsWith(() => store.endSession("00000000-0000-4000-8000-000000000000"), "not_found");
      await rejectsWith(() => store.endSession(s.id, "started"), "invalid");
      assert.equal((await store.listSessions(c.id)).length, 1);
    });

    await t.test("questions: upsert by domain+text, filters, all-or-nothing", async () => {
      const { store } = make();
      const saved = await store.upsertQuestions([Q1, Q2]);
      assert.equal(saved.length, 2);
      const again = await store.upsertQuestions([{ ...Q1, level: "advanced" }]);
      assert.equal(again[0].id, saved[0].id, "same text -> same question");
      assert.equal((await store.listQuestions({ domain: "data" })).length, 2);
      assert.deepEqual((await store.listQuestions({ level: "advanced" })).map((q) => q.id), [saved[0].id]);
      assert.deepEqual((await store.listQuestions({ type: "scenario" })).map((q) => q.text), [Q2.text]);

      await store.upsertQuestions([{ ...Q2, active: false }]);
      assert.equal((await store.listQuestions()).length, 1, "inactive questions are hidden by default");
      assert.equal((await store.listQuestions({ activeOnly: false })).length, 2);

      await rejectsWith(() => store.upsertQuestions([{ ...Q1, text: "A brand new valid question text?" }, { ...Q1, type: "bogus" }]), "invalid", /question 2/);
      assert.equal((await store.listQuestions({ activeOnly: false })).length, 2, "the good one was not written either");
      await rejectsWith(() => store.listQuestions({ domain: "devops" }), "invalid");
    });

    await t.test("turns: numbered in order, follow-up flag, closed sessions refuse turns", async () => {
      const { store } = make();
      const c = await ready(store);
      const [q] = await store.upsertQuestions([Q1]);
      const s = await store.startSession({ candidateId: c.id, stage: "initial" });

      const t1 = await store.addTurn({ sessionId: s.id, speaker: "interviewer", questionId: q.id, text: Q1.text });
      const t2 = await store.addTurn({ sessionId: s.id, speaker: "candidate", questionId: q.id, text: ANSWER });
      const t3 = await store.addTurn({ sessionId: s.id, speaker: "interviewer", questionId: q.id, isFollowup: true, text: "Can you give an example?" });
      assert.deepEqual([t1.seq, t2.seq, t3.seq], [1, 2, 3]);
      assert.equal(t1.isFollowup, false);
      assert.equal(t3.isFollowup, true);
      assert.deepEqual((await store.listTurns(s.id)).map((x) => x.id), [t1.id, t2.id, t3.id]);

      await rejectsWith(() => store.addTurn({ sessionId: s.id, speaker: "candidate", questionId: 9999, text: "x" }), "not_found", /Question/);
      await rejectsWith(() => store.addTurn({ sessionId: s.id, speaker: "bot", text: "x" }), "invalid", /speaker/);
      await rejectsWith(() => store.addTurn({ sessionId: s.id, speaker: "candidate", text: "   " }), "invalid", /required/);
      await store.endSession(s.id);
      await rejectsWith(() => store.addTurn({ sessionId: s.id, speaker: "candidate", text: "late" }), "conflict");
    });

    await t.test("evaluations: one per candidate answer, rubric copied, evidence checked", async () => {
      const { store } = make();
      const c = await ready(store);
      const [q] = await store.upsertQuestions([Q1]);
      const s = await store.startSession({ candidateId: c.id, stage: "initial" });
      const ask = await store.addTurn({ sessionId: s.id, speaker: "interviewer", questionId: q.id, text: Q1.text });
      const ans = await store.addTurn({ sessionId: s.id, speaker: "candidate", questionId: q.id, text: ANSWER });

      await rejectsWith(() => store.saveEvaluation({ turnId: ask.id, points: 3 }), "invalid", /candidate answers/);
      await rejectsWith(() => store.saveEvaluation({ turnId: 99999, points: 3 }), "not_found");

      const pending = await store.saveEvaluation({ turnId: ans.id, model: "claude-sonnet-5-5" });
      assert.equal(pending.status, "pending");
      assert.equal(pending.points, null);
      assert.deepEqual(pending.rubric, Q1.rubric, "rubric copied from the question");
      assert.equal(pending.sessionId, s.id);
      assert.equal(pending.questionId, q.id);

      const done = await store.saveEvaluation({
        turnId: ans.id, points: 4, confidence: 0.8, model: "claude-sonnet-5-5",
        rubricPointsMet: ["defines precision", "defines recall"],
        evidenceQuotes: ["share of real positives we catch"],
        gaps: ["no trade-off example"],
      });
      assert.equal(done.id, pending.id, "saving again for the same turn replaces the evaluation");
      assert.equal(done.status, "done");
      assert.equal(done.points, 4);
      assert.equal(done.confidence, 0.8);
      assert.deepEqual(done.gaps, ["no trade-off example"]);
      assert.deepEqual(done.problems, []);
      assert.equal((await store.listEvaluations(s.id)).length, 1);

      const flagged = await store.saveEvaluation({ turnId: ans.id, points: 5, evidenceQuotes: ["I tuned XGBoost"] });
      assert.equal(flagged.status, "needs_review", "a quote that isn't in the answer is flagged");
      assert.equal(flagged.problems.length, 1);

      await rejectsWith(() => store.saveEvaluation({ turnId: ans.id, points: 3, rubricPointsMet: ["invented"] }), "invalid", /not in the rubric/);

      // Rubric snapshot: editing the question later does not change the stored copy.
      await store.upsertQuestions([{ ...Q1, rubric: { points: ["new point"] } }]);
      assert.deepEqual((await store.listEvaluations(s.id))[0].rubric, Q1.rubric);

      // A turn with no question needs a rubric passed in.
      const loose = await store.addTurn({ sessionId: s.id, speaker: "candidate", text: "Some extra thoughts." });
      await rejectsWith(() => store.saveEvaluation({ turnId: loose.id, points: 2 }), "invalid", /No rubric/);
      const own = await store.saveEvaluation({ turnId: loose.id, points: 2, rubric: ["mentions trade-offs"] });
      assert.deepEqual(own.rubric, { points: ["mentions trade-offs"] });
    });

    await t.test("reviews: changed scores, note and release; overrides in the session result", async () => {
      const { store } = make();
      const c = await ready(store);
      const [q] = await store.upsertQuestions([Q1]);
      const s = await store.startSession({ candidateId: c.id, stage: "initial" });
      const ans = await store.addTurn({ sessionId: s.id, speaker: "candidate", questionId: q.id, text: ANSWER });
      const ev = await store.saveEvaluation({ turnId: ans.id, points: 2 });

      // An evaluation from another candidate's session cannot be changed through this session.
      const c2 = await ready(store, "other@example.com");
      const s2 = await store.startSession({ candidateId: c2.id, stage: "initial" });
      const ans2 = await store.addTurn({ sessionId: s2.id, speaker: "candidate", questionId: q.id, text: ANSWER });
      const ev2 = await store.saveEvaluation({ turnId: ans2.id, points: 1 });
      await rejectsWith(() => store.addReview({ sessionId: s.id, reviewer: "lead@fsds", changedScores: [{ evaluationId: ev2.id, points: 5 }] }), "invalid", /not in this session/);

      const r = await store.addReview({ sessionId: s.id, reviewer: "lead@fsds", changedScores: [{ evaluationId: ev.id, points: 4 }], note: "Clear answer.", releasedAt: "2026-12-14T09:00:00Z" });
      assert.deepEqual(r.changedScores, [{ evaluationId: ev.id, points: 4 }]);
      assert.equal(r.note, "Clear answer.");
      assert.equal(new Date(r.releasedAt).toISOString(), "2026-12-14T09:00:00.000Z");
      assert.equal("decision" in r, false);

      const d = await store.getSessionDetail(s.id);
      assert.equal(d.candidate.id, c.id);
      assert.equal(d.turns.length, 1);
      assert.equal(d.evaluations[0].points, 2, "the AI's score is kept as it was");
      assert.deepEqual(d.result.scores.map((x) => [x.points, x.source]), [[4, "review"]]);
      assert.equal(d.result.total, 4);
      assert.ok(d.releasedAt);
      assert.equal(await store.getSessionDetail("00000000-0000-4000-8000-000000000000"), null);
    });

    await t.test("deleting a candidate removes all their data, but not questions", async () => {
      const { store } = make();
      const c = await ready(store);
      const keep = await ready(store, "keep@example.com");
      const [q] = await store.upsertQuestions([Q1]);
      const s = await store.startSession({ candidateId: c.id, stage: "initial" });
      const ans = await store.addTurn({ sessionId: s.id, speaker: "candidate", questionId: q.id, text: ANSWER });
      const ev = await store.saveEvaluation({ turnId: ans.id, points: 3 });
      await store.addReview({ sessionId: s.id, reviewer: "lead", changedScores: [{ evaluationId: ev.id, points: 4 }] });
      const sKeep = await store.startSession({ candidateId: keep.id, stage: "initial" });

      assert.equal(await store.deleteCandidate(c.id), true);
      assert.equal(await store.getCandidate(c.id), null);
      assert.equal(await store.getSession(s.id), null);
      assert.deepEqual(await store.listTurns(s.id), []);
      assert.deepEqual(await store.listEvaluations(s.id), []);
      assert.deepEqual(await store.listReviews(s.id), []);
      assert.deepEqual(await store.listConsents(c.id), []);
      assert.equal((await store.listQuestions()).length, 1);
      assert.ok(await store.getSession(sKeep.id), "other candidates are untouched");
      assert.equal(await store.deleteCandidate(c.id), false);
    });
  });
}

// ================================================================= Supabase repo specifics
test("supabase repo: queries sent, null filters and error mapping", async () => {
  const sb = createFakeSupabase();
  const store = createAssessStore({ supabase: sb });
  const c = await store.upsertCandidate({ email: "q@example.com", domain: "data" });
  await store.grantConsent({ candidateId: c.id, kind: "ai_evaluation", policyVersion: "v1" });

  const upsert = sb.calls.find((q) => q.op === "upsert" && q.table === "candidates");
  assert.equal(upsert.onConflict, "email");
  assert.equal(upsert.row.id, undefined, "ids are left to the database");
  const activeLookup = sb.calls.find((q) => q.table === "consents" && q.op === "select");
  assert.deepEqual(activeLookup.nullCols, ["withdrawn_at"], "null match uses .is(col, null)");

  sb.failNext({ code: "08006", message: "connection lost" });
  await rejectsWith(() => store.getCandidate(c.id), "storage", /connection lost/);

  assert.equal(toAssessError({ code: "23505", message: "dup" }, "x").code, "conflict");
  assert.equal(toAssessError({ code: "23503", message: "fk" }, "x").code, "not_found");
  assert.equal(toAssessError({ code: "23514", message: "check" }, "x").code, "invalid");
  assert.equal(toAssessError(null, "x").code, "storage");
  assert.throws(() => createSupabaseRepo(null), (e) => e.code === "config");
});

// ================================================================= seeding
test("seed: the example file is valid and seeding twice adds nothing new", async () => {
  const example = fs.readFileSync(path.join(__dirname, "..", "..", "data", "data-questions.example.json"), "utf8");
  const { questions, errors } = parseQuestionFile(example);
  assert.deepEqual(errors, []);
  assert.ok(questions.length >= 2);
  assert.ok(questions.every((q) => q.domain === "data"));

  const store = createAssessStore({ supabase: null });
  const first = await seedQuestions(store, questions);
  const second = await seedQuestions(store, questions);
  assert.equal(first.saved, questions.length);
  assert.equal(second.saved, questions.length);
  assert.equal((await store.listQuestions()).length, questions.length, "no duplicates");
  assert.deepEqual(first.counts, { "concept/basic": 1, "scenario/intermediate": 1 });
});

test("seed: every problem in the file is reported and nothing is returned", () => {
  const bad = JSON.stringify([
    { type: "concept", level: "basic", text: Q1.text, rubric: Q1.rubric },
    { type: "trivia", level: "basic", text: "Another question long enough", rubric: ["x"] },
    { domain: "cyber", type: "concept", level: "basic", text: "A cyber question for later", rubric: ["x"] },
    { type: "concept", level: "basic", text: Q1.text, rubric: Q1.rubric },
    "not an object",
  ]);
  const { questions, errors } = parseQuestionFile(bad);
  assert.deepEqual(questions, []);
  assert.equal(errors.length, 4);
  assert.match(errors[0], /^question 2: type/);
  assert.match(errors[1], /^question 3: domain is "cyber"/);
  assert.match(errors[2], /^question 4: same text as question 1/);
  assert.match(errors[3], /^question 5: must be an object/);

  assert.match(parseQuestionFile("{oops").errors[0], /Not valid JSON/);
  assert.match(parseQuestionFile("[]").errors[0], /no questions/);
  assert.equal(parseQuestionFile(JSON.stringify({ questions: [Q1] })).questions.length, 1, "{ questions: [...] } is accepted");
  assert.match(parseQuestionFile(JSON.stringify([Q1]), { domain: "ai" }).errors[0], /Only these domains/);
});
