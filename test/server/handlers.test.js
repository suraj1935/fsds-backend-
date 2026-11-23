/**
 * Characterisation Tests for Unmodified Server Endpoints.
 * Tests /api/apply, /api/lead, and /api/submit-lead using supertest, an in-memory store,
 * a fake mailer, and a stubbed validateLead function.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const path = require("path");

const { createApp } = require("../../server/app");
const { createMemoryStore } = require("../../server/storage/memoryStore");
const baseConfig = require("../../config");

function createTestApp(overrides = {}) {
  const store = overrides.store || createMemoryStore();
  const mailer = overrides.mailer || { send: async () => {} };
  const validateLead = overrides.validateLead || (async () => ({ valid: true }));
  const config = {
    ...baseConfig,
    STORAGE: "memory",
    RATE_BURST_MAX: 1000,
    RATE_HOURLY_MAX: 1000,
    ALLOWED_ORIGINS: "*",
    ...(overrides.config || {}),
  };

  const appInstance = createApp({
    config,
    mailer,
    validateLead,
    store,
    leadsDir: path.join(__dirname, "tmp-leads"),
    ...overrides,
  });

  return { app: appInstance.app, store, mailer };
}

test("Careers Handler - Success With Valid PDF Resume", async () => {
  const { app, store } = createTestApp();
  const pdfBuffer = Buffer.from("%PDF-1.4 sample resume pdf content");

  const res = await request(app)
    .post("/api/apply")
    .field("name", "Arun Kumar")
    .field("email", "arun.kumar@example.com")
    .field("phone", "9876543210")
    .field("role", "Full Stack Developer")
    .field("experience", "5 years")
    .field("message", "Looking forward to hearing from you.")
    .attach("resume", pdfBuffer, "arun_resume.pdf");

  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.success, true);

  const leadIds = await store.listLeadIds();
  assert.equal(leadIds.length, 1);
  const lead = await store.getLead(leadIds[0]);
  assert.equal(lead.topic, "Jobs");
  assert.equal(lead.source, "careers");
  assert.equal(lead.name, "Arun Kumar");
  assert.equal(lead.email, "arun.kumar@example.com");
  assert.equal(lead.files.length, 1);
  assert.equal(lead.files[0].name, "arun_resume.pdf");
});

test("Careers Handler - Success Without Resume", async () => {
  const { app, store } = createTestApp();

  const res = await request(app)
    .post("/api/apply")
    .field("name", "Vikram Patel")
    .field("email", "vikram.patel@example.com")
    .field("phone", "9876543211")
    .field("role", "Cloud Solutions Architect")
    .field("experience", "8 years");

  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);

  const leadIds = await store.listLeadIds();
  assert.equal(leadIds.length, 1);
  const lead = await store.getLead(leadIds[0]);
  assert.equal(lead.name, "Vikram Patel");
  assert.equal(lead.files.length, 0);
});

test("Careers Handler - Rejects Invalid Email", async () => {
  const { app, store } = createTestApp();

  const res = await request(app)
    .post("/api/apply")
    .field("name", "Sanjay Rao")
    .field("email", "not-a-valid-email")
    .field("phone", "9876543212")
    .field("role", "QA Automation Engineer");

  assert.equal(res.status, 400);
  assert.equal(res.body.ok, false);
  assert.equal(res.body.field, "email");

  const leadIds = await store.listLeadIds();
  assert.equal(leadIds.length, 0);
});

test("Careers Handler - Rejects Wrong File Type", async () => {
  const { app, store } = createTestApp();
  const exeBuffer = Buffer.from("MZ fake executable content");

  const res = await request(app)
    .post("/api/apply")
    .field("name", "Anita Sen")
    .field("email", "anita.sen@example.com")
    .field("role", "Security Specialist")
    .attach("resume", exeBuffer, "resume.exe");

  assert.equal(res.status, 400);
  assert.equal(res.body.ok, false);
  assert.match(res.body.error, /file/i);

  const leadIds = await store.listLeadIds();
  assert.equal(leadIds.length, 0);
});

test("Careers Handler - Honeypot Silently Discards Submission", async () => {
  const { app, store } = createTestApp();

  const res = await request(app)
    .post("/api/apply")
    .field("name", "Spam Bot")
    .field("email", "bot@example.com")
    .field("website", "https://spam-site.com");

  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);

  // Store must not contain any lead
  const leadIds = await store.listLeadIds();
  assert.equal(leadIds.length, 0);
});

test("Chatbot Handler - Jobs Success with PDF Resume", async () => {
  const { app, store } = createTestApp();
  const pdfBuffer = Buffer.from("%PDF-1.4 chatbot resume");

  const res = await request(app)
    .post("/api/lead")
    .field("topic", "Jobs")
    .field("query", "Senior Backend Engineer")
    .field("name", "Deepa Sharma")
    .field("contact", "+91 98765 43210")
    .attach("resume", pdfBuffer, "deepa_cv.pdf");

  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);

  const leadIds = await store.listLeadIds();
  assert.equal(leadIds.length, 1);
  const lead = await store.getLead(leadIds[0]);
  assert.equal(lead.topic, "Jobs");
  assert.equal(lead.name, "Deepa Sharma");
  assert.equal(lead.contact, "+919876543210");
  assert.equal(lead.files.length, 1);
});

test("Chatbot Handler - Jobs Rejected Without Resume", async () => {
  const { app, store } = createTestApp();

  const res = await request(app)
    .post("/api/lead")
    .field("topic", "Jobs")
    .field("query", "Senior Backend Engineer")
    .field("name", "Deepa Sharma")
    .field("contact", "+91 98765 43210");

  assert.equal(res.status, 400);
  assert.equal(res.body.ok, false);
  assert.equal(res.body.field, "resume");

  const leadIds = await store.listLeadIds();
  assert.equal(leadIds.length, 0);
});

test("Chatbot Handler - Resources Lead Handled Correctly", async () => {
  const { app, store } = createTestApp();

  const res = await request(app)
    .post("/api/lead")
    .field("topic", "Resources")
    .field("query", "AI - Developer")
    .field("name", "Enterprise Client")
    .field("contact", "enterprise@corp.com");

  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);

  const leadIds = await store.listLeadIds();
  assert.equal(leadIds.length, 1);
  const lead = await store.getLead(leadIds[0]);
  assert.equal(lead.topic, "Resources");
  assert.equal(lead.query, "AI - Developer");
  assert.equal(lead.name, "Enterprise Client");
});

test("Chatbot Handler - Projects Lead Handled Correctly", async () => {
  const { app, store } = createTestApp();

  const res = await request(app)
    .post("/api/submit-lead")
    .field("topic", "Projects")
    .field("query", "Modernisation of core enterprise web application")
    .field("name", "Technology Director")
    .field("contact", "director@enterprise.org");

  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);

  const leadIds = await store.listLeadIds();
  assert.equal(leadIds.length, 1);
  const lead = await store.getLead(leadIds[0]);
  assert.equal(lead.topic, "Projects");
  assert.equal(lead.query, "Modernisation of core enterprise web application");
});
