"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");

const {
  extractCandidateProfile,
  extractExperienceYears,
  extractExperienceFromDates,
  parseResumeSections,
} = require("../../server/talent/extraction/profileExtractor");
const { scoreCandidateMatch } = require("../../server/talent/matching/candidateMatcher");

test("Fix 8g - Item 2: Years phrases extracted accurately across variations", () => {
  // 1. Role, N years
  const t1 = "John Doe\nPrincipal Java developer, 5 years.\nCore Java and Spring specialist.";
  assert.equal(extractExperienceYears(t1), 5);

  // 2. N years in the field
  const t2 = "Executive Summary\nTechnical director with 18 years in the field guiding enterprise cloud migrations.";
  assert.equal(extractExperienceYears(t2), 18);

  // 3. N+ years on Technology
  const t3 = "Cloud engineer with 4+ years on AWS and Kubernetes platforms.";
  assert.equal(extractExperienceYears(t3), 4);

  // 4. with N years in Domain
  const t4 = "Lead IAM Consultant with 10 years in enterprise cybersecurity and access governance.";
  assert.equal(extractExperienceYears(t4), 10);

  // 5. Existing forms preserved
  const t5 = "Senior Full Stack Engineer with 7+ years of experience developing React and Node.js solutions.";
  assert.equal(extractExperienceYears(t5), 7);
});

test("Fix 8g - Item 3: Years from employment date ranges when total is unstated", () => {
  // Fresh mock resume text with no explicit experience statement
  const resumeText = `
Alex Mercer
alex.mock@testdomain.org | +91 91234 56789

EXPERIENCE
Software Engineer, Alpha Corp
Jan 2019 - Dec 2021
Developed distributed backend microservices in Go and Python.

Senior Software Engineer, Beta Systems
Jan 2022 - Jun 2024
Led database performance tuning and caching architecture with Redis.

EDUCATION
B.Tech in Information Technology, 2014 - 2018
`;

  const sections = parseResumeSections(resumeText);
  const stated = extractExperienceYears(resumeText);
  assert.equal(stated, null, "Should not find any explicit stated total years");

  const datesExp = extractExperienceFromDates(resumeText, sections);
  // Alpha Corp: Jan 2019 - Dec 2021 = 36 months (3.0 yrs)
  // Beta Systems: Jan 2022 - Jun 2024 = 30 months (2.5 yrs)
  // Total: 5.5 years
  assert.ok(datesExp !== null);
  assert.ok(Math.abs(datesExp - 5.5) <= 0.2, `Expected ~5.5 years, got ${datesExp}`);

  const profile = extractCandidateProfile(resumeText);
  assert.equal(profile.experienceSource, "from dates");
  assert.ok(Math.abs(profile.experience - 5.5) <= 0.2);
  assert.equal(profile.experienceDiscrepancy, null);
});

test("Fix 8g - Item 3: Overlapping date ranges are merged correctly", () => {
  const resumeText = `
WORK EXPERIENCE
Consultant, Firm A
Mar 2020 - Dec 2022
Built data pipelines using Spark and SQL.

Concurrent Advisor, Firm B
Jan 2022 - Present
Advised on cloud data warehouse migrations.
`;

  const sections = parseResumeSections(resumeText);
  const datesExp = extractExperienceFromDates(resumeText, sections);
  // Mar 2020 to Late 2026 (Present) ~ 6.7 years
  assert.ok(datesExp !== null);
  assert.ok(datesExp >= 6.0, `Expected merged range >= 6 years, got ${datesExp}`);
});

test("Fix 8g - Item 3: Stated experience vs dates discrepancy (> 2 years) surfaces concern without changing score", () => {
  const resumeText = `
Jane Doe
jane.mock@testdomain.org | +91 98765 43210
SUMMARY
Accomplished Engineer with 8 years of experience in enterprise systems.

WORK EXPERIENCE
Software Developer, Tech Corp
Jun 2022 - Dec 2024
Built web services with Node.js and SQL.
`;

  const profile = extractCandidateProfile(resumeText);
  // Stated: 8 years
  // Dates: Jun 2022 - Dec 2024 = 2.5 years
  // Diff: ~5.5 years (> 2 years)
  assert.equal(profile.experience, 8);
  assert.equal(profile.experienceSource, "stated");
  assert.ok(profile.experienceDiscrepancy !== null);
  assert.equal(profile.experienceDiscrepancy.stated, 8);

  // Score against a job requiring 6 years
  const jobReq = {
    id: "job-test-01",
    title: "Senior Developer",
    minExperienceYears: 6,
    mustHaveSkills: ["SQL"],
    niceToHaveSkills: ["Node.js"],
  };

  const candidate = { id: "cand-01", experienceYears: null };
  const candidateSkills = [
    { skill: "SQL", levelOfEvidence: "shown_in_project", sourceLocation: "Experience" },
    { skill: "Node.js", levelOfEvidence: "shown_in_project", sourceLocation: "Experience" },
  ];

  const match = scoreCandidateMatch({
    candidate,
    candidateSkills,
    candidateProfile: profile,
    jobRequirement: jobReq,
    textSimilarity: 0.5,
  });

  // Stated experience 8 >= 6, so experienceScore must be 100
  assert.equal(match.experienceResult.score, 100);
  assert.equal(match.experienceResult.status, "met");

  // Must surface the discrepancy concern naming both numbers
  const discConcern = match.concerns.find((c) => c.includes("Experience discrepancy"));
  assert.ok(discConcern, "Discrepancy concern should be present");
  assert.ok(discConcern.includes("8"), "Concern should name stated 8 years");
  assert.ok(discConcern.includes(String(profile.experienceDiscrepancy.fromDates)), "Concern should name date total");
});

test("Fix 8g - Item 4: Section awareness - skills in learning sections are excluded from active skills and flagged", () => {
  const resumeText = `
Taylor Swift
taylor.mock@testdomain.org | +91 97777 88888

TECHNICAL SKILLS
Languages: Python, SQL
Databases: PostgreSQL

WORK EXPERIENCE
Data Engineer, Acme Analytics
Jan 2021 - Present
Engineered automated ETL pipelines in Python and SQL.

CURRENTLY LEARNING
Docker containerization fundamentals
Kubernetes cluster management
Enrolled in AWS Certified Solutions Architect course

SUMMARY
Data Engineer with 4 years of experience in data modeling and SQL. Looking to learn cloud operations.
`;

  const profile = extractCandidateProfile(resumeText);
  const activeSkillNames = profile.skills.map((s) => s.skill);
  const learningSkillNames = profile.learningSkills.map((s) => s.skill);

  // Active skills should contain Python, SQL, PostgreSQL
  assert.ok(activeSkillNames.includes("Python"));
  assert.ok(activeSkillNames.includes("SQL"));
  assert.ok(activeSkillNames.includes("PostgreSQL"));

  // Active skills must NOT contain Docker or Kubernetes
  assert.ok(!activeSkillNames.includes("Docker"), "Docker must be excluded from active skills");
  assert.ok(!activeSkillNames.includes("Kubernetes"), "Kubernetes must be excluded from active skills");

  // Learning skills must contain Docker and Kubernetes
  assert.ok(learningSkillNames.includes("Docker"), "Docker must be recorded in learningSkills");
  assert.ok(learningSkillNames.includes("Kubernetes"), "Kubernetes must be recorded in learningSkills");

  // Score candidate against a DevOps job requiring Docker and Kubernetes
  const devopsJob = {
    id: "job-devops-01",
    title: "DevOps Engineer",
    minExperienceYears: 3,
    mustHaveSkills: ["Docker", "Kubernetes"],
    niceToHaveSkills: ["Python"],
  };

  const match = scoreCandidateMatch({
    candidate: { id: "cand-taylor" },
    candidateSkills: profile.skills,
    candidateProfile: profile,
    jobRequirement: devopsJob,
    textSimilarity: 0.3,
  });

  // Candidate has 0 of 2 must-haves
  assert.equal(match.scoreBreakdown.mustHaveScore, 0);
  assert.deepEqual(match.missingMust.sort(), ["Docker", "Kubernetes"].sort());

  // Learning only concern must be surfaced
  const learnConcern = match.concerns.find((c) => c.includes("Skills in learning/study sections only (not counted)"));
  assert.ok(learnConcern, "Learning only concern should be present");
  assert.ok(learnConcern.includes("Docker"));
  assert.ok(learnConcern.includes("Kubernetes"));
});

test("Fix 8g - Item 5: High skill count concern (> 40 skills)", () => {
  // Generate 42 unique fake skills
  const skillsList = [];
  for (let i = 1; i <= 42; i++) {
    skillsList.push({
      skill: `Skill_${i}`,
      levelOfEvidence: "shown_in_project",
      sourceLocation: "Experience",
    });
  }

  const jobReq = {
    id: "job-general",
    title: "General Engineer",
    minExperienceYears: 2,
    mustHaveSkills: ["Skill_1"],
    niceToHaveSkills: ["Skill_2"],
  };

  const match = scoreCandidateMatch({
    candidate: { id: "cand-42", experienceYears: 5 },
    candidateSkills: skillsList,
    candidateProfile: { experience: 5 },
    jobRequirement: jobReq,
    textSimilarity: 0.8,
  });

  const highConcern = match.concerns.find((c) => c.includes("Unusually high skill count"));
  assert.ok(highConcern, "High skill count concern should trigger for >40 skills");
  assert.ok(highConcern.includes("42 skills detected"));
  // Score should be valid and unaffected
  assert.ok(match.overallScore > 0);
});

test("Fix 8g - Item 5: High skill count concern (>= 15 skills with >= 80% lacking project evidence)", () => {
  // 16 skills: 2 shown_in_project (12.5%), 14 mentioned in skills list only (87.5% >= 80%)
  const skillsList = [];
  for (let i = 1; i <= 2; i++) {
    skillsList.push({
      skill: `Skill_${i}`,
      levelOfEvidence: "shown_in_project",
      sourceLocation: "Experience",
    });
  }
  for (let i = 3; i <= 16; i++) {
    skillsList.push({
      skill: `Skill_${i}`,
      levelOfEvidence: "mentioned",
      sourceLocation: "Skills",
    });
  }

  const jobReq = {
    id: "job-general",
    title: "General Engineer",
    minExperienceYears: 2,
    mustHaveSkills: ["Skill_1"],
    niceToHaveSkills: ["Skill_3"],
  };

  const match = scoreCandidateMatch({
    candidate: { id: "cand-low-evidence", experienceYears: 5 },
    candidateSkills: skillsList,
    candidateProfile: { experience: 5 },
    jobRequirement: jobReq,
    textSimilarity: 0.8,
  });

  const evidenceConcern = match.concerns.find((c) => c.includes("High skill count with low evidence"));
  assert.ok(evidenceConcern, "Low evidence concern should trigger for >=15 skills with >=80% non-project");
  assert.ok(evidenceConcern.includes("14 of 16 skills"));
});

test("Fix 8g - Item 6: ml/train_compare.py model isolation and --publish-model behavior", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "train-compare-isolation-"));
  const dummyCsv = path.join(tmpDir, "dummy_synthetic_dataset.csv");

  // Minimal valid synthetic dataset matching required schema
  const csvContent = [
    "candidate_id,job_id,split,fold,fit,must_coverage,must_missing_count,nice_coverage,nice_missing_count,ambiguous_skill_count,text_similarity,skills_detected_count,certification_match_count,candidate_years,job_min_years,experience_gap_years,experience_status,baseline_score,skill_only_score,rater_count",
    "c1,j1,dev,0,3,1.0,0,0.8,1,0,0.75,8,1,5.0,3.0,2.0,met,85.0,80.0,1",
    "c2,j1,dev,0,1,0.5,2,0.4,3,0,0.40,4,0,2.0,3.0,-1.0,below,45.0,40.0,1",
    "c3,j1,dev,1,2,0.8,1,0.6,2,0,0.60,6,0,3.0,3.0,0.0,met,70.0,65.0,1",
    "c4,j1,dev,1,0,0.0,4,0.1,5,0,0.10,2,0,1.0,3.0,-2.0,below,20.0,15.0,1",
    "c5,j2,dev,2,3,1.0,0,1.0,0,0,0.90,10,2,8.0,5.0,3.0,met,95.0,90.0,1",
    "c6,j2,dev,2,1,0.4,3,0.3,4,0,0.35,3,0,4.0,5.0,-1.0,below,40.0,35.0,1",
    "c7,j2,dev,3,2,0.7,1,0.5,2,0,0.55,5,0,5.0,5.0,0.0,met,65.0,60.0,1",
    "c8,j2,dev,3,0,0.2,4,0.0,5,0,0.15,1,0,2.0,5.0,-3.0,below,25.0,20.0,1",
    "c9,j1,dev,4,2,0.6,2,0.7,2,0,0.58,6,1,4.0,3.0,1.0,met,68.0,62.0,1",
    "c10,j2,dev,4,1,0.5,2,0.2,4,0,0.45,4,0,3.0,5.0,-2.0,below,42.0,38.0,1",
  ].join("\n");
  fs.writeFileSync(dummyCsv, csvContent, "utf8");

  const runOutDir = path.join(tmpDir, "run_out");
  const prodModelPath = path.join(__dirname, "../../ml/models/model-1.json");
  const initialContent = fs.existsSync(prodModelPath) ? fs.readFileSync(prodModelPath, "utf8") : null;
  const initialMtime = fs.existsSync(prodModelPath) ? fs.statSync(prodModelPath).mtimeMs : null;

  try {
    // Run python ml/train_compare.py WITHOUT --publish-model
    const pyExe = path.join(__dirname, "../../ml/.venv/Scripts/python.exe");
    const scriptPath = path.join(__dirname, "../../ml/train_compare.py");

    const procNoPublish = spawnSync(pyExe, [scriptPath, "--data", dummyCsv, "--out", runOutDir, "--seed", "42"], {
      encoding: "utf8",
    });

    assert.equal(procNoPublish.status, 0, `Process failed: ${procNoPublish.stderr}`);
    assert.ok(fs.existsSync(path.join(runOutDir, "model-1.json")), "Run directory must have model-1.json");

    // Production model ml/models/model-1.json must NOT have been modified
    if (initialMtime !== null) {
      const afterMtime = fs.statSync(prodModelPath).mtimeMs;
      assert.equal(afterMtime, initialMtime, "Production ml/models/model-1.json must not be modified without --publish-model");
    }

    // Run WITH --publish-model and verify prominent warning for synthetic/rehearsal data
    const runOutDir2 = path.join(tmpDir, "run_out_publish");
    const procPublish = spawnSync(pyExe, [scriptPath, "--data", dummyCsv, "--out", runOutDir2, "--seed", "42", "--publish-model"], {
      encoding: "utf8",
    });

    assert.equal(procPublish.status, 0, `Process failed: ${procPublish.stderr}`);
    assert.ok(
      procPublish.stdout.includes("PROMINENT WARNING: PUBLISHING REHEARSAL / SYNTHETIC MODEL TO PRODUCTION"),
      "Prominent rehearsal warning must be printed when --publish-model is used on synthetic data"
    );
  } finally {
    if (initialContent !== null) {
      fs.writeFileSync(prodModelPath, initialContent, "utf8");
    }
  }
});
