"use strict";

// Phase 2.4: false skill matches in the rule-based extractor. Made-up text only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { extractCandidateProfile } = require("../../server/talent/extraction/profileExtractor");
const taxonomy = require("../../server/talent/taxonomy/skills.json");
const { validateTaxonomy } = require("../../server/talent/taxonomy/taxonomyValidator");

const names = (text) => extractCandidateProfile(text).skills.map((s) => s.skill);
const has = (text, skill) => names(text).includes(skill);

test("taxonomy still validates, version is bumped, and the excluded skills were not added", () => {
  assert.equal(validateTaxonomy(taxonomy).ok, true);
  assert.equal(taxonomy.version, "1.1.3");
  const all = taxonomy.skills.flatMap((s) => [s.name, ...(s.aliases || [])]).map((x) => x.toLowerCase());
  for (const banned of ["data cloud", "marketing cloud next", "soap api"]) assert.ok(!all.includes(banned), banned);
});

test("MCP no longer means Marketing Cloud Personalization; the full name still does", () => {
  assert.ok(!has("Skills\nMCP, Model Context Protocol (MCP) servers", "Marketing Cloud Personalization"));
  assert.ok(has("Skills\nMarketing Cloud Personalization, Interaction Studio", "Marketing Cloud Personalization"));
});

test("short tokens do not match inside Node.js, Vue.js and similar", () => {
  const found = names("Skills\nNode.js, Vue.js, Express.js");
  assert.ok(!found.includes("JavaScript"), "JS inside Node.js: " + found.join(","));
  assert.ok(found.includes("Node.js"));
  assert.ok(!has("Experience\nBuilt services on Node.js and Next.js for two years.", "JavaScript"));
});

test("short tokens need their written form: Pam the name is not PAM, TS and JS still count", () => {
  assert.ok(!has("Pam Smith\nSummary\nrn and dl are initials, ts is a time stamp, js a file", "Privileged Access Management"));
  const found = names("Experience\nBuilt apps with TS and JS on AWS.");
  for (const s of ["TypeScript", "JavaScript", "Amazon Web Services"]) assert.ok(found.includes(s), s);
  const rn = names("Skills\nRN, DL, PAM");
  for (const s of ["React Native", "Deep Learning", "Privileged Access Management"]) assert.ok(rn.includes(s), s);
});

test("everyday words react, spark, azure, sass, apex, node are not skills in a sentence", () => {
  const prose = "Experience\nWe react quickly to incidents. We spark ideas. The sky was azure. We reached the apex of the funnel. Each node in the tree was checked. We sass nobody.";
  const found = names(prose);
  for (const s of ["React", "Apache Spark", "Microsoft Azure", "Apex", "Node.js", "CSS"]) assert.ok(!found.includes(s), s + " in " + found.join(","));
});

test("the same words are skills in a Skills list, even in lower case", () => {
  const found = names("Skills\nreact, spark, azure, sass, node");
  for (const s of ["React", "Apache Spark", "Microsoft Azure", "CSS", "Node.js"]) assert.ok(found.includes(s), s);
});

test("capitalised English words in Experience are not skills: Spring, Excel, Swift, Express, R&D, Go", () => {
  const prose = [
    "Experience",
    "Spring of 2019 I joined the team.",
    "Excel in leading small teams.",
    "Swift response to incidents.",
    "Express interest in new roles.",
    "Worked in R&D for 3 years.",
    "Go to market planning with sales.",
  ].join("\n");
  const found = names(prose);
  for (const s of ["Spring Framework", "Excel", "Swift", "Express", "R", "Go"]) assert.ok(!found.includes(s), s + " in " + found.join(","));
});

test("the same words still count when they read like technology", () => {
  const text = [
    "Experience",
    "Built services using Spring Boot and Express.js.",
    "Analysis in Excel with pivot tables.",
    "Swift developer for iOS apps.",
    "Data analysis in R and Go.",
  ].join("\n");
  const found = names(text);
  for (const s of ["Spring Framework", "Express", "Excel", "Swift", "R", "Go"]) assert.ok(found.includes(s), s + " missing from " + found.join(","));
});

test("plain phrases Fraud Detection and Model Training are not matched in running text, but are in Skills", () => {
  const prose = "Experience\nWorked on fraud detection rules and model training schedules for the bank.";
  const found = names(prose);
  assert.ok(!found.includes("Fraud Detection"));
  assert.ok(!found.includes("Model Training"));
  const listed = names("Skills\nfraud detection, model training");
  assert.ok(listed.includes("Fraud Detection") && listed.includes("Model Training"));
});
