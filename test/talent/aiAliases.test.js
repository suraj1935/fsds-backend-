"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { validateAndFilterReply } = require("../../server/talent/ai/schema");

const resume = "Built OmniScripts and Vlocity quote flows. Skills: OmniStudio, Salesforce.";
const reply = (skills) => JSON.stringify({ skills, learningOnlySkills: [], statedYears: null, jobs: [], flags: [] });

test("AI skill names that are known aliases map to the canonical skill", () => {
  const r = validateAndFilterReply(reply([
    { name: "Vlocity", evidence: "Vlocity quote flows", inProject: true },
    { name: "OmniScripts", evidence: "Built OmniScripts", inProject: true },
    { name: "OmniStudio", evidence: "OmniStudio", inProject: false },
  ]), resume);
  const names = r.profile.skills.map((s) => s.skill).sort();
  assert.deepEqual(names, ["OmniScript", "Salesforce OmniStudio", "Salesforce Vlocity"]);
  assert.equal(r.droppedUnknownSkills.length, 0);
});

test("an alias still needs a word-for-word quote from the resume", () => {
  const r = validateAndFilterReply(reply([{ name: "Vlocity", evidence: "led the Vlocity migration at Acme", inProject: true }]), resume);
  assert.equal(r.profile.skills.length, 0);
  assert.equal(r.unsupportedSkills.length, 1);
});

test("a name that is not in the skill list is still dropped", () => {
  const r = validateAndFilterReply(reply([{ name: "Underwater Basket Weaving", evidence: "Skills: OmniStudio", inProject: false }]), resume);
  assert.equal(r.profile.skills.length, 0);
  assert.equal(r.droppedUnknownSkills.length, 1);
});
