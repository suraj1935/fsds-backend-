"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { extractCandidateProfile } = require("../../server/talent/extraction/profileExtractor");

test("Salesforce query and card skills are found as their own skills", () => {
  const text = [
    "TECHNICAL SKILLS",
    "- Salesforce, Apex, SOQL, SOSL",
    "- REST API, Jenkins",
    "- OmniScripts, FlexCards, Integration Procedures",
  ].join("\n");
  const skills = extractCandidateProfile(text).skills.map((s) => s.skill);
  for (const want of ["SOQL", "SOSL", "FlexCards", "REST API", "CI/CD", "OmniScript", "Integration Procedures"]) {
    assert.ok(skills.includes(want), `missing ${want}: ${skills.join(", ")}`);
  }
});

test("SOQL alone does not count as SQL", () => {
  const skills = extractCandidateProfile("TECHNICAL SKILLS\n- Salesforce, Apex, SOQL, SOSL").skills.map((s) => s.skill);
  assert.ok(skills.includes("SOQL"));
  assert.equal(skills.includes("SQL"), false);
});
