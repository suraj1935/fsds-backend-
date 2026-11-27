"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { main, rulesScores, CASES } = require("../../scripts/talent-ai-fit-check");

function fakeFetch(overall) {
  return async () => {
    const data = { choices: [{ message: { content: JSON.stringify({ mustHaveShown: [], missingSkills: [], skillsFit: 50, roleFit: 50, experienceFit: 50, overall, reason: "ok" }) }, finish_reason: "stop" }], usage: {} };
    return { status: 200, ok: true, headers: { get: () => "application/json" }, text: async () => JSON.stringify(data), json: async () => data };
  };
}

test("rules scores for the six made-up cases stay put and rank the right candidate first", () => {
  const r = rulesScores();
  assert.equal(Object.keys(r).length, CASES.length);
  assert.ok(r["ananya-vlocity"] > 85 && r["ananya-vlocity"] > r["vikram-vlocity"]);
  assert.ok(r["vikram-pardot"] > 85 && r["vikram-pardot"] > r["ananya-pardot"]);
  assert.ok(r["rohan-vlocity"] < 20);
});

test("fit check prints a table and never prints the key", async () => {
  const lines = [];
  const code = await main({ LLM_BASE_URL: "https://integrate.api.nvidia.com/v1", LLM_API_KEY: "nvapi-secret-xyz" }, ["--runs=1"], fakeFetch(60), (l) => lines.push(l));
  assert.equal(code, 0);
  const out = lines.join("\n");
  assert.match(out, /ananya-vlocity/);
  assert.match(out, /Largest gap/);
  assert.ok(!out.includes("nvapi-secret-xyz"));
});

test("fit check reports a missing key without crashing", async () => {
  const lines = [];
  const code = await main({}, [], fakeFetch(60), (l) => lines.push(l));
  assert.equal(code, 1);
});
