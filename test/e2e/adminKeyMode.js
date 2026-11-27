"use strict";

// Browser check of the admin panel in KEY mode (no Google sign-in), the way the owner runs it locally.
// Starts the real server entry (server/server.js) with throwaway keys, temp paths and a temp port.
// Run: node test/e2e/adminKeyMode.js
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");
const net = require("node:net");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { chromium } = require("playwright");

const ROOT = path.resolve(__dirname, "../..");
const KEY = "throwaway-admin-key-for-tests-0123456789";

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); });
    s.on("error", reject);
  });
}

async function startServer(extraEnv = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "admin-keymode-"));
  const port = await freePort();
  const env = Object.assign({}, process.env, {
    PORT: String(port), NODE_ENV: "development", ALLOWED_ORIGINS: "*",
    ADMIN_KEY: KEY, ADMIN_GOOGLE_ENABLED: "false",
    TALENT_ADMIN_ENABLED: "true", TALENT_ADMIN_USE_LEADS_KEY: "true", TALENT_ADMIN_KEY: "",
    TALENT_SETTINGS_MASTER_KEY: "x".repeat(40), TALENT_INTAKE_ENABLED: "false",
    LEADS_DIR: path.join(tmp, "leads"), ADMIN_DB_PATH: path.join(tmp, "admin.sqlite"), TALENT_DB_PATH: path.join(tmp, "talent.sqlite"),
    SMTP_PASS: "", RATE_BURST_MAX: "1000", RATE_HOURLY_MAX: "1000", LLM_API_KEY: "",
  }, extraEnv);
  const child = spawn(process.execPath, ["server/server.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout.on("data", (d) => { log += d; });
  child.stderr.on("data", (d) => { log += d; });
  const url = "http://127.0.0.1:" + port;
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(url + "/health"); if (r.ok) break; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  return { url, tmp, log: () => log, stop: () => new Promise((r) => { child.once("exit", r); child.kill(); setTimeout(r, 3000); }) };
}

async function launch() {
  try { return await chromium.launch(); } catch (e) {
    const root = path.join(process.env.LOCALAPPDATA || "", "ms-playwright");
    const found = fs.existsSync(root) ? fs.readdirSync(root).filter((d) => d.startsWith("chromium_headless_shell-")).sort().reverse()
      .map((d) => path.join(root, d, "chrome-headless-shell-win64", "chrome-headless-shell.exe")).find((f) => fs.existsSync(f)) : null;
    if (!found) throw e;
    return chromium.launch({ executablePath: found });
  }
}

async function run() {
  const server = await startServer();
  const browser = await launch();
  const problems = [];
  const ok = (m) => console.log("ok:", m);
  const check = (cond, m) => { if (cond) ok(m); else { problems.push(m); console.log("FAIL:", m); } };
  try {
    for (const [name, email] of [["Asha Rao", "asha@example.test"], ["Ben Kurian", "ben@example.test"]]) {
      const fd = new FormData();
      fd.set("name", name); fd.set("email", email); fd.set("phone", "9876543210"); fd.set("role", "Data Engineer"); fd.set("experience", "4");
      const r = await fetch(server.url + "/api/apply", { method: "POST", body: fd });
      assert.equal(r.status, 200);
    }
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
    const failed = [];
    page.on("response", (r) => { if (r.url().includes("/api/") && r.status() >= 400) failed.push(r.status() + " " + new URL(r.url()).pathname); });
    page.on("console", (m) => { if (m.type() === "error") console.log("console error:", m.text()); });

    await page.goto(server.url + "/leads");
    await page.waitForSelector("#gkey", { state: "visible" });
    await page.fill("#gkey", "  " + KEY + "  "); // pasted with spaces, as people do
    await page.click("#gform button[type=submit]");
    await page.waitForSelector("#list .lead", { timeout: 5000 }).catch(() => {});
    check((await page.$$("#list .lead")).length === 2, "leads list shows the 2 saved leads after sign-in with the key");

    await page.click('.vw[data-view="settings"]');
    await page.waitForTimeout(800);
    const statusText = await page.textContent("#sysStatus");
    check(!/Cannot load/.test(statusText) && /Email sending/.test(statusText), "Settings system status loads");
    const aiText = await page.textContent("#viewSettings");
    check(!/separate talent key/i.test(aiText), "Settings does not ask for a separate talent key in leads-key mode");

    await page.click('.vw[data-view="talent"]');
    await page.waitForTimeout(800);
    const gateVisible = await page.isVisible("#t-gate-form").catch(() => false);
    check(!gateVisible, "Talent view does not show the key prompt in leads-key mode");

    await page.click('.vw[data-view="openings"]');
    await page.click("#addRole");
    await page.fill("#o-title", "Test Role For Key Mode");
    await page.click("#msave");
    await page.waitForTimeout(800);
    const merr = await page.textContent("#merr");
    check(!/Wrong access key/.test(merr), "adding a role works (no 'Wrong access key')");

    // A stale stored key must say so clearly and clear itself.
    await page.evaluate(() => sessionStorage.setItem("fsds_admin_key", "stale-key-from-an-older-run-0000"));
    await page.reload();
    await page.waitForTimeout(1200);
    const gerr = await page.textContent("#gerr").catch(() => "");
    const stored = await page.evaluate(() => sessionStorage.getItem("fsds_admin_key"));
    check(/rejected/i.test(gerr) && /sign in again/i.test(gerr), "stale key shows 'key rejected, sign in again'");
    check(!stored, "stale key is cleared from sessionStorage");
    console.log("failed API calls seen:", JSON.stringify(failed));
  } finally {
    await browser.close();
    await server.stop();
  }
  if (problems.length) { console.log("\nPROBLEMS:\n- " + problems.join("\n- ")); process.exitCode = 1; }
}

if (require.main === module) run().catch((e) => { console.error(e); process.exit(1); });
module.exports = { startServer, launch, KEY };
