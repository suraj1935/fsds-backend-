"use strict";

// Career Genie questions: off by default, role based, private topics never asked, fallback when the model fails,
// and answers saved with the application.
const test = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const path = require("path");

const openings = require("../../server/openings");
const { createGenieQuestions, cleanAnswers, sanitizeQuestions } = require("../../server/genieQuestions");
const { createApp } = require("../../server/app");
const { createMemoryStore } = require("../../server/storage/memoryStore");
const baseConfig = require("../../config");

const ROLE = { id: "r1", title: "Salesforce Vlocity Developer", summary: "Build OmniStudio solutions.", skills: ["OmniScript", "Apex"], experience: "5+ years", category: "salesforce", status: "open", updatedAt: "2026-01-01" };
const realLoad = openings.load;
test.before(() => { openings.load = () => ({ careersUrl: "", openings: [ROLE] }); });
test.after(() => { openings.load = realLoad; });

function fakeClient(content, counter) {
  return () => ({ chat: { completions: { create: async (body) => { counter.n += 1; counter.last = body; if (content instanceof Error) throw content; return { choices: [{ message: { content } }] }; } } } });
}
const GOOD = JSON.stringify({ questions: ["Which OmniStudio pieces have you built most often?", "How do you test an Integration Procedure before release?", "Describe one hard Apex problem you solved."] });

test("off by default: no questions and no model call", async () => {
  const c = { n: 0 };
  const g = createGenieQuestions({ enabled: false, env: { LLM_API_KEY: "k" }, llmFactory: fakeClient(GOOD, c) });
  const r = await g.forRole(ROLE.title);
  assert.equal(r.enabled, false);
  assert.deepEqual(r.questions, []);
  assert.equal(c.n, 0);
});

test("a known role gets AI questions, sees only public role details, and the result is cached", async () => {
  const c = { n: 0 };
  const g = createGenieQuestions({ enabled: true, env: { LLM_API_KEY: "k" }, llmFactory: fakeClient(GOOD, c) });
  const a = await g.forRole(ROLE.title);
  assert.equal(a.source, "ai");
  assert.equal(a.questions.length, 3);
  const sent = JSON.stringify(c.last);
  assert.ok(sent.includes("Salesforce Vlocity Developer"));
  assert.equal(/@|phone|resume/i.test(JSON.parse(c.last.messages[1].content).title), false);
  await g.forRole(ROLE.title);
  assert.equal(c.n, 1);
});

test("private questions from the model are dropped; too few good ones means standard questions", async () => {
  const bad = JSON.stringify({ questions: ["How old are you and are you married?", "What is your expected salary?", "Which Apex patterns do you trust most?"] });
  const c = { n: 0 };
  const g = createGenieQuestions({ enabled: true, env: { LLM_API_KEY: "k" }, llmFactory: fakeClient(bad, c) });
  const r = await g.forRole(ROLE.title);
  assert.equal(r.source, "standard");
  assert.ok(r.questions.length >= 3);
  assert.deepEqual(sanitizeQuestions(["Tell us your gender and religion please?"]), []);
});

test("a model error or no key falls back to standard questions; an unknown role gets general ones without a model call", async () => {
  const c = { n: 0 };
  const failing = createGenieQuestions({ enabled: true, env: { LLM_API_KEY: "k" }, llmFactory: fakeClient(new Error("down"), c) });
  assert.equal((await failing.forRole(ROLE.title)).source, "standard");
  const nokey = createGenieQuestions({ enabled: true, env: {}, llmFactory: fakeClient(GOOD, c) });
  assert.equal((await nokey.forRole(ROLE.title)).source, "standard");
  const c2 = { n: 0 };
  const g = createGenieQuestions({ enabled: true, env: { LLM_API_KEY: "k" }, llmFactory: fakeClient(GOOD, c2) });
  const gen = await g.forRole("");
  assert.equal(gen.source, "standard");
  assert.equal(c2.n, 0);
});

test("the daily limit stops model calls", async () => {
  const c = { n: 0 };
  let t = Date.parse("2026-12-01T00:00:00Z");
  const g = createGenieQuestions({ enabled: true, env: { LLM_API_KEY: "k" }, llmFactory: fakeClient(GOOD, c), dailyLimit: 1, ttlMs: 0, now: () => (t += 1) });
  await g.forRole(ROLE.title);
  const second = await g.forRole(ROLE.title);
  assert.equal(c.n, 1);
  assert.equal(second.source, "standard");
});

test("cleanAnswers keeps at most 4 answered questions and trims long text", () => {
  const raw = JSON.stringify([{ q: "One?", a: "x".repeat(900) }, { q: "Two?", a: "  " }, { q: "<b>Three?</b>", a: "ok" }, { q: "4?", a: "a" }, { q: "5?", a: "a" }, { q: "6?", a: "a" }]);
  const out = cleanAnswers(raw);
  assert.equal(out.length, 3);
  assert.equal(out[0].a.length, 600);
  assert.equal(out[1].q, "Three?");
  assert.deepEqual(cleanAnswers("not json"), []);
});

function app(genie) {
  const store = createMemoryStore();
  const { app: a } = createApp({ config: { ...baseConfig, STORAGE: "memory", RATE_BURST_MAX: 1000, RATE_HOURLY_MAX: 1000, ALLOWED_ORIGINS: "*" }, mailer: null, validateLead: async () => ({ valid: true }), store, leadsDir: path.join(__dirname, "tmp-leads"), genie });
  return { a, store };
}

test("route returns questions, and an application saves the answers with the lead", async () => {
  const g = createGenieQuestions({ enabled: true, env: {}, llmFactory: null });
  const { a, store } = app(g);
  const q = await request(a).get("/api/careers/genie-questions").query({ role: ROLE.title });
  assert.equal(q.status, 200);
  assert.equal(q.body.enabled, true);
  assert.ok(q.body.questions.length >= 3);
  const res = await request(a).post("/api/apply")
    .field("name", "Test Person").field("email", "test.person@example.com").field("role", ROLE.title)
    .field("answers", JSON.stringify([{ q: q.body.questions[0], a: "Mostly OmniScripts." }]));
  assert.equal(res.status, 200);
  const lead = await store.getLead((await store.listLeadIds())[0]);
  assert.equal(lead.screening.length, 1);
  assert.equal(lead.screening[0].a, "Mostly OmniScripts.");
});

test("route is off by default", async () => {
  const { a } = app(null);
  const q = await request(a).get("/api/careers/genie-questions").query({ role: ROLE.title });
  assert.equal(q.body.enabled, false);
  assert.deepEqual(q.body.questions, []);
});
