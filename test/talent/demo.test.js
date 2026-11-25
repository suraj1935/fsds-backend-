"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");

const { isInsideRehearsalDir, runDemoCli } = require("../../scripts/talent-demo");

const REPO_ROOT = path.resolve(__dirname, "../..");
const SCRIPT_PATH = path.join(REPO_ROOT, "scripts", "talent-demo.js");
const SYNTHETIC_DB = path.join(REPO_ROOT, "data", "rehearsal", "synthetic35", "talent.db");

test("Demo script refuses a database outside data/rehearsal/", () => {
  const prodDb = path.join(REPO_ROOT, "data", "talent", "talent.sqlite");
  assert.equal(isInsideRehearsalDir(prodDb), false);
  assert.equal(isInsideRehearsalDir(SYNTHETIC_DB), true);

  const errors = [];
  const res = runDemoCli({
    dbPath: prodDb,
    outPath: path.join(os.tmpdir(), "should-not-exist.html"),
    logger: { log: () => {}, error: (m) => errors.push(m) },
  });

  assert.equal(res.ok, false);
  assert.ok(errors.some((e) => e.includes("data/rehearsal/")));

  const proc = spawnSync(process.execPath, [SCRIPT_PATH, "--db", prodDb], { encoding: "utf8" });
  assert.notEqual(proc.status, 0);
  assert.ok(proc.stderr.includes("data/rehearsal/"));
});

test("Demo HTML contains no email addresses, phone numbers, em dashes, or external URLs", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-demo-test-"));
  const outHtml = path.join(tmpDir, "demo.html");

  const res = runDemoCli({
    dbPath: SYNTHETIC_DB,
    outPath: outHtml,
    logger: { log: () => {}, error: () => {} },
  });

  assert.equal(res.ok, true);
  assert.ok(fs.existsSync(outHtml));

  const html = fs.readFileSync(outHtml, "utf8");

  // No email pattern
  assert.equal(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(html), false, "HTML must not contain email addresses");

  // Strip CSS/SVG numbers/hex/dates before checking phone pattern on visible text and JSON payload
  const bodyOnly = html.replace(/<style>[\s\S]*?<\/style>/i, "");
  assert.equal(
    /(?:\+\d{1,3}[\s.-]?)\(?\d{2,5}\)?[\s.-]?\d{3,5}[\s.-]?\d{3,6}/.test(bodyOnly),
    false,
    "HTML must not contain international phone numbers"
  );
  assert.equal(/\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b/.test(bodyOnly), false, "HTML must not contain 10-digit phone numbers");

  // No em dashes, no external URLs
  assert.equal(html.includes("\u2014"), false, "HTML must not contain em dashes");
  assert.equal(/https?:\/\//i.test(html), false, "HTML must not contain external URLs or CDN links");

  // Required banners and notes
  assert.ok(html.includes("Demo on sample data. These are made-up resumes, not real applicants."));
  assert.ok(html.includes("The system suggests and explains. It never rejects anyone."));
  assert.ok(html.includes("24 pairs, 2 jobs, made-up data. This shows the code works, not real accuracy."));
});
