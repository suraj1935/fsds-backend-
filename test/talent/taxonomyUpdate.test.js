"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const { extractCandidateProfile } = require("../../server/talent/extraction/profileExtractor");
const { validateTaxonomy } = require("../../server/talent/taxonomy/taxonomyValidator");
const { getDefaultTaxonomy } = require("../../server/talent/extraction/processResumeProfile");

test("Taxonomy Update - Validator verifies version 1.1.1 with no alias or name collisions", () => {
  const taxonomy = getDefaultTaxonomy();
  assert.equal(taxonomy.version, "1.1.1");
  assert.equal(taxonomy.status, "draft for owner review");

  const val = validateTaxonomy(taxonomy);
  assert.equal(val.ok, true, `Validation failed: ${(val.errors || []).join("; ")}`);
  assert.equal(val.skillsCount, 107);
  assert.equal(val.categoriesCount, 9);
});

test("Taxonomy Update - Detects new and updated IAM skills and aliases", () => {
  const resumeText = `
TECHNICAL SKILLS
- Omada, Omada Identity Suite
- PAM (Privileged Access Management)
- IGA (Identity Governance and Administration)
- CIAM (Customer Identity and Access Management)
- SSO, Single Sign-On
- MFA, Multi-Factor Authentication, 2FA
- SCIM
- OIDC, OpenID Connect
- Microsoft Entra ID, Entra, Azure AD
- Okta, Okta Workforce Identity
- SailPoint IdentityIQ, IdentityIQ, IIQ
- SailPoint IdentityNow, IdentityNow
- CyberArk, CyberArk PAS
`;

  const profile = extractCandidateProfile(resumeText);
  const skills = profile.skills.map((s) => s.skill);

  assert.ok(skills.includes("Omada"), "Must detect Omada");
  assert.ok(skills.includes("Privileged Access Management"), "Must detect PAM / Privileged Access Management");
  assert.ok(skills.includes("Identity Governance and Administration"), "Must detect IGA / Identity Governance and Administration");
  assert.ok(skills.includes("Customer Identity and Access Management"), "Must detect CIAM");
  assert.ok(skills.includes("Single Sign-On"), "Must detect SSO");
  assert.ok(skills.includes("Multi-Factor Authentication"), "Must detect MFA / 2FA");
  assert.ok(skills.includes("SCIM"), "Must detect SCIM");
  assert.ok(skills.includes("OpenID Connect"), "Must detect OIDC / OpenID Connect");
  assert.ok(skills.includes("Microsoft Entra ID"), "Must detect Microsoft Entra ID via Entra or Azure AD");
  assert.ok(skills.includes("Okta"), "Must detect Okta via Okta Workforce Identity");
  assert.ok(skills.includes("SailPoint IdentityIQ"), "Must detect SailPoint IdentityIQ via IdentityIQ / IIQ");
  assert.ok(skills.includes("SailPoint IdentityNow"), "Must detect SailPoint IdentityNow via IdentityNow");
  assert.ok(skills.includes("CyberArk"), "Must detect CyberArk via CyberArk PAS");
});

test("Taxonomy Update - Detects individual short snippets for each IAM skill and alias", () => {
  // Test each snippet independently
  const cases = [
    { text: "SKILLS: Omada Identity Suite deployment", expected: "Omada" },
    { text: "SKILLS: Hands-on PAM architecture", expected: "Privileged Access Management" },
    { text: "SKILLS: Enterprise IGA implementation", expected: "Identity Governance and Administration" },
    { text: "SKILLS: CIAM consumer portal integration", expected: "Customer Identity and Access Management" },
    { text: "SKILLS: Configured SAML and SSO for employees", expected: "Single Sign-On" },
    { text: "SKILLS: Enforced MFA and 2FA policies", expected: "Multi-Factor Authentication" },
    { text: "SKILLS: SCIM user provisioning connectors", expected: "SCIM" },
    { text: "SKILLS: Implemented OIDC authentication tokens", expected: "OpenID Connect" },
    { text: "SKILLS: Azure AD and Entra administrator", expected: "Microsoft Entra ID" },
    { text: "SKILLS: Deployed Okta Workforce Identity cloud", expected: "Okta" },
    { text: "SKILLS: Configured IIQ lifecycle events", expected: "SailPoint IdentityIQ" },
    { text: "SKILLS: IdentityNow SaaS provisioning", expected: "SailPoint IdentityNow" },
    { text: "SKILLS: Deployed CyberArk PAS infrastructure", expected: "CyberArk" },
  ];

  for (const c of cases) {
    const prof = extractCandidateProfile(c.text);
    const names = prof.skills.map((s) => s.skill);
    assert.ok(names.includes(c.expected), `Expected "${c.expected}" in "${c.text}", got: ${names.join(", ")}`);
  }
});

test("Taxonomy Update - Detects Spring Framework and its aliases (Spring, Spring Boot, Spring MVC)", () => {
  const snippet1 = extractCandidateProfile("SKILLS\nSpring Framework, Java");
  assert.ok(snippet1.skills.some((s) => s.skill === "Spring Framework"));

  const snippet2 = extractCandidateProfile("SKILLS\nSpring Boot microservices");
  assert.ok(snippet2.skills.some((s) => s.skill === "Spring Framework"));

  const snippet3 = extractCandidateProfile("SKILLS\nSpring MVC web applications");
  assert.ok(snippet3.skills.some((s) => s.skill === "Spring Framework"));

  const snippet4 = extractCandidateProfile("SKILLS\nSpring, Hibernate");
  assert.ok(snippet4.skills.some((s) => s.skill === "Spring Framework"));
});

test("Taxonomy Update - Detects common hiring team skills (Deep Learning, LLM, Power BI, Tableau, Jira, Agile)", () => {
  const resumeText = `
TECHNICAL SKILLS
- Deep Learning, DL models
- Large Language Models, LLM fine-tuning, LLMs
- Power BI, PowerBI reporting
- Tableau dashboards
- Atlassian Jira issue tracking
- Agile Methodology, Scrum ceremonies
`;

  const profile = extractCandidateProfile(resumeText);
  const skills = profile.skills.map((s) => s.skill);

  assert.ok(skills.includes("Deep Learning"), "Must detect Deep Learning");
  assert.ok(skills.includes("Large Language Models"), "Must detect Large Language Models / LLM");
  assert.ok(skills.includes("Power BI"), "Must detect Power BI / PowerBI");
  assert.ok(skills.includes("Tableau"), "Must detect Tableau");
  assert.ok(skills.includes("Jira"), "Must detect Jira");
  assert.ok(skills.includes("Agile"), "Must detect Agile / Scrum");
});

test("Taxonomy Update - Short aliases do NOT match inside other English words (word boundary enforcement)", () => {
  const resumeText = `
SUMMARY
Experienced with Spam filtering techniques, ligament biomechanics,
scissors and lessons learned, circumface measurement, oblique angles,
and entrance security at the central concentrate office.
`;

  const profile = extractCandidateProfile(resumeText);
  const skills = profile.skills.map((s) => s.skill);

  assert.ok(!skills.includes("Privileged Access Management"), "Spam must not match PAM");
  assert.ok(!skills.includes("Identity Governance and Administration"), "Ligament must not match IGA");
  assert.ok(!skills.includes("Single Sign-On"), "Lessons must not match SSO");
  assert.ok(!skills.includes("Multi-Factor Authentication"), "Circumface must not match MFA");
  assert.ok(!skills.includes("SailPoint IdentityIQ"), "Oblique must not match IIQ");
  assert.ok(!skills.includes("Microsoft Entra ID"), "Entrance and concentrate must not match Entra");
});

test("Taxonomy Update - Spring behavior in seasonal prose vs exact-case in skills", () => {
  // Lowercase "spring" in seasonal sentence must NOT match Spring Framework
  const seasonalText = `
SUMMARY
We joined the department in the spring of 2022 to enjoy the pleasant spring weather.
`;
  const seasonalProf = extractCandidateProfile(seasonalText);
  assert.ok(
    !seasonalProf.skills.some((s) => s.skill === "Spring Framework"),
    "Lowercase 'spring' in seasonal sentence must NOT match Spring Framework"
  );

  // Exact-case "Spring" inside a SKILLS section DOES match Spring Framework
  const techText = `
SKILLS
Java, Spring, Hibernate
`;
  const techProf = extractCandidateProfile(techText);
  assert.ok(
    techProf.skills.some((s) => s.skill === "Spring Framework"),
    "Exact-case 'Spring' inside SKILLS section matches Spring Framework"
  );
});

test("Taxonomy Update - Detects SailPoint skill and preserves IdentityIQ and IdentityNow", () => {
  // 1. Resume saying only "SailPoint" or "Sailpoint" detects "SailPoint"
  const sailPointOnlyText = `
SKILLS
SailPoint, Okta, CyberArk
`;
  const p1 = extractCandidateProfile(sailPointOnlyText);
  const s1 = p1.skills.map((s) => s.skill);
  assert.ok(s1.includes("SailPoint"), "Resume with 'SailPoint' detects SailPoint");
  assert.ok(!s1.includes("SailPoint IdentityIQ"), "'SailPoint' alone must NOT detect IdentityIQ");
  assert.ok(!s1.includes("SailPoint IdentityNow"), "'SailPoint' alone must NOT detect IdentityNow");

  const aliasSailpointText = `
EXPERIENCE
Worked as a Sailpoint Developer delivering IAM solutions.
`;
  const p2 = extractCandidateProfile(aliasSailpointText);
  const s2 = p2.skills.map((s) => s.skill);
  assert.ok(s2.includes("SailPoint"), "Resume with alias 'Sailpoint' detects SailPoint");

  // 2. Resume saying "SailPoint IdentityIQ" still resolves IdentityIQ
  const iiqText = `
SKILLS
SailPoint IdentityIQ, Okta
`;
  const p3 = extractCandidateProfile(iiqText);
  const s3 = p3.skills.map((s) => s.skill);
  assert.ok(s3.includes("SailPoint IdentityIQ"), "'SailPoint IdentityIQ' resolves IdentityIQ");

  // 3. Resume saying "SailPoint IdentityNow" still resolves IdentityNow
  const idnText = `
SKILLS
SailPoint IdentityNow, Ping Identity
`;
  const p4 = extractCandidateProfile(idnText);
  const s4 = p4.skills.map((s) => s.skill);
  assert.ok(s4.includes("SailPoint IdentityNow"), "'SailPoint IdentityNow' resolves IdentityNow");
});

