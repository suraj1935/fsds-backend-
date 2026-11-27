"use strict";

// Demo report labels (banner, answer key, next steps) and per-action messages in the Talent view.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const { renderDemoHtml } = require("../../scripts/talent-demo");

const ROOT = path.resolve(__dirname, "../..");
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));

const basePayload = { jobTabs: [], secondLook: [], devEval: null, evalMissing: ["recruiter ratings file (labels)", "split file"] };
const bannerOf = (html) => /<div class="banner">([\s\S]*?)<\/div>/.exec(html)[1];
const titleOf = (html) => /<title>([\s\S]*?)<\/title>/.exec(html)[1];

test("Demo report - synthetic data: title and banner say made-up resumes and never the word real", () => {
  const html = renderDemoHtml(basePayload, { realLocal: false });
  assert.equal(bannerOf(html), "Made-up resumes, for testing the system.");
  assert.equal(/real/i.test(bannerOf(html)), false);
  assert.equal(/real/i.test(titleOf(html)), false);
  assert.match(titleOf(html), /Made-up/);
});

test("Demo report - only a real-resume run says real resumes", () => {
  const html = renderDemoHtml(basePayload, { realLocal: true });
  assert.match(bannerOf(html), /^Real resumes, anonymised/);
  assert.match(titleOf(html), /Real Resumes/);
});

test("Demo report - missing labels: one plain sentence names what is missing and how to supply it; no empty table", () => {
  const html = renderDemoHtml(basePayload, { realLocal: false });
  const m = /<p class="note" id="answer-key-missing">([\s\S]*?)<\/p>/.exec(html);
  assert.ok(m, "missing-labels sentence must be present");
  assert.match(m[1], /recruiter ratings file \(labels\) and split file were not found/);
  assert.match(m[1], /--labels/);
  assert.match(m[1], /--split/);
  assert.equal(html.includes('<table class="eval-table">'), false, "empty table must be hidden");
  assert.equal(html.includes("Dev evaluation data not found."), false);

  const one = renderDemoHtml({ ...basePayload, evalMissing: ["split file"] }, {});
  assert.match(one, /split file was not found/);
});

test("Demo report - with labels the answer-key table is kept and the sentence is gone", () => {
  const html = renderDemoHtml({ ...basePayload, devEval: [{ name: "Baseline", ndcg5: "0.900", p5: "0.800" }], evalMissing: [] }, {});
  assert.ok(html.includes('<table class="eval-table">'));
  assert.ok(html.includes("<strong>Baseline</strong>"));
  assert.equal(html.includes('id="answer-key-missing"'), false);
});

test("Demo report - What comes next matches the current plan", () => {
  const html = renderDemoHtml(basePayload, {});
  const list = /<ol class="next-list">([\s\S]*?)<\/ol>/.exec(html)[1];
  for (const phrase of [
    "Real resumes and recruiter ratings from the owner",
    "must-have skills for each role",
    "data retention and hosted AI",
    "Google sign-in and per-person access",
    "Applicant feedback on the careers page (switched off until approved)",
  ]) assert.ok(list.includes(phrase), phrase);
  assert.equal(/local only/i.test(list), false);
  assert.equal(/admin panel/i.test(list), false);
});

// ---------- Talent view: per-action messages ----------
function makeNode(registry) {
  const listeners = {};
  const node = {
    style: {}, children: [], textContent: "", value: "", hidden: false, disabled: false, id: "", className: "", parentNode: null, attrs: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    appendChild(c) { c.parentNode = node; node.children.push(c); return c; },
    insertBefore(c, ref) {
      c.parentNode = node;
      const i = ref ? node.children.indexOf(ref) : -1;
      if (i < 0) node.children.push(c); else node.children.splice(i, 0, c);
      return c;
    },
    removeChild(c) { const i = node.children.indexOf(c); if (i >= 0) node.children.splice(i, 1); c.parentNode = null; return c; },
    get firstChild() { return node.children[0]; },
    get nextSibling() {
      if (!node.parentNode) return null;
      const sib = node.parentNode.children;
      return sib[sib.indexOf(node) + 1] || null;
    },
    addEventListener(t, fn) { (listeners[t] = listeners[t] || []).push(fn); },
    fire(t, ev) { (listeners[t] || []).forEach((fn) => fn(ev || { preventDefault() {} })); },
    setAttribute(k, v) { node.attrs[k] = v; }, getAttribute(k) { return node.attrs[k]; },
    focus() {}, remove() {}, click() {},
    querySelector: () => null,
    querySelectorAll(sel) {
      const cls = sel.startsWith(".") ? sel.slice(1) : null;
      const out = [];
      (function walk(n) {
        for (const c of (n.children || [])) {
          if (cls && String(c.className).split(/\s+/).includes(cls)) out.push(c);
          walk(c);
        }
      })(node);
      return out;
    },
  };
  registry.push(node);
  return node;
}

function makeDoc(extra) {
  const registry = [];
  const byId = Object.assign({}, extra);
  return {
    registry,
    createElement: () => makeNode(registry),
    createTextNode: (t) => ({ textContent: t }),
    getElementById(id) { return byId[id] || registry.find((n) => n.id === id) || (byId[id] = makeNode(registry)); },
    querySelectorAll: (sel) => (extra.__all && extra.__all[sel]) || [],
    addEventListener() {},
  };
}

const findButton = (doc, text) => doc.registry.find((n) => n.textContent === text);
const allMsgs = (container) => container.querySelectorAll(".t-action-msg");

async function openTalent({ matchStatus = 500, matchError = "Match failed (test)." } = {}) {
  const src = fs.readFileSync(path.join(ROOT, "public", "talent-ui.js"), "utf8");
  const vwBtn = makeNode([]);
  vwBtn.attrs["data-view"] = "talent";
  const container = makeNode([]);
  const doc = makeDoc({ viewTalent: container, __all: { ".vw": [vwBtn] } });
  const store = new Map([["fsds_admin_key", "leads-key-value-for-test-1234"]]);
  const sessionStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const json = (status, body) => Promise.resolve({ status, ok: status < 400, json: async () => body });
  const fetchStub = (url, opt) => {
    const u = String(url);
    const method = (opt && opt.method) || "GET";
    if (u.endsWith("/talent/status")) return json(200, { ok: true, ready: true, talentAdminEnabled: true, authMode: "leads_key", leadsKeyAccepted: true });
    if (u.endsWith("/talent/settings/test-connection")) return json(200, { ok: true, latencyMs: 42 });
    if (u.endsWith("/talent/settings")) return json(200, { settings: {} });
    if (u.endsWith("/talent/candidates")) return json(200, { candidates: [{ id: "c1", pseudonym: "Candidate c1", skillsCount: 3, experienceYears: 4, resumeStatus: "Completed" }] });
    if (u.includes("/match")) return json(matchStatus, { error: matchError });
    if (method === "DELETE") return json(500, { error: "Erase failed (test)." });
    if (u.endsWith("/api/openings")) return json(200, { openings: [{ id: "job1", title: "Data Engineer" }] });
    return json(200, { entries: [] });
  };
  vm.runInNewContext(src, { document: doc, window: {}, sessionStorage, fetch: fetchStub, console, setTimeout, Promise, FormData: class { append() {} } });
  vwBtn.fire("click");
  await tick(80);
  return { doc, container };
}

test("Talent view - an action error shows next to its own button, and the next action clears it", async () => {
  const { doc, container } = await openTalent();
  const matchBtn = findButton(doc, "Match");
  const eraseBtn = findButton(doc, "Erase");
  assert.ok(matchBtn && eraseBtn, "candidate row buttons exist");

  // Match with no job selected: message sits right after the Match button.
  doc.getElementById("t-job-select").value = "";
  matchBtn.fire("click");
  let msgs = allMsgs(container);
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0].textContent, "Please select a job first.");
  assert.equal(msgs[0].parentNode, matchBtn.parentNode);
  assert.equal(matchBtn.nextSibling, msgs[0]);

  // Starting upload (no file chosen) clears the stale match message and shows only its own message.
  doc.getElementById("t-upload-file").files = [];
  doc.getElementById("t-upload-form").fire("submit");
  assert.equal(allMsgs(container).length, 0, "stale match error cleared when upload starts");
  assert.equal(doc.getElementById("t-upload-err").textContent, "Please choose a PDF, DOCX, or DOC file.");

  // A real match failure appears next to Match; then starting Erase clears it.
  doc.getElementById("t-job-select").value = "job1";
  matchBtn.fire("click");
  await tick();
  msgs = allMsgs(container);
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0].textContent, "Match failed (test).");
  assert.equal(matchBtn.nextSibling, msgs[0]);
  assert.equal(doc.getElementById("t-upload-err").textContent, "", "upload message cleared when match starts");

  eraseBtn.fire("click"); // opens the confirmation box
  doc.getElementById("t-confirm-yes").fire("click");
  await tick();
  msgs = allMsgs(container);
  assert.equal(msgs.length, 1, "only the erase message remains");
  assert.equal(msgs[0].textContent, "Erase failed (test).");
  assert.equal(eraseBtn.nextSibling, msgs[0]);
});

test("Talent view - reloading the view clears old action messages", async () => {
  const { doc, container } = await openTalent();
  doc.getElementById("t-job-select").value = "";
  findButton(doc, "Match").fire("click");
  assert.equal(allMsgs(container).length, 1);
  // Switching back to Talent reloads it.
  const nav = doc.querySelectorAll(".vw")[0];
  nav.fire("click");
  await tick(80);
  assert.equal(allMsgs(container).length, 0);
  assert.equal(doc.getElementById("t-cand-err").textContent, "");
});

test("Talent view - the AI connection test result is shown in Settings, never in the Candidates area", async () => {
  const { doc, container } = await openTalent();
  doc.getElementById("t-cand-err").textContent = "";
  findButton(doc, "Test connection").fire("click");
  await tick();
  assert.match(doc.getElementById("t-set-msg").textContent, /Connected \(42 ms\)/);
  assert.equal(doc.getElementById("t-cand-err").textContent, "");
  assert.equal(allMsgs(container).length, 0);
});

test("Talent view - action messages are written with textContent (no HTML sinks)", () => {
  const src = fs.readFileSync(path.join(ROOT, "public", "talent-ui.js"), "utf8");
  for (const sink of ["innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "eval("]) assert.equal(src.includes(sink), false, sink);
});
