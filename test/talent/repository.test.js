const test = require("node:test");
const assert = require("node:assert/strict");

const { openDatabase } = require("../../server/talent/db/connection");
const { runMigrations } = require("../../server/talent/db/migrator");
const { SqliteTalentRepository, InMemoryTalentRepository } = require("../../server/talent/repository");

function createSqliteRepo() {
  const db = openDatabase(":memory:");
  runMigrations(db);
  return new SqliteTalentRepository(db);
}

function createInMemoryRepo() {
  return new InMemoryTalentRepository();
}

const implementations = [
  { name: "SqliteTalentRepository (node:sqlite :memory:)", factory: createSqliteRepo },
  { name: "InMemoryTalentRepository", factory: createInMemoryRepo },
];

for (const { name, factory } of implementations) {
  test(`${name} - Candidate CRUD and Filters`, () => {
    const repo = factory();
    const cand = repo.createCandidate({
      name: "Siddharth Menon",
      email: "siddharth@example.com",
      phone: "9876543210",
      currentTitle: "Lead Architect",
      experienceYears: 8.5,
      location: "Bengaluru",
    });

    assert.ok(cand.id);
    assert.equal(cand.normalizedEmail, "siddharth@example.com");
    assert.equal(cand.normalizedPhone, "+919876543210");

    // Read by ID
    const fetched = repo.getCandidateById(cand.id);
    assert.equal(fetched.name, "Siddharth Menon");
    assert.equal(fetched.currentTitle, "Lead Architect");

    // Update
    const updated = repo.updateCandidate(cand.id, { currentTitle: "Principal Architect" });
    assert.equal(updated.currentTitle, "Principal Architect");
    assert.equal(repo.getCandidateById(cand.id).currentTitle, "Principal Architect");

    // List with filters
    const all = repo.listCandidates();
    assert.equal(all.length, 1);

    const matchSearch = repo.listCandidates({ search: "Principal" });
    assert.equal(matchSearch.length, 1);

    const noMatch = repo.listCandidates({ search: "NonExistent" });
    assert.equal(noMatch.length, 0);

    const activeList = repo.listCandidates({ status: "active" });
    assert.equal(activeList.length, 1);
  });

  test(`${name} - Duplicate Candidate Lookup by Normalized Email and Phone`, () => {
    const repo = factory();
    repo.createCandidate({
      name: "Ananya Iyer",
      email: "ANANYA.IYER@EXAMPLE.COM",
      phone: "+91 98765-43210",
    });

    // Lookup by matching email (different casing/spacing)
    const byEmail = repo.findCandidateByEmailOrPhone({ email: "  ananya.iyer@example.com  " });
    assert.ok(byEmail);
    assert.equal(byEmail.name, "Ananya Iyer");

    // Lookup by matching phone (raw 10-digit)
    const byPhone = repo.findCandidateByEmailOrPhone({ phone: "9876543210" });
    assert.ok(byPhone);
    assert.equal(byPhone.name, "Ananya Iyer");

    // Non-match
    const notFound = repo.findCandidateByEmailOrPhone({ email: "other@example.com", phone: "9876543211" });
    assert.equal(notFound, null);
  });

  test(`${name} - Duplicate Unique Constraint Enforcement`, () => {
    const repo = factory();
    repo.createCandidate({
      name: "First Candidate",
      email: "dup@example.com",
      phone: "9876543210",
    });

    // Same normalized email must throw
    assert.throws(() => {
      repo.createCandidate({
        name: "Second Candidate",
        email: "DUP@example.com",
        phone: "9876543211",
      });
    }, /UNIQUE|unique/i);

    // Same normalized phone must throw
    assert.throws(() => {
      repo.createCandidate({
        name: "Third Candidate",
        email: "third@example.com",
        phone: "09876543210",
      });
    }, /UNIQUE|unique/i);
  });

  test(`${name} - Validation Rejection on Writes`, () => {
    const repo = factory();

    // Candidate missing both email and phone
    assert.throws(() => {
      repo.createCandidate({ name: "Nameless Contact" });
    }, /validation failed/i);

    // Resume invalid sha256
    assert.throws(() => {
      repo.createResume({
        candidateId: "cand-1",
        originalFilename: "resume.pdf",
        storagePath: "leads/res.pdf",
        sha256: "invalid-hash",
      });
    }, /validation failed/i);

    // RecruiterReview reject without reason
    assert.throws(() => {
      repo.createRecruiterReview({
        candidateId: "cand-1",
        decision: "reject",
        reason: "",
        reviewerId: "admin",
      });
    }, /validation failed/i);
  });

  test(`${name} - Resumes, Skills, and MatchResults CRUD`, () => {
    const repo = factory();
    const cand = repo.createCandidate({
      name: "Vikram Das",
      email: "vikram@example.com",
    });

    // Create Resume
    const resume = repo.createResume({
      candidateId: cand.id,
      originalFilename: "vikram_resume.pdf",
      safeFilename: "res_vikram.pdf",
      storagePath: "leads/res_vikram.pdf",
      mimeType: "application/pdf",
      fileSizeBytes: 45000,
      sha256: "c".repeat(64),
      extractedText: "Experienced in Node.js, SQLite, and cloud architecture.",
      processingStatus: "Extracted",
    });

    assert.ok(resume.id);
    assert.equal(repo.getResumeById(resume.id).originalFilename, "vikram_resume.pdf");
    assert.equal(repo.findResumeBySha256("c".repeat(64)).id, resume.id);

    // Update Resume
    const updatedRes = repo.updateResume(resume.id, { processingStatus: "Completed" });
    assert.equal(updatedRes.processingStatus, "Completed");

    // Create Skill
    const skill = repo.createCandidateSkill({
      candidateId: cand.id,
      resumeId: resume.id,
      skill: "Node.js",
      levelOfEvidence: "shown_in_project",
    });
    assert.equal(repo.listCandidateSkills(cand.id).length, 1);
    repo.deleteCandidateSkill(skill.id);
    assert.equal(repo.listCandidateSkills(cand.id).length, 0);

    // Create Job
    const job = repo.createJob({
      title: "Solutions Architect",
      mandatorySkills: ["Cloud", "Node.js"],
      minimumExperience: 5,
    });
    assert.equal(repo.getJobById(job.id).title, "Solutions Architect");

    // Create MatchResult
    const match = repo.createMatchResult({
      candidateId: cand.id,
      jobId: job.id,
      overallScore: 92,
      scoreBreakdown: { skills: 95 },
      matchedSkills: ["Node.js"],
      matcherVersion: "baseline-v1",
    });
    assert.equal(repo.getMatchResultById(match.id).overallScore, 92);
    assert.equal(repo.listMatchResultsByCandidateId(cand.id).length, 1);
    assert.equal(repo.listMatchResultsByJobId(job.id).length, 1);
  });

  test(`${name} - RecruitmentStages and RecruiterReviews`, () => {
    const repo = factory();
    const cand = repo.createCandidate({
      name: "Meera Krishnan",
      email: "meera@example.com",
    });

    // Stage
    const stage = repo.createRecruitmentStage({
      candidateId: cand.id,
      stage: "shortlisted",
      notes: "Met mandatory requirements",
    });
    assert.equal(repo.listRecruitmentStages(cand.id)[0].stage, "shortlisted");

    // Review with reason for reject/hold
    const revReject = repo.createRecruiterReview({
      candidateId: cand.id,
      decision: "reject",
      reason: "Culture mismatch in round 2",
      reviewerId: "lead_recruiter",
    });
    assert.equal(revReject.decision, "reject");

    // Review shortlist without reason (optional)
    const revShortlist = repo.createRecruiterReview({
      candidateId: cand.id,
      decision: "shortlist",
      reviewerId: "lead_recruiter",
    });
    assert.equal(revShortlist.decision, "shortlist");
  });

  test(`${name} - Multi-Row Transaction Rollback on Failure`, () => {
    const repo = factory();
    const initialCandidatesCount = repo.listCandidates().length;

    // saveIntakeApplication with invalid skill (invalid evidence level)
    assert.throws(() => {
      repo.saveIntakeApplication({
        candidate: {
          name: "Rollback Candidate",
          email: "rollback@example.com",
        },
        resume: {
          originalFilename: "resume.pdf",
          safeFilename: "res.pdf",
          storagePath: "leads/res.pdf",
          mimeType: "application/pdf",
          fileSizeBytes: 1000,
          sha256: "d".repeat(64),
        },
        skills: [
          { skill: "ValidSkill", levelOfEvidence: "mentioned" },
          { skill: "BadSkill", levelOfEvidence: "invalid_unsupported_evidence" }, // FAILS
        ],
      });
    }, /validation failed/i);

    // Verify atomic rollback: candidate and resume were NOT persisted
    assert.equal(repo.listCandidates().length, initialCandidatesCount);
    assert.equal(repo.findCandidateByEmailOrPhone({ email: "rollback@example.com" }), null);
    assert.equal(repo.findResumeBySha256("d".repeat(64)), null);
  });

  test(`${name} - Successful saveIntakeApplication Transaction`, () => {
    const repo = factory();
    const res = repo.saveIntakeApplication({
      candidate: {
        name: "Kavita Rao",
        email: "kavita@example.com",
        phone: "9876543210",
      },
      resume: {
        originalFilename: "kavita.pdf",
        safeFilename: "kavita_safe.pdf",
        storagePath: "leads/kavita_safe.pdf",
        mimeType: "application/pdf",
        fileSizeBytes: 24000,
        sha256: "e".repeat(64),
      },
      skills: [
        { skill: "Node.js", levelOfEvidence: "shown_in_project" },
        { skill: "Docker", levelOfEvidence: "mentioned" },
      ],
      stage: { stage: "screening" },
    });

    assert.ok(res.candidate.id);
    assert.ok(res.resume.id);
    assert.equal(res.skills.length, 2);
    assert.equal(res.stage.stage, "screening");

    // Check candidate and audit log
    assert.equal(repo.getCandidateById(res.candidate.id).name, "Kavita Rao");
    const auditEntries = repo.listAuditEntries({ entityId: res.candidate.id });
    assert.ok(auditEntries.length >= 1);
  });
}
