"use strict";

// Browser check of the admin panel against a local test server with a stubbed Google.
// Run: node test/e2e/adminBrowserCheck.js   (saves screenshots to docs/screenshots/admin/)
const path = require("node:path");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { startStubServer } = require("./adminStubServer");

const OUT = path.resolve(__dirname, "../../docs/screenshots/admin");
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const server = await startStubServer({ port: 0 });
  // Use the bundled browser; if this machine has a different version cached, fall back to the newest cached one.
  let browser;
  try { browser = await chromium.launch(); } catch (e) {
    const root = path.join(process.env.LOCALAPPDATA || "", "ms-playwright");
    const found = fs.existsSync(root) ? fs.readdirSync(root).filter((d) => d.startsWith("chromium_headless_shell-")).sort().reverse()
      .map((d) => path.join(root, d, "chrome-headless-shell-win64", "chrome-headless-shell.exe")).find((f) => fs.existsSync(f)) : null;
    if (!found) throw e;
    browser = await chromium.launch({ executablePath: found });
  }
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
  const shot = (name) => page.screenshot({ path: path.join(OUT, name + ".png"), fullPage: true });
  const steps = [];
  const ok = (msg) => { steps.push("ok: " + msg); console.log("ok:", msg); };

  // A few leads so the lists are not empty (public careers form, no admin involved).
  for (const [name, email] of [["Asha Rao", "asha@example.test"], ["Ben Kurian", "ben@example.test"]]) {
    const fd = new FormData();
    fd.set("name", name); fd.set("email", email); fd.set("phone", "9876543210"); fd.set("role", "Data Engineer"); fd.set("experience", "4");
    const r = await fetch(server.url + "/api/apply", { method: "POST", body: fd });
    assert.equal(r.status, 200);
  }

  const visibleNav = async () => (await page.$$eval(".vw", (b) => b.filter((x) => x.offsetParent !== null).map((x) => x.textContent.replace(/\d+/g, "").trim())));
  async function signInAs(email, hd) {
    await page.goto(server.url + "/stub-google/as?email=" + encodeURIComponent(email) + (hd ? "&hd=" + encodeURIComponent(hd) : ""));
    await page.waitForSelector("#gate-google");
    await page.click("#gate-google");
  }
  async function signOut() {
    await page.click("#acct-btn");
    await page.click("#acct-signout");
    await page.waitForSelector("#gate-google");
  }

  // 1. Sign-in screen with Google
  await page.goto(server.url + "/leads");
  await page.waitForSelector("#gate-google");
  assert.equal(await page.isVisible("#gkey"), false);
  await shot("01-sign-in");
  await page.click("#gate-emergency");
  assert.equal(await page.isVisible("#gkey"), true);
  ok("sign-in screen offers Google and a small emergency key link that reveals the key box");

  // 2. Owner signs in
  await signInAs("owner@corp.example");
  await page.waitForSelector("#acct-btn");
  assert.deepEqual(await visibleNav(), ["Leads", "Careers", "Talent", "Integrations", "Settings"]);
  assert.match(await page.textContent("#acct-btn"), /owner@corp\.example/);
  await page.click("#acct-btn");
  assert.match(await page.textContent("#acct-menu"), /owner/i);
  await shot("02-owner-leads");
  ok("owner sees Leads, Careers, Talent, Integrations, Settings and the account menu shows email and role");

  // 3. Careers and Integrations
  await page.click('.vw[data-view="openings"]');
  await page.waitForSelector("#careersLeadsList .trow");
  assert.ok((await page.$$("#careersLeadsList .trow")).length >= 2);
  await shot("03-careers");
  await page.click('.vw[data-view="integrations"]');
  const cards = await page.$$eval("#viewIntegrations .card", (c) => c.map((x) => x.textContent));
  assert.equal(cards.length, 3);
  for (const t of cards) assert.match(t, /Not connected/);
  await shot("04-integrations");
  ok("Careers lists careers leads; Integrations shows three Not connected cards");

  // 4. Talent opens with no second key
  await page.click('.vw[data-view="talent"]');
  await page.waitForSelector("#t-body", { state: "visible" });
  assert.equal(await page.isVisible("#t-gate-form"), false);
  await shot("05-owner-talent");
  ok("Talent opens for a signed-in owner with no talent key prompt");

  // 5. Settings: add a recruiter, a viewer, and a domain
  await page.click('.vw[data-view="settings"]');
  await page.waitForSelector("#userList .trow");
  await page.fill("#u-email", "rec@corp.example");
  await page.selectOption("#u-role", "recruiter");
  await page.click('#userForm button[type="submit"]');
  await page.waitForFunction(() => document.querySelectorAll("#userList .trow").length === 2);
  await page.fill("#u-email", "view@corp.example");
  await page.selectOption("#u-role", "viewer");
  await page.click('#userForm button[type="submit"]');
  await page.waitForFunction(() => document.querySelectorAll("#userList .trow").length === 3);
  await page.fill("#d-domain", "partner.example");
  await page.click('#domainForm button[type="submit"]');
  await page.waitForSelector("#domainList .trow");
  assert.equal(await page.isVisible("#t-ai-panel"), true);
  assert.match(await page.textContent("#sysStatus"), /Google sign-in\s*On/);
  assert.match(await page.textContent("#auditList"), /user_add/);
  await shot("06-owner-settings");
  ok("owner added a recruiter, a viewer and an allowed domain; AI settings, system status and activity show in Settings");
  await signOut();
  ok("owner signed out");

  // 6. Recruiter
  await signInAs("rec@corp.example");
  await page.waitForSelector("#acct-btn");
  assert.deepEqual(await visibleNav(), ["Leads", "Careers", "Talent"]);
  await page.click('.vw[data-view="talent"]');
  await page.waitForSelector("#t-body", { state: "visible" });
  await shot("07-recruiter-talent");
  const direct = await page.evaluate(() => fetch("/api/admin/users").then((r) => r.status));
  assert.equal(direct, 403);
  ok("recruiter sees only Leads, Careers, Talent; the server refuses the users list");
  await signOut();

  // 7. Viewer
  await signInAs("view@corp.example");
  await page.waitForSelector("#acct-btn");
  assert.deepEqual(await visibleNav(), ["Leads", "Careers"]);
  const viewerTalent = await page.evaluate(() => fetch("/api/admin/talent/candidates").then((r) => r.status));
  assert.equal(viewerTalent, 403);
  await shot("08-viewer-leads");
  ok("viewer sees only Leads and Careers; the server refuses Talent");
  await signOut();

  // 8. Owner switches the recruiter off; the recruiter is refused next time
  await signInAs("owner@corp.example");
  await page.waitForSelector("#acct-btn");
  await page.click('.vw[data-view="settings"]');
  await page.waitForSelector("#userList .trow");
  const recRow = page.locator("#userList .trow", { hasText: "rec@corp.example" });
  await recRow.getByRole("button", { name: "Switch off" }).click();
  await page.waitForFunction(() => /Switch on/.test(document.querySelector("#userList").textContent));
  await shot("09-user-switched-off");
  await signOut();
  await signInAs("rec@corp.example");
  await page.waitForSelector("#gerr");
  await page.waitForFunction(() => /not successful/.test(document.getElementById("gerr").textContent));
  assert.equal(await page.isVisible("#acct-btn"), false);
  await shot("10-recruiter-refused");
  ok("a switched-off user is refused with one neutral message");

  // 9. Owner removes the allowed domain
  await signInAs("owner@corp.example");
  await page.waitForSelector("#acct-btn");
  await page.click('.vw[data-view="settings"]');
  await page.waitForSelector("#domainList .trow");
  const rm = page.locator("#domainList .trow", { hasText: "partner.example" }).getByRole("button", { name: "Remove" });
  await rm.click();
  await rm.click();
  await page.waitForFunction(() => !/partner\.example/.test(document.getElementById("domainList").textContent));
  await shot("11-domain-removed");
  ok("allowed domain added and removed");
  await signOut();
  await shot("12-signed-out");
  ok("owner signed out; session ended");

  // 10. Emergency key still opens the panel
  await page.goto(server.url + "/leads");
  await page.click("#gate-emergency");
  await page.fill("#gkey", server.emergencyKey);
  await page.click('#gform button[type="submit"]');
  await page.waitForSelector("#acct-btn");
  assert.match(await page.textContent("#acct-btn"), /Emergency key/);
  assert.deepEqual(await visibleNav(), ["Leads", "Careers", "Talent", "Integrations", "Settings"]);
  await shot("13-emergency-key");
  ok("emergency key still signs in as owner");

  await browser.close();
  await server.close();
  console.log("\nAll browser checks passed (" + steps.length + " steps). Screenshots: docs/screenshots/admin/");
})().catch((e) => { console.error("BROWSER CHECK FAILED:", e && e.message); process.exit(1); });
