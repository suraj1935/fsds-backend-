"use strict";

// Interview chat: 4 core questions, at most 2 follow-ups (max 6), vague answers probed, "not worked on this" respected,
// private topics never asked, names scrubbed before any model sees text, profile built from the candidate's own words, off by default.
const test = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const path = require("path");

const openings = require("../../server/openings");
const { configFor, coreSteps } = require("../../server/interview/jobConfigs");
const { nextStep, isVague, sanitizeFollowup } = require("../../server/interview/engine");
const { createInterview } = require("../../server/interview");
const { cleanInterview, buildProfile } = require("../../server/interview/profile");
const { createApp } = require("../../server/app");
const { createMemoryStore } = require("../../server/storage/memoryStore");
const baseConfig = require("../../config");

const ROLE = { id: "r1", title: "Salesforce Vlocity Developer", summary: "OmniStudio", skills: ["OmniScript"], experience: "5+ years", category: "salesforce", status: "open", updatedAt: "2026-01-01" };
const realLoad = openings.load;
test.before(() => { openings.load = () => ({ careersUrl: "", openings: [ROLE] }); });
test.after(() => { openings.load = realLoad; });

const LONG = "I built three OmniScripts myself and wrote the DataRaptors behind them. I chose Integration Procedures for the slow callouts and fixed a timeout issue by caching.";
const h = (id, a, extra = {}) => ({ id, kind: "core", q: "q", a, ...extra });

test("role set-ups match by title and fall back to a general one", () => {
  assert.equal(configFor("Salesforce Architect").key, "sf-architect");
  assert.equal(configFor("Lead Salesforce Developer with Pardot").key, "pardot");
  assert.equal(configFor("Salesforce Marketing Cloud Lead with MCP").key, "marketing-cloud");
  assert.equal(configFor("Data Scientist").key, "data-scientist");
  assert.equal(configFor("SailPoint Developer").key, "sailpoint");
  assert.equal(configFor("Salesforce Vlocity Developer/Lead").key, "vlocity");
  assert.equal(configFor("Something else").key, "general");
  assert.equal(coreSteps(configFor("")).length, 4);
});

test("an opening the presets do not know gets questions built from its own skills", () => {
  const cfg = configFor("Mulesoft Integration Engineer", { title: "Mulesoft Integration Engineer", skills: ["MuleSoft", "REST APIs", "DataWeave", "Salesforce"] });
  assert.equal(cfg.key, "opening");
  assert.match(cfg.technical, /MuleSoft, REST APIs and DataWeave/);
  assert.match(cfg.probes[0], /MuleSoft/);
  const known = configFor("Data Scientist", { title: "Data Scientist", skills: ["Python", "SQL"] });
  assert.equal(known.key, "data-scientist");
  assert.ok(known.topics.includes("Python"));
  assert.equal(configFor("Unknown role", { title: "Unknown role", skills: [] }).key, "general");
});

test("clear answers give exactly the 4 core questions in order", async () => {
  const cfg = configFor(ROLE.title);
  const hist = [];
  const ids = [];
  for (let i = 0; i < 6; i++) {
    const r = await nextStep(cfg, hist);
    if (r.done) break;
    ids.push(r.question.id);
    hist.push(h(r.question.id, LONG));
  }
  assert.deepEqual(ids, ["background", "technical", "project", "availability"]);
});

test("a vague technical answer gets one role-based follow-up, and the total never passes 6", async () => {
  const cfg = configFor(ROLE.title);
  let r = await nextStep(cfg, [h("background", LONG), h("technical", "Used OmniScript a lot.")]);
  assert.equal(r.question.kind, "followup");
  assert.equal(r.question.topic, "technical");
  const hist = [h("background", LONG), h("technical", "Used OmniScript a lot."), { id: "followup-technical", kind: "followup", topic: "technical", q: "q", a: "short" }, h("project", "Did stuff.")];
  r = await nextStep(cfg, hist);
  assert.equal(r.question.topic, "project");
  hist.push({ id: "followup-project", kind: "followup", topic: "project", q: "q", a: "short" });
  r = await nextStep(cfg, hist);
  assert.equal(r.question.id, "availability");
  hist.push(h("availability", "30 days, hybrid"));
  r = await nextStep(cfg, hist);
  assert.equal(r.done, true);
  assert.equal(hist.length, 6);
});

test("saying not worked on this adds no follow-up; specific answers get none", async () => {
  const cfg = configFor(ROLE.title);
  const a = await nextStep(cfg, [h("background", LONG), h("technical", "", { skipped: true })]);
  assert.equal(a.question.id, "project");
  const b = await nextStep(cfg, [h("background", LONG), h("technical", LONG)]);
  assert.equal(b.question.id, "project");
  assert.equal(isVague(LONG), false);
  assert.equal(isVague("We did it as a team and our team shipped it for the client over several months of delivery work"), true);
});

test("bad history cannot push past the limits", async () => {
  const cfg = configFor(ROLE.title);
  const junk = Array.from({ length: 30 }, (_, i) => ({ id: "x" + i, kind: "core", a: "a" }));
  const r = await nextStep(cfg, junk);
  assert.equal(r.question.id, "background");
});

test("model follow-ups are sanitised; private topics, links and failures fall back to the fixed probe", async () => {
  assert.equal(sanitizeFollowup("How old are you and are you married?"), null);
  assert.equal(sanitizeFollowup("See https://x.com and tell me more about it?"), null);
  assert.ok(sanitizeFollowup("What did you personally configure in that OmniScript"));
  const cfg = configFor(ROLE.title);
  const hist = [h("background", LONG), h("technical", "Used OmniScript.")];
  const bad = await nextStep(cfg, hist, async () => "What is your salary and age?");
  assert.equal(bad.source, "static");
  const boom = await nextStep(cfg, hist, async () => { throw new Error("down"); });
  assert.equal(boom.source, "static");
  const ok = await nextStep(cfg, hist, async () => "Which part of the OmniScript logic did you write yourself?");
  assert.equal(ok.source, "ai");
});

function fakeClient(content, c) { return () => ({ chat: { completions: { create: async (body) => { c.n += 1; c.last = body; return { choices: [{ message: { content } }] }; } } } }); }

test("off by default; with AI on, names and contact details are removed before the model sees the answer", async () => {
  const off = createInterview({ enabled: false });
  assert.equal((await off.next({ role: ROLE.title })).enabled, false);
  const c = { n: 0 };
  const svc = createInterview({ enabled: true, aiEnabled: true, env: { LLM_API_KEY: "k" }, llmFactory: fakeClient(JSON.stringify({ followup: "Which Integration Procedure did you build yourself?" }), c) });
  const r = await svc.next({ role: ROLE.title, names: ["Priya Nair", "Pri"], history: [h("background", LONG), h("technical", "I am Priya Nair, mail priya@example.com, call +91 98765 43210. Used OmniScript.")] });
  assert.equal(r.question.source === undefined, true);
  assert.equal(r.source, "ai");
  const sent = c.last.messages[1].content;
  assert.equal(/Priya|priya@|98765/.test(sent), false);
  const none = createInterview({ enabled: true, aiEnabled: true, env: {}, llmFactory: fakeClient("{}", { n: 0 }) });
  assert.equal((await none.next({ role: ROLE.title, history: [h("background", LONG), h("technical", "short")] })).source, "static");
});

test("the profile comes from the candidate's own words and rates nothing", () => {
  const iv = cleanInterview(JSON.stringify({ callMe: "Priya", role: ROLE.title, transcript: [
    { id: "background", kind: "core", q: "q", a: "I have 6 years in Salesforce, 4 years relevant." },
    { id: "technical", kind: "core", q: "q", a: "I built OmniScripts and fixed a slow timeout issue." },
    { id: "project", kind: "core", q: "q", a: "", skipped: true },
    { id: "availability", kind: "core", q: "q", a: "30 days notice, hybrid please." },
  ] }));
  const p = buildProfile(iv);
  assert.deepEqual(p.totalYearsMentioned, [6, 4]);
  assert.equal(p.individualContribution, "describes own hands-on work");
  assert.ok(p.technicalSkills.length >= 1);
  assert.deepEqual(p.notWorkedWith, ["project"]);
  assert.deepEqual(p.availability.mode, ["hybrid"]);
  assert.equal(p.communication, "not rated");
  assert.equal(cleanInterview("nope"), null);
});

function mk(interview) {
  const store = createMemoryStore();
  const { app: a } = createApp({ config: { ...baseConfig, STORAGE: "memory", RATE_BURST_MAX: 1000, RATE_HOURLY_MAX: 1000, ALLOWED_ORIGINS: "*" }, mailer: null, validateLead: async () => ({ valid: true }), store, leadsDir: path.join(__dirname, "tmp-leads"), interview });
  return { a, store };
}

test("route is off by default, and an application stores the interview and profile", async () => {
  const off = mk(null);
  const o = await request(off.a).post("/api/careers/interview/next").send({ role: ROLE.title });
  assert.equal(o.body.enabled, false);
  const { a, store } = mk(createInterview({ enabled: true }));
  const q = await request(a).post("/api/careers/interview/next").send({ role: ROLE.title, history: [] });
  assert.equal(q.body.question.id, "background");
  const iv = { callMe: "Priya", role: ROLE.title, transcript: [{ id: "background", kind: "core", q: "q", a: "I have 5 years." }] };
  const res = await request(a).post("/api/apply").field("name", "Test Person").field("email", "t@example.com").field("role", ROLE.title).field("interview", JSON.stringify(iv));
  assert.equal(res.status, 200);
  const lead = await store.getLead((await store.listLeadIds())[0]);
  assert.equal(lead.interview.callMe, "Priya");
  assert.deepEqual(lead.interviewProfile.totalYearsMentioned, [5]);
});
