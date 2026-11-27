"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { validateAndFilterReply } = require("../../server/talent/ai/schema");

const resume = [
  "Skills: Apex, SOQL, SOSL, Git.",
  "Led a team and trained 25 support agents on the new screens.",
  "Wrote Apex triggers and Flows for a sales and service implementation.",
  "Built OmniScripts and Vlocity quote flows, plus Lightning Web Components.",
].join(" ");
const reply = (skills) => JSON.stringify({ skills, learningOnlySkills: [], statedYears: null, jobs: [], flags: [] });

test("a quote that exists in the resume but does not name the skill is not proof", () => {
  const r = validateAndFilterReply(reply([
    { name: "Service Cloud", evidence: "trained 25 support agents on the new screens", inProject: true },
    { name: "Sales Cloud", evidence: "for a sales and service implementation", inProject: true },
    { name: "SQL", evidence: "SOQL", inProject: false },
    { name: "JavaScript", evidence: "Apex", inProject: false },
  ]), resume);
  assert.deepEqual(r.profile.skills, []);
  assert.equal(r.unsupportedSkills.length, 4);
});

test("a quote that names the skill, its alternate name or a plural is kept", () => {
  const r = validateAndFilterReply(reply([
    { name: "Vlocity", evidence: "Vlocity quote flows", inProject: true },
    { name: "OmniScript", evidence: "Built OmniScripts", inProject: true },
    { name: "Lightning Web Components", evidence: "Lightning Web Components", inProject: true },
    { name: "SOQL", evidence: "SOQL", inProject: false },
  ]), resume);
  const names = r.profile.skills.map((s) => s.skill).sort();
  assert.deepEqual(names, ["Lightning Web Components", "OmniScript", "SOQL", "Salesforce Vlocity"]);
});
