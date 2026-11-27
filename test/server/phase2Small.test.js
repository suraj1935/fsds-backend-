"use strict";

// Phase 2 small bugs: null-safe LLM reply, mail transport secure/port rule, failure hint.
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");

const { smtpTransportOptions, createMailer } = require("../../server/mail");
const { smtpHint, smtpErrorInfo } = require("../../server/diagnostics");

// ---- 1. LLM answers that are null / empty / not an object must not crash with "reading 'valid'" ----
function fakeLlm(contentFor) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ id: "x", object: "chat.completion", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: contentFor } }] }));
      });
    });
    srv.listen(0, "127.0.0.1", () => resolve(srv));
  });
}

for (const [label, content] of [["null content", null], ['the text "null"', "null"], ["a JSON list", "[]"], ["not JSON", "hello"]]) {
  test(`validateLead accepts the lead and does not read .valid of null (${label})`, async () => {
    const srv = await fakeLlm(content);
    const saved = { k: process.env.LLM_API_KEY, u: process.env.LLM_BASE_URL };
    process.env.LLM_API_KEY = "throwaway-test-key";
    process.env.LLM_BASE_URL = "http://127.0.0.1:" + srv.address().port + "/v1";
    const warnings = [];
    const origWarn = console.warn;
    console.warn = (...a) => warnings.push(a.map(String).join(" "));
    try {
      const { validateLead } = require("../../server/aiAgent");
      const r = await validateLead({ topic: "Projects", name: "Asha Rao", query: "Need a CRM rollout for our sales team" });
      assert.equal(r.valid, true);
      assert.ok(warnings.length >= 1, "a skipped check is still reported");
      assert.ok(warnings.every((w) => !/reading 'valid'/.test(w)), "no TypeError about .valid: " + warnings.join("|"));
    } finally {
      console.warn = origWarn;
      if (saved.k === undefined) delete process.env.LLM_API_KEY; else process.env.LLM_API_KEY = saved.k;
      if (saved.u === undefined) delete process.env.LLM_BASE_URL; else process.env.LLM_BASE_URL = saved.u;
      srv.close();
    }
  });
}

// ---- 2. Mail: secure only for 465; STARTTLS (secure false) for 587 ----
test("smtp transport: port 465 is secure, 587 is STARTTLS, string ports work", () => {
  const base = { SMTP_HOST: "smtp.example.test", SMTP_USER: "u@example.test", SMTP_PASS: "p" };
  assert.equal(smtpTransportOptions({ ...base, SMTP_PORT: "465" }).secure, true);
  assert.equal(smtpTransportOptions({ ...base, SMTP_PORT: 465 }).secure, true);
  assert.equal(smtpTransportOptions({ ...base, SMTP_PORT: "587" }).secure, false);
  assert.equal(smtpTransportOptions({ ...base, SMTP_PORT: 587 }).secure, false);
  assert.equal(smtpTransportOptions({ ...base, SMTP_PORT: "2525" }).secure, false);
  assert.equal(smtpTransportOptions({ ...base, SMTP_PORT: "" }).port, 465);
  assert.equal(smtpTransportOptions({ ...base, SMTP_PORT: "587" }).port, 587);
});

test("createMailer passes the same options to nodemailer and stays off without settings", () => {
  let seen = null;
  const fake = { createTransport: (o) => { seen = o; return { sendMail: async () => ({}) }; } };
  assert.equal(createMailer({ SMTP_HOST: "h", SMTP_USER: "u", SMTP_PASS: "" }, fake), null);
  assert.ok(createMailer({ SMTP_HOST: "h", SMTP_USER: "u", SMTP_PASS: "p", SMTP_PORT: "587" }, fake));
  assert.equal(seen.secure, false);
  assert.equal(seen.port, 587);
});

test("server.js builds its transport only through createMailer (one place, no second createTransport)", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const src = fs.readFileSync(path.join(__dirname, "../../server/server.js"), "utf8");
  assert.match(src, /createMailer\(config\)/);
  assert.doesNotMatch(src, /createTransport/);
});

// ---- 2b. The failure hint says what to check and never carries a secret ----
test("EAUTH hint names the app password and the same Google account, with no secret", () => {
  const err = Object.assign(new Error("Invalid login: 535 secret-app-password-123"), { code: "EAUTH", responseCode: 535 });
  const info = smtpErrorInfo(err);
  assert.equal(info.category, "auth");
  const hint = smtpHint(info.category);
  assert.match(hint, /App Password/i);
  assert.match(hint, /same Google account as SMTP_USER/);
  assert.doesNotMatch(hint, /secret-app-password-123/);
});

// ---- 3. Careers page wiring, /privacy draft page, CSP for hosted logos ----
test("careers page loads roles from /api/openings and posts to /api/apply", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const html = fs.readFileSync(path.join(__dirname, "../../site/careers.html"), "utf8");
  assert.match(html, /fetch\(API\+'\/api\/openings'/);
  assert.match(html, /fetch\(API\+'\/api\/apply',\{method:'POST'/);
  assert.match(html, /href="\/privacy"/);
});

test("/privacy serves a clearly marked DRAFT page with a visible retention placeholder", async () => {
  const request = require("supertest");
  const path = require("node:path");
  const { createApp } = require("../../server/app");
  const { createMemoryStore } = require("../../server/storage/memoryStore");
  const { app, stop } = createApp({ config: { NODE_ENV: "test", ALLOWED_ORIGINS: "*" }, mailer: null, validateLead: async () => ({ valid: true }), store: createMemoryStore(), leadsDir: path.join(require("node:os").tmpdir(), "privacy-test-leads") });
  try {
    const r = await request(app).get("/privacy");
    assert.equal(r.status, 200);
    assert.match(r.text, /DRAFT/);
    assert.match(r.text, /RETENTION PERIOD: owner to confirm/);
    for (const w of ["name", "email address", "phone", "resume", "message", "deletion"]) assert.match(r.text, new RegExp(w, "i"));
    // Hosted logos: the helmet img-src must allow both logo hosts.
    const csp = r.headers["content-security-policy"] || "";
    const img = /img-src ([^;]+)/.exec(csp)[1];
    assert.ok(/https:/.test(img) || (/ml-media-center\.s3\.amazonaws\.com/.test(img) && /new\.fsdss\.com/.test(img)), "img-src allows the logo hosts: " + img);
  } finally { stop(); }
});
