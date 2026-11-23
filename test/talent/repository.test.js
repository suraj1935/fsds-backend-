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

  test(`${name} - Audit Log PII Exclusion Rule`, () => {
    const repo = factory();
    const distinctiveEmail = "audit-privacy-test-99@domain-exclusive.org";
    const distinctivePhone = "9876543299";

    const cand = repo.createCandidate({
      name: "Private Candidate",
      email: distinctiveEmail,
      phone: distinctivePhone,
      currentTitle: "Security Architect",
      location: "Bengaluru",
    });

    repo.updateCandidate(cand.id, {
      currentTitle: "Chief Security Officer",
    });

    // Examine ALL audit log entries
    const allAuditEntries = repo.listAuditEntries();
    assert.ok(allAuditEntries.length >= 2);

    for (const entry of allAuditEntries) {
      const serialized = JSON.stringify(entry);
      assert.ok(
        !serialized.includes(distinctiveEmail),
        `Audit log entry contains personal email: ${serialized}`
      );
      assert.ok(
        !serialized.includes(distinctivePhone),
        `Audit log entry contains personal phone: ${serialized}`
      );
      assert.ok(
        !serialized.includes("+919876543299"),
        `Audit log entry contains normalised personal phone: ${serialized}`
      );
      assert.ok(
        !serialized.includes("Private Candidate"),
        `Audit log entry contains candidate name: ${serialized}`
      );
    }
  });

  test(`${name} - Candidate Named 'Erased' without Contact is Rejected`, () => {
    const repo = factory();

    // 1. Validator rejection when erasedAt is not provided
    assert.throws(() => {
      repo.createCandidate({
        name: "Erased",
      });
    }, /validation failed/i);

    // 2. Database level rejection (for SqliteTalentRepository)
    if (repo.db) {
      assert.throws(() => {
        const now = new Date().toISOString();
        repo.db.prepare(`
          INSERT INTO candidates (
            id, name, status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?);
        `).run("cand-name-bypass-test", "Erased", "active", now, now);
      }, /CHECK constraint failed: chk_candidate_contact/i);
    }
  });

  test(`${name} - anonymiseCandidate Atomicity and Rollback on Failure`, () => {
    const repo = factory();
    const cand = repo.createCandidate({
      name: "Indira Roy",
      email: "indira.roy@example.com",
      phone: "9876543210",
      currentTitle: "Engineering Lead",
      location: "Bengaluru",
    });

    const res1 = repo.createResume({
      candidateId: cand.id,
      originalFilename: "indira_cv1.pdf",
      safeFilename: "indira_cv1.pdf",
      storagePath: "leads/indira_cv1.pdf",
      mimeType: "application/pdf",
      fileSizeBytes: 20000,
      sha256: "a".repeat(64),
      extractedText: "Original text from resume 1",
      extractionHistory: [{ step: "parsed" }],
      processingStatus: "Completed",
    });

    const res2 = repo.createResume({
      candidateId: cand.id,
      originalFilename: "indira_cv2.pdf",
      safeFilename: "indira_cv2.pdf",
      storagePath: "leads/indira_cv2.pdf",
      mimeType: "application/pdf",
      fileSizeBytes: 25000,
      sha256: "b".repeat(64),
      extractedText: "Original text from resume 2",
      extractionHistory: [{ step: "parsed" }],
      processingStatus: "Completed",
    });

    // Monkey-patch createAuditEntry to fail on the second resume anonymisation
    const originalCreateAudit = repo.createAuditEntry.bind(repo);
    let resumeAuditCount = 0;
    repo.createAuditEntry = function (entry) {
      if (entry.entityType === "Resume" && entry.action === "anonymise") {
        resumeAuditCount++;
        if (resumeAuditCount === 2) {
          throw new Error("Simulated audit failure during second resume anonymisation");
        }
      }
      return originalCreateAudit(entry);
    };

    // Anonymisation must fail and roll back completely
    assert.throws(() => {
      repo.anonymiseCandidate(cand.id, "compliance_dpo");
    }, /Simulated audit failure/i);

    // Restore original method
    repo.createAuditEntry = originalCreateAudit;

    // Verify candidate is completely untouched
    const fetchedCand = repo.getCandidateById(cand.id);
    assert.equal(fetchedCand.name, "Indira Roy");
    assert.equal(fetchedCand.email, "indira.roy@example.com");
    assert.equal(fetchedCand.normalizedEmail, "indira.roy@example.com");
    assert.equal(fetchedCand.phone, "9876543210");
    assert.equal(fetchedCand.erasedAt, null);

    // Verify both resumes are completely untouched
    const fetchedRes1 = repo.getResumeById(res1.id);
    assert.equal(fetchedRes1.extractedText, "Original text from resume 1");
    assert.equal(fetchedRes1.originalFilename, "indira_cv1.pdf");
    assert.equal(fetchedRes1.extractionHistory.length, 1);

    const fetchedRes2 = repo.getResumeById(res2.id);
    assert.equal(fetchedRes2.extractedText, "Original text from resume 2");
    assert.equal(fetchedRes2.originalFilename, "indira_cv2.pdf");
  });

  test(`${name} - anonymiseCandidate Widened Erasure and Storage Path Deletion List`, () => {
    const repo = factory();
    const cand = repo.createCandidate({
      name: "Aaditya Joshi",
      email: "aaditya.joshi@example.com",
      phone: "9876543210",
      currentTitle: "Staff Engineer",
      location: "Bengaluru",
    });

    const resume = repo.createResume({
      candidateId: cand.id,
      originalFilename: "aaditya_resume.pdf",
      safeFilename: "aaditya_safe.pdf",
      storagePath: "leads/aaditya_safe.pdf",
      mimeType: "application/pdf",
      fileSizeBytes: 30000,
      sha256: "f".repeat(64),
      extractedText: "Secret proprietary code and Aaditya Joshi resume details",
      extractionHistory: [{ tool: "extractor", parsedAt: "2026-01-01" }],
      processingStatus: "Extracted",
    });

    const skill = repo.createCandidateSkill({
      candidateId: cand.id,
      resumeId: resume.id,
      skill: "Kubernetes",
      levelOfEvidence: "shown_in_project",
      sourceLocation: "Page 2, section 3 under architecture lead",
    });

    const job = repo.createJob({
      title: "Platform Architect",
      skills: ["Kubernetes"],
    });

    const match = repo.createMatchResult({
      candidateId: cand.id,
      jobId: job.id,
      overallScore: 90,
      matchedSkills: ["Kubernetes"],
      evidence: ["5 years Kubernetes on page 2"],
      concerns: ["Needs deeper networking experience"],
      matcherVersion: "v1.0",
    });

    const stage = repo.createRecruitmentStage({
      candidateId: cand.id,
      stage: "shortlisted",
      notes: "Met all qualifications and gave great responses",
    });

    const review = repo.createRecruiterReview({
      candidateId: cand.id,
      decision: "reject",
      reason: "Salary expectation mismatch",
      notes: "Requested double the budgeted range",
      reviewerId: "recruiter-1",
    });

    const app = repo.createApplication({
      candidateId: cand.id,
      leadId: "lead-anon-1",
      source: "careers",
      roleText: "Platform Architect",
      appliedAt: "2026-01-01T00:00:00.000Z",
    });

    // Execute anonymisation
    const result = repo.anonymiseCandidate(cand.id, "compliance_dpo");

    // Returns { candidate, storagePathsToDelete, leadIdsToDelete }
    assert.ok(result.candidate);
    assert.deepEqual(result.storagePathsToDelete, ["leads/aaditya_safe.pdf"]);
    assert.deepEqual(result.leadIdsToDelete, ["lead-anon-1"]);

    // Candidate personal data blanked & erasedAt set
    assert.equal(result.candidate.id, cand.id);
    assert.equal(result.candidate.name, "Erased");
    assert.equal(result.candidate.email, "");
    assert.equal(result.candidate.normalizedEmail, "");
    assert.equal(result.candidate.phone, "");
    assert.equal(result.candidate.normalizedPhone, "");
    assert.equal(result.candidate.currentTitle, "");
    assert.equal(result.candidate.location, "");
    assert.ok(result.candidate.erasedAt, "erasedAt must be set to ISO timestamp");

    // Verify DB/repo state
    const fetchedCand = repo.getCandidateById(cand.id);
    assert.equal(fetchedCand.name, "Erased");
    assert.equal(fetchedCand.email, "");
    assert.equal(fetchedCand.phone, "");
    assert.ok(fetchedCand.erasedAt);

    // Resume text, original filename, and extraction history blanked
    const fetchedResume = repo.getResumeById(resume.id);
    assert.equal(fetchedResume.extractedText, "");
    assert.equal(fetchedResume.originalFilename, "erased");
    assert.deepEqual(fetchedResume.extractionHistory, []);

    // Recruitment stage notes blanked
    const stages = repo.listRecruitmentStages(cand.id);
    assert.equal(stages.length, 1);
    assert.equal(stages[0].id, stage.id);
    assert.equal(stages[0].stage, "shortlisted");
    assert.equal(stages[0].notes, "");

    // Recruiter reviews notes blanked; reject/hold reason set to 'erased' per CHECK constraint
    const reviews = repo.listRecruiterReviews(cand.id);
    assert.equal(reviews.length, 1);
    assert.equal(reviews[0].id, review.id);
    assert.equal(reviews[0].decision, "reject");
    assert.equal(reviews[0].notes, "");
    assert.equal(reviews[0].reason, "erased");

    // CandidateSkills sourceLocation set to null
    const skills = repo.listCandidateSkills(cand.id);
    assert.equal(skills.length, 1);
    assert.equal(skills[0].id, skill.id);
    assert.equal(skills[0].skill, "Kubernetes");
    assert.equal(skills[0].sourceLocation, null);

    // MatchResults evidence and concerns blanked to []
    const matchResults = repo.listMatchResultsByCandidateId(cand.id);
    assert.equal(matchResults.length, 1);
    assert.equal(matchResults[0].id, match.id);
    assert.deepEqual(matchResults[0].evidence, []);
    assert.deepEqual(matchResults[0].concerns, []);

    // Applications are kept, roleText is blanked to '', leadId and source preserved
    const apps = repo.listApplicationsByCandidateId(cand.id);
    assert.equal(apps.length, 1);
    assert.equal(apps[0].id, app.id);
    assert.equal(apps[0].roleText, ""); // Role text blanked to prevent personal data leakage
    assert.equal(apps[0].leadId, "lead-anon-1");
    assert.equal(apps[0].source, "careers");
    const appStr = JSON.stringify(apps[0]);
    assert.ok(!appStr.includes("Aaditya"));
    assert.ok(!appStr.includes("aaditya.joshi@example.com"));
    assert.ok(!appStr.includes("9876543210"));

    // Verify audit log for anonymisation does NOT contain personal values
    const candAudit = repo.listAuditEntries({ entityId: cand.id });
    const anonEntry = candAudit.find((a) => a.action === "anonymise");
    assert.ok(anonEntry);
    const anonStr = JSON.stringify(anonEntry);
    assert.ok(!anonStr.includes("Aaditya"));
    assert.ok(!anonStr.includes("aaditya.joshi@example.com"));
    assert.ok(!anonStr.includes("Salary expectation"));
  });

  test(`${name} - saveIntakeApplication Conflict Detection and Matching Rules`, () => {
    const repo = factory();

    // 1. Create two distinct candidates
    const candA = repo.createCandidate({
      name: "Candidate Alpha",
      email: "alpha@example.com",
      phone: "9876543201",
    });

    const candB = repo.createCandidate({
      name: "Candidate Beta",
      email: "beta@example.com",
      phone: "9876543202",
    });

    // 2. Conflict: intake with Alpha's email AND Beta's phone
    const conflictResult = repo.saveIntakeApplication({
      candidate: {
        name: "Conflicted Applicant",
        email: "alpha@example.com",
        phone: "9876543202",
      },
      resume: {
        originalFilename: "conflict.pdf",
        safeFilename: "conflict.pdf",
        storagePath: "leads/conflict.pdf",
        mimeType: "application/pdf",
        fileSizeBytes: 12000,
        sha256: "1".repeat(64),
      },
    });

    assert.equal(conflictResult.status, "conflict");
    assert.deepEqual(conflictResult.candidateIds.sort(), [candA.id, candB.id].sort());

    // Verify nothing created or modified during conflict
    assert.equal(repo.findResumeBySha256("1".repeat(64)), null);
    const fetchedAlpha = repo.getCandidateById(candA.id);
    assert.equal(fetchedAlpha.name, "Candidate Alpha"); // Unchanged

    // 3. Email-only match: merges with Alpha
    const mergeEmailResult = repo.saveIntakeApplication({
      candidate: {
        name: "Alpha Updated Name",
        email: "alpha@example.com",
        location: "Mysuru",
      },
      resume: {
        originalFilename: "alpha2.pdf",
        safeFilename: "alpha2.pdf",
        storagePath: "leads/alpha2.pdf",
        mimeType: "application/pdf",
        fileSizeBytes: 15000,
        sha256: "2".repeat(64),
      },
    });

    assert.equal(mergeEmailResult.status, "ok");
    assert.equal(mergeEmailResult.candidate.id, candA.id);
    assert.equal(mergeEmailResult.candidate.name, "Alpha Updated Name");
    assert.equal(mergeEmailResult.candidate.location, "Mysuru");

    // 4. Phone-only match: merges with Beta
    const mergePhoneResult = repo.saveIntakeApplication({
      candidate: {
        name: "Beta Updated Name",
        phone: "9876543202",
        currentTitle: "Senior Consultant",
      },
      resume: {
        originalFilename: "beta2.pdf",
        safeFilename: "beta2.pdf",
        storagePath: "leads/beta2.pdf",
        mimeType: "application/pdf",
        fileSizeBytes: 16000,
        sha256: "3".repeat(64),
      },
    });

    assert.equal(mergePhoneResult.status, "ok");
    assert.equal(mergePhoneResult.candidate.id, candB.id);
    assert.equal(mergePhoneResult.candidate.currentTitle, "Senior Consultant");

    // 5. Both email and phone match the same candidate: merges cleanly
    const mergeBothResult = repo.saveIntakeApplication({
      candidate: {
        name: "Alpha Renamed Again",
        email: "alpha@example.com",
        phone: "9876543201",
        location: "Bengaluru Central",
      },
      resume: {
        originalFilename: "alpha3.pdf",
        safeFilename: "alpha3.pdf",
        storagePath: "leads/alpha3.pdf",
        mimeType: "application/pdf",
        fileSizeBytes: 18000,
        sha256: "5".repeat(64),
      },
    });

    assert.equal(mergeBothResult.status, "ok");
    assert.equal(mergeBothResult.candidate.id, candA.id);
    assert.equal(mergeBothResult.candidate.name, "Alpha Renamed Again");
    assert.equal(mergeBothResult.candidate.location, "Bengaluru Central");

    // 6. Fill missing phone on candidate who had only email
    const candC = repo.createCandidate({
      name: "Candidate Gamma",
      email: "gamma@example.com",
      // No phone initially
    });

    const fillPhoneResult = repo.saveIntakeApplication({
      candidate: {
        name: "Candidate Gamma",
        email: "gamma@example.com",
        phone: "9876543203", // New phone
      },
      resume: {
        originalFilename: "gamma.pdf",
        safeFilename: "gamma.pdf",
        storagePath: "leads/gamma.pdf",
        mimeType: "application/pdf",
        fileSizeBytes: 17000,
        sha256: "4".repeat(64),
      },
    });

    assert.equal(fillPhoneResult.status, "ok");
    assert.equal(fillPhoneResult.candidate.id, candC.id);
    assert.equal(fillPhoneResult.candidate.normalizedPhone, "+919876543203");
  });

  test(`${name} - saveIntakeApplication with resume: null (optional resume)`, () => {
    const repo = factory();

    const result = repo.saveIntakeApplication({
      candidate: {
        name: "No Resume Candidate",
        email: "no.resume@example.com",
        phone: "9876543204",
      },
      resume: null,
      skills: [
        {
          skill: "Node.js",
          levelOfEvidence: "mentioned",
        },
      ],
      stage: {
        stage: "screening",
        notes: "Direct application without CV",
      },
      auditActor: "careers_intake",
    });

    assert.equal(result.status, "ok");
    assert.ok(result.candidate);
    assert.equal(result.candidate.name, "No Resume Candidate");
    assert.equal(result.resume, null);
    assert.equal(result.skills.length, 1);
    assert.equal(result.skills[0].skill, "Node.js");
    assert.equal(result.skills[0].resumeId, null);
    assert.ok(result.stage);
    assert.equal(result.stage.stage, "screening");

    // Verify DB/repo state
    const fetchedResumes = repo.listResumesByCandidateId(result.candidate.id);
    assert.equal(fetchedResumes.length, 0);

    const fetchedSkills = repo.listCandidateSkills(result.candidate.id);
    assert.equal(fetchedSkills.length, 1);
    assert.equal(fetchedSkills[0].resumeId, null);

    const fetchedStages = repo.listRecruitmentStages(result.candidate.id);
    assert.equal(fetchedStages.length, 1);
  });

  test(`${name} - Applications CRUD, Duplicate lead_id Constraint, and Intake Integration`, () => {
    const repo = factory();

    const cand = repo.createCandidate({
      name: "Rhea Pillai",
      email: "rhea.pillai@example.com",
      phone: "9876543230",
    });

    const leadId = "lead-uuid-101";

    // 1. Create Application
    const appRecord = repo.createApplication({
      candidateId: cand.id,
      leadId,
      source: "careers",
      roleText: "Data Platform Architect",
      appliedAt: "2026-11-23T10:00:00.000Z",
    });

    assert.equal(appRecord.candidateId, cand.id);
    assert.equal(appRecord.leadId, leadId);
    assert.equal(appRecord.source, "careers");
    assert.equal(appRecord.roleText, "Data Platform Architect");

    // 2. Lookup by Candidate and by LeadId
    const candApps = repo.listApplicationsByCandidateId(cand.id);
    assert.equal(candApps.length, 1);
    assert.equal(candApps[0].id, appRecord.id);

    const foundByLead = repo.findApplicationByLeadId(leadId);
    assert.ok(foundByLead);
    assert.equal(foundByLead.id, appRecord.id);
    assert.equal(foundByLead.candidateId, cand.id);

    // 3. Unique constraint on lead_id prevents duplicate lead_id
    assert.throws(() => {
      repo.createApplication({
        candidateId: cand.id,
        leadId, // Duplicate leadId
        source: "chatbot",
        roleText: "Senior Developer",
        appliedAt: "2026-11-23T11:00:00.000Z",
      });
    }, /UNIQUE constraint/i);

    // 4. saveIntakeApplication with application payload
    const result = repo.saveIntakeApplication({
      candidate: {
        name: "Siddharth Sen",
        email: "siddharth.sen@example.com",
        phone: "9876543231",
      },
      resume: {
        originalFilename: "siddharth_cv.pdf",
        safeFilename: "siddharth_cv.pdf",
        storagePath: "leads/siddharth_cv.pdf",
        mimeType: "application/pdf",
        fileSizeBytes: 20000,
        sha256: "9".repeat(64),
      },
      application: {
        leadId: "lead-uuid-102",
        source: "chatbot",
        roleText: "Principal Backend Lead",
        appliedAt: "2026-11-23T12:00:00.000Z",
      },
    });

    assert.equal(result.status, "ok");
    assert.ok(result.application);
    assert.equal(result.application.leadId, "lead-uuid-102");
    assert.equal(result.application.candidateId, result.candidate.id);
    assert.equal(result.application.resumeId, result.resume.id);

    // Verify application audit entry records only IDs
    const auditEntries = repo.listAuditEntries({ entityType: "Application" });
    const appAudit = auditEntries.find((a) => a.entityId === result.application.id);
    assert.ok(appAudit);
    assert.deepEqual(appAudit.changes, { candidateId: result.candidate.id, leadId: "lead-uuid-102" });
  });

  test(`${name} - close closes repository resources cleanly and checkpointing WAL`, () => {
    const repo = factory();
    repo.close();
    // Subsequent calls to close are idempotent and do not throw
    assert.doesNotThrow(() => repo.close());
  });

  test(`${name} - CandidateLinks CRUD, Idempotency, and Anonymisation Deletion`, () => {
    const repo = factory();
    const cand = repo.createCandidate({
      name: "Link Applicant",
      email: "link.app@example.com",
    });

    // 1. Create link
    const res1 = repo.createCandidateLinkIfNew({
      candidateId: cand.id,
      platform: "github",
      kind: "profile",
      url: "https://github.com/linkapplicant",
      handle: "linkapplicant",
      source: "text",
    });
    assert.equal(res1.created, true);
    assert.equal(res1.link.candidateId, cand.id);
    assert.equal(res1.link.url, "https://github.com/linkapplicant");

    // 2. Idempotent second create changes nothing
    const res2 = repo.createCandidateLinkIfNew({
      candidateId: cand.id,
      platform: "github",
      kind: "profile",
      url: "https://github.com/linkapplicant",
      handle: "linkapplicant",
      source: "text",
    });
    assert.equal(res2.created, false);
    assert.equal(res2.link.id, res1.link.id);

    // 3. List candidate links
    const links = repo.listCandidateLinks(cand.id);
    assert.equal(links.length, 1);
    assert.equal(links[0].platform, "github");

    // 4. Anonymisation deletes candidate links
    repo.anonymiseCandidate(cand.id, "compliance_officer");
    const afterAnon = repo.listCandidateLinks(cand.id);
    assert.equal(afterAnon.length, 0);

    // Verify audit entry for anonymisation records candidateLinks in fields list
    const audits = repo.listAuditEntries({ entityType: "Candidate", entityId: cand.id });
    const anonAudit = audits.find((a) => a.action === "anonymise");
    assert.ok(anonAudit);
    assert.ok(anonAudit.changes.fields.includes("candidateLinks"));
  });

  test(`${name} - CandidateProfiles CRUD, Skills Sync, and Anonymisation Deletion`, () => {
    const repo = factory();
    const cand = repo.createCandidate({
      name: "Profile Applicant",
      email: "profile.app@example.com",
    });

    const resume = repo.createResume({
      candidateId: cand.id,
      originalFilename: "resume.pdf",
      storagePath: "leads/resume.pdf",
      mimeType: "application/pdf",
      fileSizeBytes: 15000,
      sha256: "a".repeat(64),
      extractedText: "Some text",
    });

    // 1. Save candidate profile
    const saved = repo.saveCandidateProfile({
      candidateId: cand.id,
      resumeId: resume.id,
      taxonomyVersion: "1.0.0",
      extractorVersion: "1.0.0",
      profileJson: {
        skills: [
          { skill: "SailPoint IdentityIQ", levelOfEvidence: "shown_in_project", sourceLocation: "Experience" },
          { skill: "Python", levelOfEvidence: "mentioned", sourceLocation: "Skills" },
        ],
        experience: 6,
        education: ["B.Tech"],
        certifications: ["CISSP"],
      },
    }, "system");

    assert.ok(saved.id);
    assert.equal(saved.candidateId, cand.id);
    assert.equal(saved.resumeId, resume.id);
    assert.equal(saved.skillsFound, 2);
    assert.equal(saved.taxonomyVersion, "1.0.0");

    // Candidate experienceYears updated because it was initially null
    const candUpdated = repo.getCandidateById(cand.id);
    assert.equal(candUpdated.experienceYears, 6);

    // Candidate skills table populated
    const candSkills = repo.listCandidateSkills(cand.id);
    assert.equal(candSkills.length, 2);
    const spSkill = candSkills.find((s) => s.skill === "SailPoint IdentityIQ");
    assert.ok(spSkill);
    assert.equal(spSkill.levelOfEvidence, "shown_in_project");

    // 2. Querying methods
    const byResume = repo.getCandidateProfileByResumeId(resume.id);
    assert.equal(byResume.id, saved.id);

    const byCand = repo.getCandidateProfileByCandidateId(cand.id);
    assert.equal(byCand.id, saved.id);

    const allProfiles = repo.listCandidateProfiles(cand.id);
    assert.equal(allProfiles.length, 1);
    assert.equal(allProfiles[0].id, saved.id);

    // 3. verified_by_recruiter protection
    // Manually elevate Python to verified_by_recruiter
    const pySkill = candSkills.find((s) => s.skill === "Python");
    repo.updateCandidateSkill(pySkill.id, {
      levelOfEvidence: "verified_by_recruiter",
      sourceLocation: "Interview",
    }, "recruiter");

    // Re-run profile with lower or omitted evidence for Python
    repo.saveCandidateProfile({
      candidateId: cand.id,
      resumeId: resume.id,
      taxonomyVersion: "1.0.0",
      extractorVersion: "1.0.0",
      profileJson: {
        skills: [
          { skill: "SailPoint IdentityIQ", levelOfEvidence: "mentioned", sourceLocation: "Skills" },
          { skill: "Python", levelOfEvidence: "mentioned", sourceLocation: "Skills" },
          { skill: "AWS", levelOfEvidence: "shown_in_project", sourceLocation: "Projects" },
        ],
        experience: 10, // candidate already has experienceYears=6, should NOT overwrite
        education: ["B.Tech"],
        certifications: [],
      },
    }, "system");

    const reSkills = repo.listCandidateSkills(cand.id);
    const pyRe = reSkills.find((s) => s.skill === "Python");
    assert.equal(pyRe.levelOfEvidence, "verified_by_recruiter", "verified_by_recruiter must NEVER be lowered");

    // Experience was not overwritten
    const candStill6 = repo.getCandidateById(cand.id);
    assert.equal(candStill6.experienceYears, 6);

    // AWS added
    const awsRe = reSkills.find((s) => s.skill === "AWS");
    assert.ok(awsRe);
    assert.equal(awsRe.levelOfEvidence, "shown_in_project");

    // Profile list count stays 1 (upserted for same resume)
    const profsAfterRe = repo.listCandidateProfiles(cand.id);
    assert.equal(profsAfterRe.length, 1);
    assert.equal(profsAfterRe[0].skillsFound, 3);

    // 4. Anonymisation deletes candidate profile rows
    repo.anonymiseCandidate(cand.id, "dpo");
    const profsAfterAnon = repo.listCandidateProfiles(cand.id);
    assert.equal(profsAfterAnon.length, 0);

    const audits = repo.listAuditEntries({ entityType: "Candidate", entityId: cand.id });
    const anonAudit = audits.find((a) => a.action === "anonymise");
    assert.ok(anonAudit);
    assert.ok(anonAudit.changes.fields.includes("candidateProfiles"));
  });
}
