"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const request = require("supertest");

const { escapeHtml, safeText } = require("../../public/talent-escape");
const { createApp } = require("../../server/app");

const REPO_ROOT = path.resolve(__dirname, "../..");

test("Talent UI - Escaping helper neutralizes script tags, HTML attributes, very long strings, null, and numbers", () => {
  const xss = '<script>alert("xss")</script>';
  const escaped = escapeHtml(xss);
  assert.equal(escaped.includes("<script>"), false);
  assert.equal(escaped, "&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;");

  const attrPayload = '" onmouseover="alert(\'1\')" data-x="';
  const escapedAttr = escapeHtml(attrPayload);
  assert.equal(escapedAttr.includes('"'), false);
  assert.equal(escapedAttr.includes("'"), false);
  assert.ok(escapedAttr.includes("&quot;"));
  assert.ok(escapedAttr.includes("&#39;"));

  assert.equal(escapeHtml(null), "");
  assert.equal(escapeHtml(0), "0");
  assert.equal(escapeHtml(42), "42");
  assert.equal(safeText(null), "");
  assert.equal(safeText(42), "42");

  const longStr = "A".repeat(50000);
  const clipped = safeText(longStr, 4000);
  assert.ok(clipped.length < 4050);
  assert.ok(clipped.endsWith(" [truncated]"));
});

test("Talent UI - leads.html preserves existing Leads and Openings views and adds Talent view", () => {
  const html = fs.readFileSync(path.join(REPO_ROOT, "site", "leads.html"), "utf8");
  for (const id of ["viewLeads", "viewOpenings", "viewTalent", "list", "olist", "addRole", "modal", "confirm"]) {
    assert.ok(html.includes(`id="${id}"`), `leads.html must contain #${id}`);
  }
  assert.ok(html.includes('data-view="leads"'));
  assert.ok(html.includes('data-view="openings"'));
  assert.ok(html.includes('data-view="talent"'));
  assert.ok(html.includes('src="/admin/talent-escape.js"'));
  assert.ok(html.includes('src="/admin/talent-ui.js"'));
});

test("Talent UI - talent-ui.js never writes or clears the leads key and has no unsafe DOM sinks", () => {
  for (const rel of ["public/talent-ui.js", "public/talent-escape.js"]) {
    const src = fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
    for (const sink of ["innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "eval("]) {
      assert.equal(src.includes(sink), false, `${rel} must not contain ${sink}`);
    }
  }
  const uiSrc = fs.readFileSync(path.join(REPO_ROOT, "public", "talent-ui.js"), "utf8");
  assert.equal(/sessionStorage\.(?:setItem|removeItem)\s*\(\s*(?:ADMIN_SESSION_KEY|["']fsds_admin_key["'])/.test(uiSrc), false);
  assert.ok(uiSrc.includes("fsds_talent_admin_key"));
  assert.ok(uiSrc.includes("Candidate data. Internal use only."));
  assert.ok(uiSrc.includes("The talent screen is switched off on this server."));
  assert.ok(uiSrc.includes("AI never changes the score."));
});

test("Talent UI - Explicit JS routes serve talent-escape.js and talent-ui.js", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-ui-route-"));
  try {
    const { app } = createApp({
      config: { NODE_ENV: "test", ALLOWED_ORIGINS: "*", ADMIN_KEY: "" },
      mailer: null,
      validateLead: () => [],
      leadsDir: tmpDir,
    });

    const r1 = await request(app).get("/admin/talent-escape.js");
    assert.equal(r1.status, 200);
    assert.ok(r1.headers["content-type"].includes("javascript"));

    const r2 = await request(app).get("/admin/talent-ui.js");
    assert.equal(r2.status, 200);
    assert.ok(r2.headers["content-type"].includes("javascript"));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
