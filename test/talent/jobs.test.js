"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { DatabaseSync } = require("node:sqlite");

const { generateJobDrafts, parseMinExperience, toJobRequirementProfile, runDraftCli } = require("../../scripts/talent-jobs-draft");
const { importJobRequirements, validateProfileSkillsAgainstTaxonomy, runImportCli, FORBIDDEN_DUPLICATE_FIELDS } = require("../../scripts/talent-jobs-import");
const { formatJobTable } = require("../../scripts/talent-jobs-list");
const { validateJobRequirementProfile } = require("../../server/talent/schemas/jobRequirementProfileSchema");
const { SqliteTalentRepository } = require("../../server/talent/repository/sqliteTalentRepository");
const { InMemoryTalentRepository } = require("../../server/talent/repository/inMemoryTalentRepository");
const { runMigrations } = require("../../server/talent/db/migrator");
const taxonomy = require("../../server/talent/taxonomy/skills.json");

const silentLogger = { log: () => {}, error: () => {}, warn: () => {} };

test("Draft generator on fixture: must-have vs nice-to-have, null years, unknown skills", () => {
  const fixtureOpenings = [
    {
      id: "python-lead",
      title: "Python Backend Lead",
      experience: "5+ years",
      locations: ["Bangalore"],
      category: "backend",
      summary: "Leading backend services.\nRequirements:\n- Must have Python and SQL\n- PostgreSQL experience required\nNice to have: Docker and Redis.",
      skills: ["Python", "SQL", "Docker"],
    },
    {
      id: "frontend-dev",
      title: "Frontend Developer",
      // unstated experience
      locations: [],
      category: "web",
      summary: "Working with React and TypeScript.",
      skills: ["React"],
    },
    {
      id: "unsupported-tech",
      title: "Embedded Systems Developer",
      experience: "3 years",
      category: "embedded",
      summary: "Developing firmware.",
      skills: ["CustomFrameworkXYZ", "Python"],
    },
  ];

  const { profiles, unknownSkills } = generateJobDrafts(fixtureOpenings, { taxonomy });

  assert.equal(profiles.length, 3);

  // 1. Python Lead: must-have vs nice-to-have split
  const pyLead = profiles.find((p) => p.id === "python-lead");
  assert.ok(pyLead);
  assert.equal(pyLead.minExperienceYears, 5);
  assert.equal(pyLead.location, undefined); // location removed from profile (uses locations array)
  assert.deepEqual(pyLead.locations, ["Bangalore"]);
  assert.equal(pyLead.domain, "backend");
  assert.equal(pyLead.confirmed, false);
  assert.equal(pyLead.status, "draft");

  // Python, SQL, PostgreSQL are under Requirements -> mustHave
  assert.ok(pyLead.mustHaveSkills.includes("Python"));
  assert.ok(pyLead.mustHaveSkills.includes("SQL"));
  assert.ok(pyLead.mustHaveSkills.includes("PostgreSQL"));

  // Docker and Redis are under Nice to have -> niceToHave
  assert.ok(pyLead.niceToHaveSkills.includes("Docker"));
  assert.ok(pyLead.niceToHaveSkills.includes("Redis"));
  // Must-have skills are not duplicated in nice-to-have
  assert.ok(!pyLead.niceToHaveSkills.includes("Python"));

  // 2. Frontend Dev: null years when unstated
  const feDev = profiles.find((p) => p.id === "frontend-dev");
  assert.ok(feDev);
  assert.equal(feDev.minExperienceYears, null);
  assert.deepEqual(feDev.locations, []);
  assert.equal(feDev.confirmed, false);
  assert.ok(feDev.niceToHaveSkills.includes("React"));

  // 3. Unknown skills reported
  const customSkill = unknownSkills.find((u) => u.skill === "CustomFrameworkXYZ");
  assert.ok(customSkill, "CustomFrameworkXYZ should be reported as an unknown skill");
  assert.equal(customSkill.openingId, "unsupported-tech");
});

test("Schema validator accepts generated draft profiles", () => {
  const fixture = [
    {
      id: "sec-eng",
      title: "Security Engineer",
      experience: "7 to 10 years",
      locations: ["Hyderabad"],
      category: "security",
      summary: "Required: Okta, CyberArk.\nOptional: AWS.",
      skills: ["Okta", "CyberArk"],
    },
  ];

  const { profiles } = generateJobDrafts(fixture, { taxonomy });
  const profile = profiles[0];

  const val = validateJobRequirementProfile(toJobRequirementProfile(profile));
  assert.equal(val.ok, true, `Validation failed: ${val.errors && val.errors.join("; ")}`);
  assert.equal(profile.id, "sec-eng");
  assert.equal(profile.minExperienceYears, 7);
});

test("Import skips unconfirmed entries and imports confirmed as active (open)", () => {
  const repo = new InMemoryTalentRepository();

  const profiles = [
    {
      id: "job-active",
      title: "Active Data Engineer",
      confirmed: true,
      domain: "data-ai",
      mustHaveSkills: ["Python", "SQL"],
      niceToHaveSkills: ["Machine Learning"],
      minExperienceYears: 3,
    },
    {
      id: "job-draft",
      title: "Draft Salesforce Dev",
      confirmed: false,
      domain: "salesforce",
      mustHaveSkills: ["Apex"],
      minExperienceYears: 2,
    },
  ];

  const summary = importJobRequirements(profiles, repo, { taxonomy, logger: silentLogger });

  assert.equal(summary.total, 2);
  assert.equal(summary.confirmed, 1);
  assert.equal(summary.skippedUnconfirmed, 1);
  assert.equal(summary.created, 1);

  // Active job exists with status "open"
  const activeJob = repo.getJobById("job-active");
  assert.ok(activeJob);
  assert.equal(activeJob.title, "Active Data Engineer");
  assert.equal(activeJob.status, "open");
  assert.deepEqual(activeJob.mandatorySkills, ["Python", "SQL"]);
  assert.deepEqual(activeJob.preferredSkills, ["Machine Learning"]);
  assert.equal(activeJob.minimumExperience, 3);

  // Unconfirmed job was skipped and not stored
  const draftJob = repo.getJobById("job-draft");
  assert.equal(draftJob, null);
});

test("Import rejects unknown skill with clear error naming opening and skill", () => {
  const repo = new InMemoryTalentRepository();

  const invalidProfile = [
    {
      id: "job-corrupt-skill",
      title: "Cloud Architect",
      confirmed: true,
      mustHaveSkills: ["Amazon Web Services", "NonExistentFakeCloudTool404"],
      minExperienceYears: 5,
    },
  ];

  assert.throws(
    () => {
      importJobRequirements(invalidProfile, repo, { taxonomy });
    },
    (err) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /Taxonomy validation error/);
      assert.match(err.message, /NonExistentFakeCloudTool404/);
      assert.match(err.message, /job-corrupt-skill/);
      return true;
    }
  );
});

test("Import is idempotent: running twice changes nothing", () => {
  const repo = new InMemoryTalentRepository();

  const profiles = [
    {
      id: "job-idempotent",
      title: "Fullstack Engineer",
      confirmed: true,
      domain: "web",
      mustHaveSkills: ["React", "Node.js"],
      niceToHaveSkills: ["PostgreSQL"],
      minExperienceYears: 4,
    },
  ];

  // Run 1: created
  const res1 = importJobRequirements(profiles, repo, { taxonomy, logger: silentLogger });
  assert.equal(res1.created, 1);
  assert.equal(res1.unchanged, 0);
  assert.equal(res1.updated, 0);

  // Run 2: unchanged
  const res2 = importJobRequirements(profiles, repo, { taxonomy, logger: silentLogger });
  assert.equal(res2.created, 0);
  assert.equal(res2.unchanged, 1);
  assert.equal(res2.updated, 0);

  const job = repo.getJobById("job-idempotent");
  assert.ok(job);
  assert.equal(job.title, "Fullstack Engineer");
});

test("--dry-run writes nothing to database", () => {
  const repo = new InMemoryTalentRepository();

  const profiles = [
    {
      id: "job-dry-test",
      title: "DevOps Engineer",
      confirmed: true,
      domain: "cloud",
      mustHaveSkills: ["Docker", "Kubernetes"],
      minExperienceYears: 3,
    },
  ];

  const summary = importJobRequirements(profiles, repo, { taxonomy, dryRun: true, logger: silentLogger });

  assert.equal(summary.wouldCreate, 1);
  assert.equal(summary.created, 0);

  const found = repo.getJobById("job-dry-test");
  assert.equal(found, null);
  assert.equal(repo.listJobs().length, 0);
});

test("List prints a known fixture in compact table format", () => {
  const knownFixture = [
    {
      id: "j-101",
      title: "IAM Consultant",
      status: "open",
      mustHaveSkills: ["SailPoint IdentityIQ", "Okta"],
      niceToHaveSkills: ["CyberArk"],
      minExperienceYears: 6,
      domain: "security",
      confirmed: true,
    },
    {
      id: "j-102",
      title: "Data Analyst",
      status: "draft",
      mustHaveSkills: ["SQL"],
      niceToHaveSkills: ["Power BI", "Tableau"],
      minExperienceYears: null,
      domain: "data-ai",
      confirmed: false,
    },
  ];

  const rows = formatJobTable(knownFixture);
  assert.equal(rows.length, 2);

  const r1 = rows[0];
  assert.equal(r1.ID, "j-101");
  assert.equal(r1.Title, "IAM Consultant");
  assert.equal(r1.Status, "open");
  assert.equal(r1["Must-Have Skills"], "SailPoint IdentityIQ, Okta");
  assert.equal(r1["Nice-To-Have Skills"], "CyberArk");
  assert.equal(r1["Min Years"], "6");
  assert.equal(r1.Domain, "security");
  assert.equal(r1["Confirmed / Draft"], "confirmed");

  const r2 = rows[1];
  assert.equal(r2.ID, "j-102");
  assert.equal(r2.Status, "draft");
  assert.equal(r2["Min Years"], "-");
  assert.equal(r2["Confirmed / Draft"], "draft");
});

test("Integration with SqliteTalentRepository: creates audit log on update with field names only", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  runMigrations(db);

  const repo = new SqliteTalentRepository(db);

  const profiles = [
    {
      id: "job-sqlite-audit",
      title: "Lead Architect",
      confirmed: true,
      domain: "cloud",
      mustHaveSkills: ["Amazon Web Services"],
      niceToHaveSkills: ["Docker"],
      minExperienceYears: 8,
    },
  ];

  // 1. Initial import
  importJobRequirements(profiles, repo, { taxonomy, logger: silentLogger });
  const job = repo.getJobById("job-sqlite-audit");
  assert.ok(job);
  assert.equal(job.title, "Lead Architect");

  // 2. Modified requirements update
  const updatedProfiles = [
    {
      id: "job-sqlite-audit",
      title: "Principal Architect",
      confirmed: true,
      domain: "cloud",
      mustHaveSkills: ["Amazon Web Services", "Kubernetes"],
      niceToHaveSkills: ["Docker"],
      minExperienceYears: 10,
    },
  ];

  const resUpdate = importJobRequirements(updatedProfiles, repo, { taxonomy, logger: silentLogger });
  assert.equal(resUpdate.updated, 1);

  const updatedJob = repo.getJobById("job-sqlite-audit");
  assert.equal(updatedJob.title, "Principal Architect");
  assert.equal(updatedJob.minimumExperience, 10);

  // Check audit log: must contain field names only
  const auditLogs = repo.listAuditEntries({ entityType: "Job", entityId: "job-sqlite-audit" });
  assert.ok(auditLogs.length >= 2, "Should have create and update audit records");

  const updateAudit = auditLogs.find((a) => a.action === "update");
  assert.ok(updateAudit);
  assert.ok(updateAudit.changes.fields);
  assert.ok(Array.isArray(updateAudit.changes.fields));
  // Confirm personal values or raw text are not in changes
  assert.ok(updateAudit.changes.fields.includes("title"));
  assert.ok(updateAudit.changes.fields.includes("mandatorySkills"));
  assert.ok(updateAudit.changes.fields.includes("minimumExperience"));

  db.close();
});

test("Draft script refuses to overwrite without --force and succeeds with it", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-jobs-draft-force-"));
  try {
    const openingsPath = path.join(tmpDir, "openings.json");
    const outPath = path.join(tmpDir, "job-requirements.draft.json");

    fs.writeFileSync(
      openingsPath,
      JSON.stringify({
        openings: [
          {
            id: "tmp-job",
            title: "Test Job",
            category: "cloud",
            skills: ["Docker"],
          },
        ],
      })
    );

    // 1. Initial generation succeeds
    const res1 = runDraftCli({ openingsPath, outPath, force: false });
    assert.equal(res1.ok, true);
    assert.ok(fs.existsSync(outPath));

    // 2. Second generation without --force fails and refuses to overwrite
    const res2 = runDraftCli({ openingsPath, outPath, force: false });
    assert.equal(res2.ok, false);
    assert.equal(res2.error, "destination file exists (use --force)");

    // 3. Third generation with --force succeeds
    const res3 = runDraftCli({ openingsPath, outPath, force: true });
    assert.equal(res3.ok, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Import refuses to create database without --create-db", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-import-refuse-db-"));
  try {
    const reqPath = path.join(tmpDir, "job-requirements.json");
    const nonExistentDb = path.join(tmpDir, "not-yet-created.sqlite");

    fs.writeFileSync(
      reqPath,
      JSON.stringify([
        {
          id: "job-refuse-db",
          title: "Database Admin",
          confirmed: true,
          mustHaveSkills: ["PostgreSQL"],
        },
      ])
    );

    // Without --create-db: prints notice and does not create database file
    const res = runImportCli({ filePath: reqPath, dbPath: nonExistentDb, createDb: false });
    assert.equal(res.ok, true);
    assert.equal(res.databaseExists, false);
    assert.equal(fs.existsSync(nonExistentDb), false, "Database file must NOT be created");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Import with missing input file gives clear message and returns error", () => {
  const missingPath = path.join(os.tmpdir(), "non-existent-job-requirements-404.json");
  const res = runImportCli({ filePath: missingPath });
  assert.equal(res.ok, false);
  assert.equal(res.error, "requirements file missing");
});

test("Import rejects removed duplicate field names (jobId, mandatorySkills, minimumExperience, etc.)", () => {
  const repo = new InMemoryTalentRepository();

  for (const forbiddenField of FORBIDDEN_DUPLICATE_FIELDS) {
    const entryWithDuplicate = {
      id: "job-duplicate-test",
      title: "Test Job",
      confirmed: true,
      mustHaveSkills: ["Python"],
      [forbiddenField]: "some-value",
    };

    assert.throws(
      () => {
        importJobRequirements([entryWithDuplicate], repo, { taxonomy, logger: silentLogger });
      },
      (err) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /file contains removed duplicate field/);
        assert.match(err.message, new RegExp(forbiddenField));
        return true;
      },
      `Should reject entry containing forbidden duplicate field "${forbiddenField}"`
    );
  }
});

