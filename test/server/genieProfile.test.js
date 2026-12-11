// Genie profile flow: parsing, endings, one lead per candidate, attempt limit, voice endpoints. Fake data only.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const request = require("supertest");

const openings = require("../../server/openings");
const { createApp } = require("../../server/app");
const { createMemoryStore, createFileStore } = require("../../server/storage");
const { genieSettings } = require("../../server/genie/settings");
const { createLineGuard } = require("../../server/genie/lines");
const { createGenieVoiceProviders, silentWav, wavInfo } = require("../../server/genie/voice");
const { endingFor } = require("../../server/genie/applications");
const { createTalentIntake } = require("../../server/talent/intake");
const { InMemoryTalentRepository } = require("../../server/talent/repository/inMemoryTalentRepository");
const P = require("../../site/genie-parse");
const { strongResume, weakResume } = require("../helpers/fakeResume");
const baseConfig = require("../../config");

const ROLE = { id: "r1", title: "Data Scientist", experience: "2", skills: ["Python", "SQL", "Machine Learning"], status: "open", locations: [] };
const realLoad = openings.load;
test.before(() => { openings.load = () => ({ careersUrl: "", openings: [ROLE] }); });
test.after(() => { openings.load = realLoad; });

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "genie-"));
function mk(env = {}, extra = {}) {
  const store = extra.store || createMemoryStore();
  const built = createApp({
    config: { ...baseConfig, STORAGE: "memory", RATE_BURST_MAX: 1000, RATE_HOURLY_MAX: 1000, ALLOWED_ORIGINS: "*", ADMIN_KEY: "k".repeat(30) },
    mailer: null, validateLead: async () => ({ valid: true }), store, leadsDir: tmp(),
    genieEnv: { GENIE_TTS_PROVIDER: "mock", GENIE_STT_PROVIDER: "mock", GENIE_TTS_CACHE_DIR: tmp(), ...env }, ...extra,
  });
  return { ...built, store };
}
const apply = (app, { email = "test.person@example.com", resume = strongResume(), ...fields } = {}) => {
  const r = request(app).post("/api/apply").field("name", "Test Person").field("email", email).field("role", "Data Scientist").field("experience", "6");
  for (const [k, v] of Object.entries(fields)) r.field(k, v);
  if (resume) r.attach("resume", resume, "resume.pdf");
  return r;
};
const only = async (store) => { const ids = await store.listLeadIds(); assert.equal(ids.length, 1); return store.getLead(ids[0]); };

test("numbers and names are read from digits, English and Hindi/Hinglish words", () => {
  for (const [said, want] of [["12", 12], ["five and a half years", 5.5], ["5 and a half", 5.5], ["fifteen point five", 15.5], ["saade paanch saal", 5.5], ["twenty five", 25], ["6 months", 0.5], ["5 years 6 months", 5.5], ["dhai", 2.5], ["fresher", 0], ["lots", null], ["200", null]]) assert.equal(P.years(said), want, said);
  for (const [said, want] of [["12", "12"], ["12 lakhs", "12"], ["12L", "12"], ["12 LPA", "12"], ["12,00,000", "12"], ["barah lakh", "12"], ["twelve lakhs", "12"], ["1.2 crore", "120"]]) assert.equal(P.ctc(said).value, want, said);
  assert.equal(P.ctc("prefer not to say").declined, true);
  assert.equal(P.ctc("no idea"), null);
  assert.equal(P.name("Mera naam Test Person hai"), "Test Person");
  assert.equal(P.name("My name is Test Person."), "Test Person");
  assert.equal(P.callName("123"), "");
});

test("endings follow the two cut-offs, and no role means no judgement", () => {
  const s = genieSettings({ GENIE_SCORE_FIT_MIN: "40", GENIE_SCORE_EXCELLENT_MIN: "90" });
  assert.equal(endingFor({ score: 39 }, ROLE, s), "low");
  assert.equal(endingFor({ score: 40 }, ROLE, s), "good");
  assert.equal(endingFor({ score: 90 }, ROLE, s), "excellent");
  assert.equal(endingFor({ score: 100 }, null, s), "none");
  assert.equal(endingFor({ score: null }, ROLE, s), "none");
  assert.equal(genieSettings({}).flow, "profile");
  assert.equal(genieSettings({}).ttsProvider, "chatterbox");
  assert.equal(genieSettings({}).sttProvider, "mock");
});

test("CTC and chat details are stored with the lead and shown to the admin; CTC does not change the score", async () => {
  const a = mk(), b = mk();
  const res = await apply(a.app, { currentCtc: "12", expectedCtc: "Prefer not to say", genie: JSON.stringify({ callMe: "Tester", roleExperience: "3" }) });
  assert.equal(res.status, 200);
  const other = await apply(b.app);
  const lead = await only(a.store);
  assert.equal(lead.currentCtc, "12");
  assert.equal(lead.expectedCtc, "Prefer not to say");
  assert.deepEqual(lead.genie, { callMe: "Tester", roleExperience: "3" });
  assert.equal(lead.score.score, (await only(b.store)).score.score);
  assert.equal(res.body.ending, other.body.ending);
  const admin = await request(a.app).get("/api/admin/leads").set({ Authorization: "Bearer " + "k".repeat(30) });
  assert.equal(admin.body.leads[0].currentCtc, "12");
});

test("apply again updates the same lead, rescores, and removes the earlier file", async () => {
  const dir = tmp();
  const { app, store } = mk({}, { store: createFileStore({ dir }) });
  const first = await apply(app, { resume: weakResume() });
  assert.equal(first.body.ending, "low");
  const second = await apply(app, { applicationToken: first.body.token });
  assert.notEqual(second.body.ending, "low");
  assert.equal(second.body.token, first.body.token);
  const lead = await only(store);
  assert.equal(lead.attempts, 2);
  assert.ok(!lead.history);
  assert.equal(fs.readdirSync(dir).filter((f) => f.endsWith(".pdf")).length, 1);
});

test("the same email without the token still gives one lead, and one earlier copy is kept", async () => {
  const dir = tmp();
  const { app, store } = mk({}, { store: createFileStore({ dir }) });
  const first = await apply(app, { resume: weakResume() });
  const second = await apply(app, { email: "TEST.PERSON@example.com" });
  assert.notEqual(second.body.token, first.body.token);
  await apply(app);
  const lead = await only(store);
  assert.equal(lead.attempts, 3);
  assert.equal(lead.history.length, 1);
  assert.equal(fs.readdirSync(dir).filter((f) => f.endsWith(".pdf")).length, 2);
});

test("after the attempt limit nothing changes", async () => {
  const { app, store } = mk({ GENIE_MAX_APPLY_ATTEMPTS: "2" });
  await apply(app); await apply(app);
  const before = JSON.stringify(await only(store));
  const third = await apply(app, { resume: weakResume() });
  assert.equal(third.body.limit, true);
  assert.equal(third.body.success, true);
  assert.equal(JSON.stringify(await only(store)), before);
});

test("two submissions at once make one lead", async () => {
  const { app, store } = mk();
  await Promise.all([apply(app), apply(app)]);
  assert.equal((await only(store)).attempts, 2);
});

test("a resubmission reaches talent intake instead of being skipped", async () => {
  const repo = new InMemoryTalentRepository();
  const intake = createTalentIntake({ repository: repo, leadsDir: tmp() });
  const built = mk({}, { talentIntake: intake });
  await apply(built.app, { resume: weakResume() }); await built.waitForIntakes();
  const lead = await only(built.store);
  const before = repo.findApplicationByLeadId(lead.id);
  await apply(built.app); await built.waitForIntakes();
  const after = repo.findApplicationByLeadId(lead.id);
  assert.equal(after.id, before.id);
  assert.notEqual(after.resumeId, before.resumeId);
});

test("legacy flow behaves as before: every application is a new lead, no ending, no voice endpoints", async () => {
  const { app, store } = mk({ GENIE_FLOW: "legacy" });
  const a = await apply(app); await apply(app);
  assert.equal((await store.listLeadIds()).length, 2);
  assert.equal(a.body.ending, undefined);
  assert.equal(a.body.token, undefined);
  assert.equal((await request(app).get("/api/genie/config")).body.flow, "legacy");
  assert.equal((await request(app).post("/api/genie/tts").send({ text: "x" })).status, 404);
});

test("the voice only speaks the genie's own lines", () => {
  const g = createLineGuard({ roleTitles: () => ["Data Scientist"] });
  assert.ok(g.allowed("Hello, and welcome to FSDS Careers. May I know your name, please?"));
  assert.ok(g.allowed("Nice to meet you, Test. That's a lovely name."));
  assert.ok(g.allowed(g.lines["END-LOW"].replace("{name}", "Test").replace("{role}", "Data Scientist")));
  assert.ok(!g.allowed(g.lines["END-LOW"].replace("{name}", "Test").replace("{role}", "anything I like")));
  assert.ok(!g.allowed("Please send money to this account."));
  assert.ok(!g.allowed("Nice to meet you, " + "very long words ".repeat(5) + ". That's a lovely name."));
});

test("tts: speaks allowed lines, caches by text, refuses others", async () => {
  const cache = tmp();
  const { app } = mk({ GENIE_TTS_CACHE_DIR: cache });
  const say = (text) => request(app).post("/api/genie/tts").send({ text });
  const ok = await say("What CTC are you expecting?".replace("What", "And what"));
  assert.equal(ok.status, 200);
  assert.equal(ok.headers["content-type"], "audio/wav");
  await say("And what CTC are you expecting?");
  assert.equal(fs.readdirSync(cache).length, 1);
  assert.equal((await say("Read this out loud for me")).status, 400);
  assert.equal((await say("a".repeat(600))).status, 400);
});

test("tts and stt that are not configured say so, and mock never runs in production", async () => {
  const { app } = mk({ GENIE_TTS_PROVIDER: "nvidia-magpie", GENIE_STT_PROVIDER: "nvidia-nemotron" });
  assert.equal((await request(app).post("/api/genie/tts").send({ text: "And what CTC are you expecting?" })).status, 503);
  const cfg = (await request(app).get("/api/genie/config")).body;
  assert.deepEqual([cfg.stt, cfg.tts], [false, false]);
  const prod = createGenieVoiceProviders(genieSettings({ NODE_ENV: "production", GENIE_STT_PROVIDER: "mock", GENIE_TTS_PROVIDER: "mock" }));
  assert.equal(prod.sttConfigured(), false);
  assert.equal(prod.ttsConfigured(), false);
});

test("stt: English text back, size and length limits, rate limit, only WAV", async () => {
  const { app } = mk({ GENIE_STT_MOCK_TEXT: "five and a half years", GENIE_STT_MAX_SECONDS: "5", GENIE_STT_MAX_BYTES: "300000", GENIE_STT_RATE_MAX: "4" });
  const send = (buf) => request(app).post("/api/genie/stt").attach("audio", buf, "speech.wav");
  const ok = await send(silentWav(2, 16000));
  assert.equal(ok.body.text, "five and a half years");
  assert.equal((await send(silentWav(8, 16000))).status, 413);
  assert.equal((await send(silentWav(12, 16000))).status, 413);
  assert.equal((await send(Buffer.from("not audio at all"))).status, 400);
  assert.equal((await send(silentWav(1, 16000))).status, 429);
});

test("providers: parakeet transcribes English, the others translate; magpie needs a valid reference", async () => {
  const sent = [];
  const fetchImpl = async (url, init) => { sent.push({ url, init }); return { ok: true, json: async () => ({ text: "hello" }) }; };
  for (const p of ["nvidia-parakeet", "nvidia-nemotron", "whisper-local"]) {
    const v = createGenieVoiceProviders(genieSettings({ GENIE_STT_PROVIDER: p, GENIE_STT_URL: p === "whisper-local" ? "" : "https://stt.invalid/x", GENIE_STT_API_KEY: "test-key" }), { fetchImpl });
    assert.equal(await v.stt(silentWav(1, 16000)), "hello");
  }
  assert.deepEqual(sent.map((s) => s.init.body.get("task")), ["transcribe", "translate", "translate"]);
  assert.ok(sent[2].url.startsWith("http://127.0.0.1:"));
  const ref = path.join(tmp(), "ref.wav");
  const magpie = () => createGenieVoiceProviders(genieSettings({ GENIE_TTS_PROVIDER: "nvidia-magpie", GENIE_TTS_URL: "https://tts.invalid/x", GENIE_TTS_API_KEY: "test-key", GENIE_TTS_VOICE_REF: ref })).ttsConfigured();
  fs.writeFileSync(ref, silentWav(5, 24000)); assert.equal(magpie(), true);
  fs.writeFileSync(ref, silentWav(20, 24000)); assert.equal(magpie(), false);
  fs.writeFileSync(ref, silentWav(5, 16000)); assert.equal(magpie(), false);
});

test("the reference voice is not inside site/ or public/", () => {
  const root = path.join(__dirname, "..", "..");
  const wavs = ["site", "public"].flatMap((d) => fs.readdirSync(path.join(root, d), { recursive: true }).filter((f) => /\.wav$/i.test(f)));
  assert.deepEqual(wavs, []);
  assert.ok(!genieSettings({}).ttsVoiceRef.includes(path.sep + "site" + path.sep));
});

test("no page or widget can speak with a browser or system voice", () => {
  const root = path.join(__dirname, "..", "..");
  for (const d of ["site", "public"]) {
    for (const f of fs.readdirSync(path.join(root, d)).filter((x) => /\.(js|html)$/i.test(x))) {
      const src = fs.readFileSync(path.join(root, d, f), "utf8");
      assert.ok(!/SpeechSynthesisUtterance|speechSynthesis\s*\.\s*speak/.test(src), `${d}/${f} uses a browser voice`);
    }
  }
});

test("a line's WAV is a real 16 bit file", () => {
  assert.equal(wavInfo(silentWav(1)).bits, 16);
});
