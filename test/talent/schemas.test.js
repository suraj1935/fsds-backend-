const test = require("node:test");
const assert = require("node:assert/strict");

const {
  normalizeEmail,
  normalizePhone
} = require("../../server/talent/utils/normalizers");

const {
  CandidateProfileSchema_v1,
  validateCandidateProfile,
  JobRequirementProfileSchema_v1,
  validateJobRequirementProfile,
  validateCandidateEntity,
  validateResumeEntity,
  validateJobEntity,
  validateCandidateSkillEntity,
  validateMatchResultEntity,
  validateRecruitmentStageEntity,
  validateRecruiterReviewEntity,
  validateAuditLogEntry,
  validateApplicationEntity
} = require("../../server/talent/schemas");

test("Normalizers - normalizeEmail", () => {
  assert.equal(normalizeEmail("  Candidate.Test@Gmail.COM  "), "candidate.test@gmail.com");
  assert.equal(normalizeEmail("user@domain.co.in"), "user@domain.co.in");
  assert.equal(normalizeEmail("invalid-email"), "");
  assert.equal(normalizeEmail("@missing-user.com"), "");
  assert.equal(normalizeEmail(""), "");
  assert.equal(normalizeEmail(null), "");
  assert.equal(normalizeEmail(undefined), "");
});

test("Normalizers - normalizePhone (Strict Table-Driven Test)", () => {
  const table = [
    // Expected to normalize to +919876543210
    { input: "9876543210", expected: "+919876543210" },
    { input: "+91 98765-43210", expected: "+919876543210" },
    { input: "09876543210", expected: "+919876543210" },
    { input: "919876543210", expected: "+919876543210" },
    { input: "+919876543210", expected: "+919876543210" },

    // Expected to remain unchanged
    { input: "+14155552671", expected: "+14155552671" },

    // Expected to return "" (never guess, reject invalid/unsupported)
    { input: "1234567890", expected: "" },
    { input: "5876543210", expected: "" },
    { input: "98765", expected: "" },
    { input: "2233445", expected: "" },
    { input: "22334455", expected: "" },
    { input: "abcdefghij", expected: "" },
    { input: "", expected: "" },
    { input: null, expected: "" },
    { input: undefined, expected: "" },
    { input: "+1234", expected: "" },
    { input: "+1234567890123456", expected: "" } // > 15 digits
  ];

  for (const { input, expected } of table) {
    const actual = normalizePhone(input);
    assert.equal(actual, expected, `Failed for input: ${JSON.stringify(input)}`);
  }
});

test("Neutral Schema $id Identifiers", () => {
  assert.equal(CandidateProfileSchema_v1.$id, "urn:fsds:talent:CandidateProfile:1.0");
  assert.equal(JobRequirementProfileSchema_v1.$id, "urn:fsds:talent:JobRequirementProfile:1.0");
});

test("CandidateProfile_v1.0 - Flexible Contact (Email-Only, Phone-Only, Neither)", () => {
  const base = {
    schemaVersion: "1.0",
    candidateId: "c-100",
    fullName: "Aarav Sharma",
    headline: "Backend Developer",
    skills: [{ name: "Node.js", evidenceLevel: "mentioned" }],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  // 1. Email-only: valid
  const emailOnly = {
    ...base,
    contact: { email: "aarav@example.com", normalizedEmail: "aarav@example.com" }
  };
  assert.equal(validateCandidateProfile(emailOnly).ok, true);

  // 2. Phone-only: valid
  const phoneOnly = {
    ...base,
    contact: { phone: "9876543210", normalizedPhone: "+919876543210" }
  };
  assert.equal(validateCandidateProfile(phoneOnly).ok, true);

  // 3. Both email and phone: valid
  const both = {
    ...base,
    contact: {
      email: "aarav@example.com",
      normalizedEmail: "aarav@example.com",
      phone: "9876543210",
      normalizedPhone: "+919876543210"
    }
  };
  assert.equal(validateCandidateProfile(both).ok, true);

  // 4. Neither email nor phone (or unnormalizable): rejected
  const neither = {
    ...base,
    contact: { email: "bad-email", phone: "12345" }
  };
  const resNeither = validateCandidateProfile(neither);
  assert.equal(resNeither.ok, false);
  assert.match(resNeither.errors[0], /valid normalized email or phone/);
});

test("JobRequirementProfile_v1.0 - Experience Bounds (0, Number, Null, experienceText)", () => {
  const base = {
    schemaVersion: "1.0",
    jobId: "j-200",
    title: "Salesforce Marketing Cloud Lead",
    mandatorySkills: ["Salesforce", "Pardot"],
    status: "open",
    lastUpdatedAt: new Date().toISOString()
  };

  // 1. Zero experience (no experience required): valid
  const zeroExp = { ...base, minimumExperience: 0, maximumExperience: 2 };
  assert.equal(validateJobRequirementProfile(zeroExp).ok, true);

  // 2. Specific range with experienceText: valid
  const rangeExp = {
    ...base,
    minimumExperience: 4,
    maximumExperience: 7,
    experienceText: "4+ years Pardot and Marketing Cloud"
  };
  assert.equal(validateJobRequirementProfile(rangeExp).ok, true);

  // 3. Null experience (unknown): valid
  const nullExp = {
    ...base,
    minimumExperience: null,
    maximumExperience: null,
    experienceText: "Experience not specified"
  };
  assert.equal(validateJobRequirementProfile(nullExp).ok, true);

  // 4. Invalid negative experience: rejected
  const negativeExp = { ...base, minimumExperience: -1 };
  assert.equal(validateJobRequirementProfile(negativeExp).ok, false);

  // 5. Invalid max < min: rejected
  const invertedExp = { ...base, minimumExperience: 5, maximumExperience: 3 };
  assert.equal(validateJobRequirementProfile(invertedExp).ok, false);
});

test("Schema and Validator Agreement on Required Fields", () => {
  const now = new Date().toISOString();

  // Test CandidateProfileSchema_v1
  const validCandidateProfile = {
    schemaVersion: "1.0",
    candidateId: "cand-test",
    fullName: "Priya Rao",
    contact: { normalizedEmail: "priya@example.com" },
    skills: [{ name: "Java", evidenceLevel: "shown_in_project" }],
    createdAt: now,
    updatedAt: now
  };
  assert.equal(validateCandidateProfile(validCandidateProfile).ok, true);

  for (const field of CandidateProfileSchema_v1.required) {
    const copy = { ...validCandidateProfile };
    delete copy[field];
    const res = validateCandidateProfile(copy);
    assert.equal(res.ok, false, `CandidateProfile validator should reject when required field "${field}" is missing`);
  }

  // Test JobRequirementProfileSchema_v1
  const validJobProfile = {
    schemaVersion: "1.0",
    jobId: "job-test",
    title: "DevOps Engineer",
    mandatorySkills: ["Kubernetes", "Terraform"],
    status: "open",
    lastUpdatedAt: now
  };
  assert.equal(validateJobRequirementProfile(validJobProfile).ok, true);

  for (const field of JobRequirementProfileSchema_v1.required) {
    const copy = { ...validJobProfile };
    delete copy[field];
    const res = validateJobRequirementProfile(copy);
    assert.equal(res.ok, false, `JobRequirementProfile validator should reject when required field "${field}" is missing`);
  }
});

test("Entity Validators - 1 Accepting and >=2 Rejecting Cases Per Entity", () => {
  const now = new Date().toISOString();

  // 1. Candidate Entity
  const candValid = {
    id: "c-1",
    name: "Rohan Varma",
    email: "rohan@example.com",
    normalizedEmail: "rohan@example.com",
    createdAt: now,
    updatedAt: now
  };
  assert.equal(validateCandidateEntity(candValid).ok, true);
  // Rejection 1: missing id
  assert.equal(validateCandidateEntity({ ...candValid, id: "" }).ok, false);
  // Rejection 2: missing both email and phone
  assert.equal(validateCandidateEntity({ ...candValid, email: "", phone: "", normalizedEmail: "", normalizedPhone: "" }).ok, false);
  // Rejection 3: invalid date
  assert.equal(validateCandidateEntity({ ...candValid, createdAt: "bad-date" }).ok, false);

  // 2. Resume Entity
  const resumeValid = {
    id: "r-1",
    candidateId: "c-1",
    originalFilename: "resume.pdf",
    storagePath: "leads/r-1.pdf",
    sha256: "b".repeat(64),
    processingStatus: "Uploaded",
    extractionHistory: [],
    createdAt: now,
    updatedAt: now
  };
  assert.equal(validateResumeEntity(resumeValid).ok, true);
  // Rejection 1: invalid sha256 length
  assert.equal(validateResumeEntity({ ...resumeValid, sha256: "short" }).ok, false);
  // Rejection 2: invalid processingStatus
  assert.equal(validateResumeEntity({ ...resumeValid, processingStatus: "UNKNOWN" }).ok, false);

  // 3. Job Entity
  const jobValid = {
    id: "j-1",
    title: "Security Architect",
    mandatorySkills: ["OAuth", "SAML"],
    preferredSkills: ["Penetration Testing"],
    minimumExperience: null,
    maximumExperience: null,
    lastUpdatedAt: now,
    createdAt: now,
    updatedAt: now
  };
  assert.equal(validateJobEntity(jobValid).ok, true);
  // Rejection 1: missing title
  assert.equal(validateJobEntity({ ...jobValid, title: "" }).ok, false);
  // Rejection 2: non-array mandatorySkills
  assert.equal(validateJobEntity({ ...jobValid, mandatorySkills: "OAuth" }).ok, false);

  // 4. CandidateSkill Entity
  const skillValid = {
    id: "cs-1",
    candidateId: "c-1",
    skill: "PostgreSQL",
    levelOfEvidence: "verified_by_recruiter",
    createdAt: now,
    updatedAt: now
  };
  assert.equal(validateCandidateSkillEntity(skillValid).ok, true);
  // Rejection 1: missing skill name
  assert.equal(validateCandidateSkillEntity({ ...skillValid, skill: "" }).ok, false);
  // Rejection 2: invalid levelOfEvidence
  assert.equal(validateCandidateSkillEntity({ ...skillValid, levelOfEvidence: "unverified_rumor" }).ok, false);

  // 5. MatchResult Entity
  const matchValid = {
    id: "m-1",
    candidateId: "c-1",
    jobId: "j-1",
    overallScore: 88,
    scoreBreakdown: { skills: 90 },
    matchedSkills: ["OAuth"],
    missingMandatorySkills: ["SAML"],
    matcherVersion: "baseline-tfidf-v1.0",
    createdAt: now
  };
  assert.equal(validateMatchResultEntity(matchValid).ok, true);
  // Rejection 1: score out of bounds
  assert.equal(validateMatchResultEntity({ ...matchValid, overallScore: 105 }).ok, false);
  // Rejection 2: missing matcherVersion
  assert.equal(validateMatchResultEntity({ ...matchValid, matcherVersion: "" }).ok, false);

  // 6. RecruitmentStage Entity
  const stageValid = {
    id: "stg-1",
    candidateId: "c-1",
    jobId: "j-1",
    stage: "interview",
    timestamp: now,
    createdAt: now
  };
  assert.equal(validateRecruitmentStageEntity(stageValid).ok, true);
  // Rejection 1: invalid stage enum
  assert.equal(validateRecruitmentStageEntity({ ...stageValid, stage: "on_probation" }).ok, false);
  // Rejection 2: invalid timestamp
  assert.equal(validateRecruitmentStageEntity({ ...stageValid, timestamp: "invalid" }).ok, false);

  // 7. RecruiterReview Entity (Rules for Reason: reject/hold require reason, shortlist/hire optional)
  const reviewBase = {
    id: "rev-1",
    candidateId: "c-1",
    jobId: "j-1",
    reviewerId: "recruiter_lead",
    timestamp: now,
    createdAt: now
  };

  // Accepting cases
  assert.equal(validateRecruiterReviewEntity({ ...reviewBase, decision: "reject", reason: "Lacks required SAML experience" }).ok, true);
  assert.equal(validateRecruiterReviewEntity({ ...reviewBase, decision: "hold", reason: "Awaiting client requisition confirmation" }).ok, true);
  assert.equal(validateRecruiterReviewEntity({ ...reviewBase, decision: "shortlist" }).ok, true); // reason optional
  assert.equal(validateRecruiterReviewEntity({ ...reviewBase, decision: "shortlist", reason: "Solid background" }).ok, true);
  assert.equal(validateRecruiterReviewEntity({ ...reviewBase, decision: "hire" }).ok, true); // reason optional

  // Rejecting cases
  // Rejection 1: reject without reason
  const resRejectNoReason = validateRecruiterReviewEntity({ ...reviewBase, decision: "reject", reason: "" });
  assert.equal(resRejectNoReason.ok, false);
  assert.match(resRejectNoReason.errors[0], /reason is mandatory for decision "reject"/);

  // Rejection 2: hold without reason
  const resHoldNoReason = validateRecruiterReviewEntity({ ...reviewBase, decision: "hold", reason: "   " });
  assert.equal(resHoldNoReason.ok, false);
  assert.match(resHoldNoReason.errors[0], /reason is mandatory for decision "hold"/);

  // Rejection 3: invalid decision enum
  assert.equal(validateRecruiterReviewEntity({ ...reviewBase, decision: "unknown_decision" }).ok, false);

  // 8. AuditLogEntry
  const auditValid = {
    id: "aud-1",
    entityType: "RecruiterReview",
    entityId: "rev-1",
    action: "create",
    timestamp: now
  };
  assert.equal(validateAuditLogEntry(auditValid).ok, true);
  // Rejection 1: missing action
  assert.equal(validateAuditLogEntry({ ...auditValid, action: "" }).ok, false);
  // Rejection 2: missing entityType
  assert.equal(validateAuditLogEntry({ ...auditValid, entityType: "" }).ok, false);

  // 9. Application Entity
  const appValid = {
    id: "app-1",
    candidateId: "c-1",
    leadId: "lead-1",
    source: "careers",
    roleText: "Data Engineer",
    appliedAt: now,
    createdAt: now
  };
  assert.equal(validateApplicationEntity(appValid).ok, true);
  // Rejection 1: invalid source
  assert.equal(validateApplicationEntity({ ...appValid, source: "walkin" }).ok, false);
  // Rejection 2: missing candidateId
  assert.equal(validateApplicationEntity({ ...appValid, candidateId: "" }).ok, false);
  // Rejection 3: invalid appliedAt
  assert.equal(validateApplicationEntity({ ...appValid, appliedAt: "not-a-date" }).ok, false);
});
