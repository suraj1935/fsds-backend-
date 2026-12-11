const test = require("node:test");
const assert = require("node:assert");
const { scoreApplication, applicantView, SHOW_AT } = require("../../server/scoring/applicantScore");

const resume = "Suraj Rao. contact suraj@example.com 9743611305. Experience: built Apex triggers and REST API integrations in Salesforce for two years. Education: B.Tech. Skills: Apex, Salesforce, REST API, SQL, Python. Projects: loan eligibility model and ticket analytics. " + "Worked on delivery and testing of features with clear notes. ".repeat(30);
const opening = { title: "Salesforce Developer", skills: ["Apex", "REST API", "SOAP API"], experience: "2" };

test("scores skills, experience, resume and chat", () => {
  const r = scoreApplication({ resumeText: resume, opening, experience: "2", interview: { transcript: [{ a: "I built Apex triggers and REST integrations for a billing project and I owned the testing." }] } });
  assert.ok(r.score >= SHOW_AT, "score " + r.score);
  assert.ok(r.matched.includes("Apex") && r.missing.includes("SOAP API"));
});
test("low score stays hidden from the applicant", () => {
  const r = scoreApplication({ resumeText: resume.replace(/Apex|REST API|Salesforce/g, "x"), opening, experience: "0.5" });
  assert.ok(r.score < SHOW_AT);
  assert.equal(applicantView(r), null);
});
test("unreadable resume gives no score", () => {
  const r = scoreApplication({ resumeText: "hi", opening });
  assert.equal(r.score, null);
  assert.equal(applicantView(r), null);
});
test("name and location do not change the score", () => {
  const a = scoreApplication({ resumeText: resume, opening, experience: "2" });
  const b = scoreApplication({ resumeText: resume.replace(/Suraj Rao/g, "Priya Sharma") + " Based in Pune.", opening, experience: "2" });
  assert.ok(Math.abs(a.score - b.score) <= 2);
});

const request = require("supertest");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { execFileSync } = require("child_process");
const { createApp } = require("../../server/app");
const { createMemoryStore } = require("../../server/storage");
const baseConfig = require("../../config");

test("applying with a resume stores the score and tells the applicant only when it is 50 or more", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sc-"));
  const md = path.join(dir, "r.md"), out = path.join(dir, "resume.docx");
  fs.writeFileSync(md, "# Test Person\n\nEmail t@example.com 9743611305\n\n## Experience\n\n" + "Built Python and SQL reporting with machine learning models for churn, and tuned them for accuracy. ".repeat(12) + "\n\n## Education\n\nB.Tech\n\n## Skills\n\nPython, SQL, Machine Learning\n\n## Projects\n\nChurn model\n");
  try { execFileSync("pandoc", [md, "-o", out]); } catch { return; } // skip when pandoc is missing
  const mk = () => {
    const store = createMemoryStore();
    const { app: a } = createApp({ config: { ...baseConfig, STORAGE: "memory", RATE_BURST_MAX: 1000, RATE_HOURLY_MAX: 1000, ALLOWED_ORIGINS: "*" }, mailer: null, validateLead: async () => ({ valid: true }), store, leadsDir: path.join(__dirname, "tmp-leads") });
    return { a, store };
  };
  const { a, store } = mk();
  const res = await request(a).post("/api/apply").field("name", "G S Suraj Rao").field("email", "t@example.com").field("role", "Data Scientist").field("experience", "2")
    .attach("resume", out);
  assert.equal(res.status, 200);
  const lead = await store.getLead((await store.listLeadIds())[0]);
  assert.ok(lead.score && lead.score.score != null, JSON.stringify(lead.score));
  if (lead.score.score >= 50) assert.equal(res.body.score.score, lead.score.score);
  else assert.equal(res.body.score, null);
});

test("domain experience: only years in the named domain count", () => {
  const op = { title: "Salesforce MCN Consultant", skills: ["Salesforce"], experience: "5+ years Salesforce MCN" };
  const base = " Contact a@example.com 9000000000. Experience: education: skills: projects: worked on delivery and support for many clients across industries with reports and dashboards every week and handled training for new team members, wrote handover notes, joined planning calls, fixed defects and kept stakeholders updated through the whole release cycle ";
  const total = scoreApplication({ resumeText: "10 years in IT, mostly Java and testing." + base, opening: op, experience: "10" });
  assert.equal(total.parts.experience, 0);
  assert.equal(total.domain, "Salesforce MCN");
  const vague = scoreApplication({ resumeText: "Worked on Salesforce MCN migrations." + base, opening: op, experience: "10" });
  assert.equal(vague.parts.experience, 40);
  assert.ok(vague.domainNote);
  const strong = scoreApplication({ resumeText: "6 years of Salesforce MCN delivery." + base, opening: op, experience: "1" });
  assert.equal(strong.parts.experience, 100);
  const half = scoreApplication({ resumeText: "Salesforce MCN experience: 2.5 years." + base, opening: op });
  assert.equal(half.parts.experience, 50);
});
test("plain years keep the total years check", () => {
  const r = scoreApplication({ resumeText: resume, opening: { ...opening, experience: "5+ years" }, experience: "5" });
  assert.equal(r.parts.experience, 100);
  assert.equal(r.domain, null);
});

test("admin can read resume text on screen, others cannot", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rt-"));
  const md = path.join(dir, "r.md"), out = path.join(dir, "resume.docx");
  fs.writeFileSync(md, "# Test Person\n\nEmail t@example.com\n\n## Experience\n\n" + "Built Python and SQL reporting for churn models and tuned accuracy for the team. ".repeat(10) + "\n");
  try { execFileSync("pandoc", [md, "-o", out]); } catch { return; }
  const KEY = "k".repeat(30);
  const store = createMemoryStore();
  const { app } = createApp({ config: { ...baseConfig, STORAGE: "memory", ADMIN_KEY: KEY, RATE_BURST_MAX: 1000, RATE_HOURLY_MAX: 1000, ALLOWED_ORIGINS: "*" }, mailer: null, validateLead: async () => ({ valid: true }), store, leadsDir: path.join(dir, "leads") });
  const res = await request(app).post("/api/apply").field("name", "T P").field("email", "t@example.com").field("role", "Data Scientist").field("experience", "2").attach("resume", out);
  assert.equal(res.status, 200);
  const id = (await store.listLeadIds())[0];
  assert.equal((await request(app).get(`/api/admin/leads/${id}/files/0/text`)).status, 401);
  const ok = await request(app).get(`/api/admin/leads/${id}/files/0/text`).set({ Authorization: "Bearer " + KEY });
  assert.equal(ok.status, 200);
  assert.ok(ok.body.text.includes("Python and SQL"));
  assert.equal((await request(app).get(`/api/admin/leads/${id}/files/5/text`).set({ Authorization: "Bearer " + KEY })).status, 404);
});
