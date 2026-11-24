"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { DatabaseSync } = require("node:sqlite");

const {
  extractCandidateProfile,
  parseResumeSections,
  extractExperienceYears,
  extractEducation,
  extractCertifications,
} = require("../../server/talent/extraction/profileExtractor");
const { validateTaxonomy } = require("../../server/talent/taxonomy/taxonomyValidator");
const {
  processResumeProfile,
  getDefaultTaxonomy,
} = require("../../server/talent/extraction/processResumeProfile");
const { SqliteTalentRepository } = require("../../server/talent/repository/sqliteTalentRepository");
const { InMemoryTalentRepository } = require("../../server/talent/repository/inMemoryTalentRepository");
const { runMigrations } = require("../../server/talent/db/migrator");
const { runProfilePending } = require("../../scripts/talent-profile-pending");
const { runSkillGaps, extractSkillSectionTokens, buildKnownTermsSet } = require("../../scripts/talent-skill-gaps");

function createTestSqliteDb() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  runMigrations(db);
  return new SqliteTalentRepository(db);
}

// -------------------------------------------------------------------------
// 1. Taxonomy Validation Tests
// -------------------------------------------------------------------------
test("Taxonomy Validator - Validates server/talent/taxonomy/skills.json", () => {
  const taxonomy = getDefaultTaxonomy();
  assert.equal(taxonomy.version, "1.1.1");
  assert.equal(taxonomy.status, "draft for owner review");

  const validation = validateTaxonomy(taxonomy);
  assert.equal(validation.ok, true, `Taxonomy validation failed: ${(validation.errors || []).join("; ")}`);
  assert.ok(validation.skillsCount >= 80, `Expected at least 80 skills, got ${validation.skillsCount}`);
  assert.ok(validation.categoriesCount >= 5, `Expected at least 5 categories, got ${validation.categoriesCount}`);
  assert.ok(validation.certificationsCount >= 10, `Expected at least 10 certifications, got ${validation.certificationsCount}`);
});

test("Taxonomy Validator - Rejects duplicate aliases and missing names", () => {
  const badTaxonomy = {
    version: "1.0.0",
    status: "draft",
    certifications: [],
    skills: [
      { name: "Python", category: "Languages", ambiguous: false, aliases: ["py"] },
      { name: "PyScript", category: "Languages", ambiguous: false, aliases: ["py"] }, // duplicate alias
    ],
  };
  const val = validateTaxonomy(badTaxonomy);
  assert.equal(val.ok, false);
  assert.ok(val.errors.some((e) => e.includes('Duplicate skill alias "py"')));
});

test("Taxonomy Validator - Rejects duplicate skill names", () => {
  const dupTaxonomy = {
    version: "1.0.0",
    status: "draft",
    certifications: [],
    skills: [
      { name: "Docker", category: "Cloud", ambiguous: false, aliases: [] },
      { name: "docker", category: "Containers", ambiguous: false, aliases: [] }, // case-insensitive collision
    ],
  };
  const val = validateTaxonomy(dupTaxonomy);
  assert.equal(val.ok, false);
  assert.ok(val.errors.some((e) => e.includes('Duplicate canonical skill name "docker"')));
});

// -------------------------------------------------------------------------
// 2. Synthetic Resumes in 4 Styles
// -------------------------------------------------------------------------
test("Profile Extractor - Style 1: Structured Skills List Resume", () => {
  const resumeText = `
John Doe
Senior Software Engineer
SUMMARY
Passionate engineer with 6+ years of experience in enterprise backend systems.

SKILLS
Programming: Python, Java, C++, Node.js
Cloud & DevOps: AWS, Docker, Kubernetes
Databases: PostgreSQL, MongoDB

EXPERIENCE
Software Engineer at Acme Corp (2020 - Present)
- Developed microservices in Python and deployed on AWS.
- Managed Kubernetes clusters.

EDUCATION
B.Tech in Computer Science from XYZ University, 2018

CERTIFICATIONS
AWS Certified Solutions Architect
`;

  const profile = extractCandidateProfile(resumeText);
  assert.equal(profile.experience, 6);
  assert.deepEqual(profile.education, ["B.Tech"]);
  assert.ok(profile.certifications.includes("AWS Certified Solutions Architect"));

  const skillNames = profile.skills.map((s) => s.skill);
  assert.ok(skillNames.includes("Python"));
  assert.ok(skillNames.includes("Java"));
  assert.ok(skillNames.includes("C++"));
  assert.ok(skillNames.includes("Node.js"));
  assert.ok(skillNames.includes("Amazon Web Services"));
  assert.ok(skillNames.includes("Docker"));
  assert.ok(skillNames.includes("Kubernetes"));
  assert.ok(skillNames.includes("PostgreSQL"));

  // Check evidence ranking: Python & AWS were also in Experience -> shown_in_project
  const py = profile.skills.find((s) => s.skill === "Python");
  assert.equal(py.levelOfEvidence, "shown_in_project");
  assert.equal(py.sourceLocation, "Experience");

  // Java was only in Skills -> mentioned
  const jv = profile.skills.find((s) => s.skill === "Java");
  assert.equal(jv.levelOfEvidence, "mentioned");
  assert.equal(jv.sourceLocation, "Skills");
});

test("Profile Extractor - Style 2: Narrative / Paragraph Style Resume", () => {
  const resumeText = `
Experienced professional with over 8 years working as a Salesforce Technical Lead.
I specialize in Apex programming, Lightning Web Components, and Salesforce Sales Cloud integrations.
Throughout my career I have architected custom CRM workflows and integrated third-party REST APIs.
Holds a Bachelor of Technology degree and Salesforce Certified Administrator credential.
`;

  const profile = extractCandidateProfile(resumeText);
  assert.equal(profile.experience, 8);
  assert.deepEqual(profile.education, ["B.Tech"]);
  assert.ok(profile.certifications.includes("Salesforce Certified Administrator"));

  const skillNames = profile.skills.map((s) => s.skill);
  assert.ok(skillNames.includes("Salesforce"));
  assert.ok(skillNames.includes("Apex"));
  assert.ok(skillNames.includes("Lightning Web Components"));
  assert.ok(skillNames.includes("Sales Cloud"));
});

test("Profile Extractor - Style 3: Project-Based Resume", () => {
  const resumeText = `
Candidate Profile
Total 4 years of experience

PROJECTS
Project 1: Enterprise Identity Management System
Role: Lead IAM Consultant
Description: Implemented SailPoint IdentityIQ for user provisioning, role-based access control, and compliance.
Configured Azure AD connectors and SCIM integrations with Okta.
Technologies: SailPoint IdentityIQ, Okta, Microsoft Entra ID

Project 2: Data Lake Pipeline
Description: Built real-time ingestion pipeline using Apache Kafka, Apache Spark, and Snowflake.
Managed CI/CD deployment with Terraform on GCP.

EDUCATION
MCA (Master of Computer Applications)
`;

  const profile = extractCandidateProfile(resumeText);
  assert.equal(profile.experience, 4);
  assert.deepEqual(profile.education, ["MCA"]);

  const skillNames = profile.skills.map((s) => s.skill);
  assert.ok(skillNames.includes("SailPoint IdentityIQ"));
  assert.ok(skillNames.includes("Okta"));
  assert.ok(skillNames.includes("Microsoft Entra ID"));
  assert.ok(skillNames.includes("Apache Kafka"));
  assert.ok(skillNames.includes("Apache Spark"));
  assert.ok(skillNames.includes("Snowflake"));
  assert.ok(skillNames.includes("Terraform"));
  assert.ok(skillNames.includes("Google Cloud Platform"));

  // Check project-based evidence
  const sp = profile.skills.find((s) => s.skill === "SailPoint IdentityIQ");
  assert.equal(sp.levelOfEvidence, "shown_in_project");
  assert.equal(sp.sourceLocation, "Projects");
});

test("Profile Extractor - Style 4: Messy 2-Column / Non-Standard Resume", () => {
  const resumeText = `
PROFILE SUMMARY | TECHNICAL PROFICIENCIES
5+ yrs in Cyber Security | SailPoint IdentityIQ, Saviynt, CyberArk
IAM Architect | PingFederate, OAuth 2.0, SAML

PROFESSIONAL EXPERIENCE
IAM Specialist (2021-2024)
- Architected Saviynt IGA governance workflows
- Deployed CyberArk Enterprise Password Vault

ACADEMIC CREDENTIALS
B.E. in Electronics & Communication | CISSP Certified
`;

  const profile = extractCandidateProfile(resumeText);
  assert.equal(profile.experience, 5);
  assert.deepEqual(profile.education, ["BE"]);
  assert.ok(
    profile.certifications.includes("Certified Information Systems Security Professional") ||
    profile.certifications.includes("CISSP")
  );

  const skillNames = profile.skills.map((s) => s.skill);
  assert.ok(skillNames.includes("SailPoint IdentityIQ"));
  assert.ok(skillNames.includes("Saviynt"));
  assert.ok(skillNames.includes("CyberArk"));
  assert.ok(skillNames.includes("OAuth"));
  assert.ok(skillNames.includes("SAML"));
});

// -------------------------------------------------------------------------
// 3. Ambiguous Skills & Boundary Rules
// -------------------------------------------------------------------------
test("Profile Extractor - Ambiguous skills match exact case inside allowed sections only", () => {
  const resumeText = `
TECHNICAL SKILLS
Languages: C, R, Go, Java, Swift, Ruby, Rust, Scala
Frameworks: Spring, Express
Office Tools: Excel

WORK EXPERIENCE
We go to market every quarter and spring into action.
The express train was fast. We rust-proofed our servers.
Implemented high-throughput data processing in Go and Java.
`;

  const profile = extractCandidateProfile(resumeText);
  const skillNames = profile.skills.map((s) => s.skill);

  // All ambiguous skills listed with exact case in SKILLS section match
  assert.ok(skillNames.includes("C"));
  assert.ok(skillNames.includes("R"));
  assert.ok(skillNames.includes("Go"));
  assert.ok(skillNames.includes("Java"));
  assert.ok(skillNames.includes("Swift"));
  assert.ok(skillNames.includes("Ruby"));
  assert.ok(skillNames.includes("Rust"));
  assert.ok(skillNames.includes("Scala"));
  assert.ok(skillNames.includes("Spring Framework") || skillNames.includes("Spring"));
  assert.ok(skillNames.includes("Express"));
  assert.ok(skillNames.includes("Excel"));

  // Check Go in Experience: "We go to market" is lowercase "go", but "processing in Go" has exact case "Go"
  const goSkill = profile.skills.find((s) => s.skill === "Go");
  assert.equal(goSkill.levelOfEvidence, "shown_in_project");
});

test("Profile Extractor - Ambiguous terms do NOT match inside other words or lowercase prose", () => {
  const proseText = `
SUMMARY
We go to the market quickly and spring towards excellence.
Our developers write JavaScript all day and use express shipping.
The old iron bridge began to rust.
`;

  const profile = extractCandidateProfile(proseText);
  const skillNames = profile.skills.map((s) => s.skill);

  // None of these common English words should trigger ambiguous skill matches
  assert.ok(!skillNames.includes("Go"), "lowercase 'go' must not match Go");
  assert.ok(!skillNames.includes("Spring"), "lowercase 'spring' in prose must not match Spring");
  assert.ok(!skillNames.includes("Express"), "lowercase 'express' in prose must not match Express");
  assert.ok(!skillNames.includes("Rust"), "lowercase 'rust' in prose must not match Rust");
  assert.ok(!skillNames.includes("Java"), "'JavaScript' must not match Java");
});

// -------------------------------------------------------------------------
// 4. Symbols and Punctuation: C++, C#, .NET, Node.js
// -------------------------------------------------------------------------
test("Profile Extractor - Symbols and punctuation handled accurately", () => {
  const text = `
TECHNICAL SKILLS
Languages & Frameworks: C++, C#, .NET, ASP.NET, Node.js, Next.js, Vue.js, React

EXPERIENCE
Senior Engineer
- Built backend microservices in Node.js and C# with .NET Core.
- Maintained legacy C++ computational libraries.
`;

  const profile = extractCandidateProfile(text);
  const skillNames = profile.skills.map((s) => s.skill);

  assert.ok(skillNames.includes("C++"));
  assert.ok(skillNames.includes("C#"));
  assert.ok(skillNames.includes(".NET"));
  assert.ok(skillNames.includes("Node.js"));
  assert.ok(skillNames.includes("Next.js"));
  assert.ok(skillNames.includes("Vue.js"));
  assert.ok(skillNames.includes("React"));
});

// -------------------------------------------------------------------------
// 5. Aliases & Normalization
// -------------------------------------------------------------------------
test("Profile Extractor - Maps aliases to canonical skills", () => {
  const text = `
SKILLS
- IGA Governance (Identity Governance and Administration)
- Azure AD and Entra ID
- Postgres and K8s
- BigQuery and GCP
`;

  const profile = extractCandidateProfile(text);
  const skillNames = profile.skills.map((s) => s.skill);

  assert.ok(skillNames.includes("Identity Governance and Administration"));
  assert.ok(skillNames.includes("Microsoft Entra ID"));
  assert.ok(skillNames.includes("PostgreSQL"));
  assert.ok(skillNames.includes("Kubernetes"));
  assert.ok(skillNames.includes("Google Cloud Platform"));
});

// -------------------------------------------------------------------------
// 6. Experience Statements Extraction
// -------------------------------------------------------------------------
test("Profile Extractor - Explicit experience statements only", () => {
  assert.equal(extractExperienceYears("Over 10+ years of professional experience in software"), 10);
  assert.equal(extractExperienceYears("7 years of experience building data pipelines"), 7);
  assert.equal(extractExperienceYears("Having 3.5 yrs of experience"), 3.5);
  assert.equal(extractExperienceYears("35 years old candidate with passion"), null); // age is not experience
  assert.equal(extractExperienceYears("Worked from 2018 to 2024 at Acme Corp"), null); // dates are not calculated
  assert.equal(extractExperienceYears("No experience listed here"), null);
});

// -------------------------------------------------------------------------
// 7. Strict Privacy & Constraint Verification
// -------------------------------------------------------------------------
test("Profile Extractor - Profile JSON never contains name, email, phone, or links", () => {
  const text = `
John Smith
john.smith@example.com
+1-555-123-4567
https://github.com/johnsmith
San Francisco, CA
Senior Architect

SKILLS: Python, AWS, Docker
`;

  const profile = extractCandidateProfile(text);

  // profile object must only contain skills, experience, education, certifications
  assert.equal(profile.name, undefined);
  assert.equal(profile.email, undefined);
  assert.equal(profile.phone, undefined);
  assert.equal(profile.links, undefined);
  assert.equal(profile.location, undefined);
  assert.equal(profile.currentTitle, undefined);

  const jsonStr = JSON.stringify(profile);
  assert.ok(!jsonStr.includes("John Smith"));
  assert.ok(!jsonStr.includes("john.smith@example.com"));
  assert.ok(!jsonStr.includes("555-123-4567"));
  assert.ok(!jsonStr.includes("github.com/johnsmith"));
  assert.ok(!jsonStr.includes("San Francisco"));
});

// -------------------------------------------------------------------------
// 8. Status Transitions & History (Extracted -> Completed / Review Required)
// -------------------------------------------------------------------------
test("processResumeProfile - Transitions Extracted -> Completed when skills found", async () => {
  const repo = createTestSqliteDb();
  const cand = repo.createCandidate({ name: "Jane Smith", email: "jane@example.com" });
  const resume = repo.createResume({
    candidateId: cand.id,
    originalFilename: "resume.pdf",
    storagePath: "leads/resume.pdf",
    mimeType: "application/pdf",
    fileSizeBytes: 12000,
    sha256: "b".repeat(64),
    extractedText: "SKILLS: Python, Docker, Kubernetes\nExperience: 5 years",
    processingStatus: "Extracted",
  });

  const outcome = await processResumeProfile({
    repository: repo,
    resumeId: resume.id,
    actor: "test_processor",
  });

  assert.equal(outcome.status, "Completed");
  assert.equal(outcome.skillsFound, 3);
  assert.equal(outcome.reason, null);

  // Verify resume updated in DB
  const updatedResume = repo.getResumeById(resume.id);
  assert.equal(updatedResume.processingStatus, "Completed");
  const lastHistory = updatedResume.extractionHistory[updatedResume.extractionHistory.length - 1];
  assert.equal(lastHistory.from_status, "Extracted");
  assert.equal(lastHistory.to_status, "Completed");
  assert.equal(lastHistory.skills_found, 3);
  assert.equal(lastHistory.taxonomy_version, "1.1.1");
  assert.equal(lastHistory.extractor_version, "1.0.0");

  // Verify candidate profile saved in DB
  const prof = repo.getCandidateProfileByResumeId(resume.id);
  assert.ok(prof);
  assert.equal(prof.skillsFound, 3);
  assert.equal(prof.profileJson.skills.length, 3);

  // Candidate experience updated
  const updatedCand = repo.getCandidateById(cand.id);
  assert.equal(updatedCand.experienceYears, 5);
});

test("processResumeProfile - Transitions Extracted -> Review Required when no skills detected", async () => {
  const repo = createTestSqliteDb();
  const cand = repo.createCandidate({ name: "Bob Plain", email: "bob@example.com" });
  const resume = repo.createResume({
    candidateId: cand.id,
    originalFilename: "plain.pdf",
    storagePath: "leads/plain.pdf",
    mimeType: "application/pdf",
    fileSizeBytes: 10000,
    sha256: "c".repeat(64),
    extractedText: "This is a plain document without any technical terms or skills listed.",
    processingStatus: "Extracted",
  });

  const outcome = await processResumeProfile({
    repository: repo,
    resumeId: resume.id,
    actor: "test_processor",
  });

  assert.equal(outcome.status, "Review Required");
  assert.equal(outcome.skillsFound, 0);
  assert.equal(outcome.reason, "no skills detected");

  const updatedResume = repo.getResumeById(resume.id);
  assert.equal(updatedResume.processingStatus, "Review Required");
  const lastHistory = updatedResume.extractionHistory[updatedResume.extractionHistory.length - 1];
  assert.equal(lastHistory.from_status, "Extracted");
  assert.equal(lastHistory.to_status, "Review Required");
  assert.equal(lastHistory.reason, "no skills detected");
  assert.equal(lastHistory.skills_found, 0);
});

// -------------------------------------------------------------------------
// 9. CLI Scripts: talent-profile-pending & talent-skill-gaps
// -------------------------------------------------------------------------
test("CLI Scripts - talent-profile-pending exits cleanly when DB missing", async () => {
  const nonExistentDb = path.join(os.tmpdir(), "non_existent_talent_" + Date.now() + ".sqlite");
  const res = await runProfilePending({ dbPath: nonExistentDb });
  assert.equal(res.ok, true);
  assert.equal(res.databaseExists, false);
  assert.equal(fs.existsSync(nonExistentDb), false, "Must not create DB if none exists");
});

test("CLI Scripts - talent-profile-pending dry-run and real-run on SQLite DB", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-prof-cli-"));
  const tmpDbPath = path.join(tmpDir, "talent.sqlite");

  try {
    const rawDb = new DatabaseSync(tmpDbPath);
    rawDb.exec("PRAGMA journal_mode = WAL;");
    rawDb.exec("PRAGMA foreign_keys = ON;");
    runMigrations(rawDb);

    const repo = new SqliteTalentRepository(rawDb);
    const cand = repo.createCandidate({ name: "CLI Cand", email: "cli@example.com" });

    // 1 Extracted with skills
    repo.createResume({
      candidateId: cand.id,
      originalFilename: "with_skills.pdf",
      storagePath: "leads/with_skills.pdf",
      mimeType: "application/pdf",
      fileSizeBytes: 1000,
      sha256: "d".repeat(64),
      extractedText: "SKILLS: Python, AWS",
      processingStatus: "Extracted",
    });

    // 1 Extracted without skills
    repo.createResume({
      candidateId: cand.id,
      originalFilename: "without_skills.pdf",
      storagePath: "leads/without_skills.pdf",
      mimeType: "application/pdf",
      fileSizeBytes: 1000,
      sha256: "e".repeat(64),
      extractedText: "Just generic narrative with zero skills",
      processingStatus: "Extracted",
    });

    rawDb.close();

    // Dry Run
    const dryRes = await runProfilePending({ dbPath: tmpDbPath, dryRun: true });
    assert.equal(dryRes.ok, true);
    assert.equal(dryRes.total, 2);
    assert.equal(dryRes.dryRun, true);

    // Real Run
    const realRes = await runProfilePending({ dbPath: tmpDbPath, dryRun: false });
    assert.equal(realRes.ok, true);
    assert.equal(realRes.total, 2);
    assert.equal(realRes.completed, 1);
    assert.equal(realRes.reviewRequired, 1);
    assert.equal(realRes.failed, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("CLI Scripts - talent-skill-gaps exits cleanly when DB missing", async () => {
  const nonExistentDb = path.join(os.tmpdir(), "non_existent_talent_" + Date.now() + ".sqlite");
  const res = await runSkillGaps({ dbPath: nonExistentDb });
  assert.equal(res.ok, true);
  assert.equal(res.databaseExists, false);
  assert.deepEqual(res.gaps, []);
  assert.equal(fs.existsSync(nonExistentDb), false, "Must not create DB if none exists");
});

test("CLI Scripts - talent-skill-gaps scans Skills sections and counts unmapped tokens", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-gaps-cli-"));
  const tmpDbPath = path.join(tmpDir, "talent.sqlite");

  try {
    const rawDb = new DatabaseSync(tmpDbPath);
    rawDb.exec("PRAGMA journal_mode = WAL;");
    rawDb.exec("PRAGMA foreign_keys = ON;");
    runMigrations(rawDb);

    const repo = new SqliteTalentRepository(rawDb);
    const cand = repo.createCandidate({ name: "Gaps Cand", email: "gaps@example.com" });

    repo.createResume({
      candidateId: cand.id,
      originalFilename: "resume1.pdf",
      storagePath: "leads/resume1.pdf",
      mimeType: "application/pdf",
      fileSizeBytes: 1000,
      sha256: "f".repeat(64),
      extractedText: `
SKILLS
Python, NovelFrameworkX, AWS, ProprietaryToolY
`,
      processingStatus: "Extracted",
    });

    rawDb.close();

    const gapsRes = await runSkillGaps({ dbPath: tmpDbPath, top: 10 });
    assert.equal(gapsRes.ok, true);
    assert.equal(gapsRes.scannedCount, 1);
    const tokenNames = gapsRes.gaps.map((g) => g.token);
    assert.ok(tokenNames.includes("novelframeworkx"));
    assert.ok(tokenNames.includes("proprietarytooly"));
    assert.ok(!tokenNames.includes("python"), "Known taxonomy skill Python must be excluded");
    assert.ok(!tokenNames.includes("aws"), "Known taxonomy skill AWS must be excluded");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
