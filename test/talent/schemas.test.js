const test = require("node:test");
const assert = require("node:assert/strict");

const {
  normalizeEmail,
  normalizePhone
} = require("../../server/talent/utils/normalizers");

const {
  validateCandidateProfile,
  validateJobRequirementProfile,
  validateCandidateEntity,
  validateResumeEntity,
  validateJobEntity,
  validateCandidateSkillEntity,
  validateMatchResultEntity,
  validateRecruitmentStageEntity,
  validateRecruiterReviewEntity,
  validateAuditLogEntry
} = require("../../server/talent/schemas");

test("Normalizers - normalizeEmail", () => {
  assert.equal(normalizeEmail("  Candidate.Test@Gmail.COM  "), "candidate.test@gmail.com");
  assert.equal(normalizeEmail("invalid-email"), "");
  assert.equal(normalizeEmail(""), "");
  assert.equal(normalizeEmail(null), "");
});

test("Normalizers - normalizePhone (India-first)", () => {
  // 10 digits mobile
  assert.equal(normalizePhone("9876543210"), "+919876543210");
  assert.equal(normalizePhone("  98765-43210  "), "+919876543210");
  // 11 digits with leading 0
  assert.equal(normalizePhone("09876543210"), "+919876543210");
  // 12 digits with 91
  assert.equal(normalizePhone("919876543210"), "+919876543210");
  // With +91
  assert.equal(normalizePhone("+91 98765 43210"), "+919876543210");
  // Other international formats
  assert.equal(normalizePhone("+1 (555) 019-2834"), "+15550192834");
  // Invalid
  assert.equal(normalizePhone("123"), "");
  assert.equal(normalizePhone(null), "");
});

test("CandidateProfile_v1.0 Validation", () => {
  const validProfile = {
    schemaVersion: "1.0",
    candidateId: "c-12345",
    fullName: "Aarav Sharma",
    contact: {
      email: "aarav@example.com",
      normalizedEmail: "aarav@example.com",
      phone: "+919876543210",
      normalizedPhone: "+919876543210",
      location: "Bengaluru, India"
    },
    headline: "Senior Backend Engineer",
    summary: "Experienced in Node.js and distributed systems.",
    totalExperienceYears: 5.5,
    skills: [
      { name: "Node.js", evidenceLevel: "verified_by_recruiter", context: "5 years building microservices" },
      { name: "SQLite", evidenceLevel: "shown_in_project", context: "Built local storage engine" }
    ],
    experience: [
      { title: "Backend Lead", company: "TechCorp", duration: "2021-Present", description: "Led core API team" }
    ],
    education: [
      { degree: "B.Tech in Computer Science", institution: "VTU", year: "2019" }
    ],
    certifications: ["AWS Certified Solutions Architect"],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  const res = validateCandidateProfile(validProfile);
  assert.equal(res.ok, true);

  // Invalid cases
  const badVersion = { ...validProfile, schemaVersion: "2.0" };
  assert.equal(validateCandidateProfile(badVersion).ok, false);

  const missingSkills = { ...validProfile, skills: "not-an-array" };
  assert.equal(validateCandidateProfile(missingSkills).ok, false);

  const invalidEvidence = {
    ...validProfile,
    skills: [{ name: "Java", evidenceLevel: "unsupported_level" }]
  };
  assert.equal(validateCandidateProfile(invalidEvidence).ok, false);
});

test("JobRequirementProfile_v1.0 Validation", () => {
  const validJob = {
    schemaVersion: "1.0",
    jobId: "j-98765",
    title: "Senior Node.js Engineer",
    summary: "Build high-throughput APIs for digital enterprise clients.",
    category: "data-ai",
    jobType: "Full time",
    workMode: "Hybrid",
    locations: ["Bengaluru", "Remote"],
    experience: {
      raw: "4-7 years",
      minimumYears: 4,
      maximumYears: 7
    },
    minimumExperience: 4,
    mandatorySkills: ["Node.js", "Express", "SQL"],
    preferredSkills: ["Docker", "TypeScript"],
    allSkills: ["Node.js", "Express", "SQL", "Docker", "TypeScript"],
    educationRequirements: ["Bachelor's in Engineering or related"],
    certifications: [],
    roleResponsibilities: ["Design RESTful APIs", "Maintain candidate matching engines"],
    jobPriority: "high",
    status: "open",
    keywords: ["node", "express", "backend"],
    createdAt: new Date().toISOString(),
    lastUpdatedAt: new Date().toISOString()
  };

  const res = validateJobRequirementProfile(validJob);
  assert.equal(res.ok, true);

  // Invalid cases
  const missingMandatory = { ...validJob, mandatorySkills: null };
  assert.equal(validateJobRequirementProfile(missingMandatory).ok, false);

  const badPriority = { ...validJob, jobPriority: "critical_unknown" };
  assert.equal(validateJobRequirementProfile(badPriority).ok, false);
});

test("Core Entities Validation", () => {
  const now = new Date().toISOString();

  // 1. Candidate
  const candidate = {
    id: "cand-1",
    name: "Priya Patel",
    email: "priya@example.com",
    normalizedEmail: "priya@example.com",
    phone: "+919876543211",
    normalizedPhone: "+919876543211",
    createdAt: now,
    updatedAt: now
  };
  assert.equal(validateCandidateEntity(candidate).ok, true);
  assert.equal(validateCandidateEntity({ ...candidate, email: "" }).ok, false);

  // 2. Resume
  const resume = {
    id: "res-1",
    candidateId: "cand-1",
    originalFilename: "resume.pdf",
    safeFilename: "res-1.pdf",
    storagePath: "leads/res-1.pdf",
    mimeType: "application/pdf",
    fileSizeBytes: 51200,
    sha256: "a".repeat(64),
    extractedText: "Sample resume text with Node.js and SQL skills",
    extractionHistory: [{ timestamp: now, status: "Extracted", details: "Initial parse" }],
    processingStatus: "Extracted",
    createdAt: now,
    updatedAt: now
  };
  assert.equal(validateResumeEntity(resume).ok, true);
  assert.equal(validateResumeEntity({ ...resume, processingStatus: "InvalidStatus" }).ok, false);

  // 3. Job
  const job = {
    id: "job-1",
    title: "Full Stack Developer",
    mandatorySkills: ["React", "Node.js"],
    preferredSkills: ["GraphQL"],
    minimumExperience: 3,
    lastUpdatedAt: now,
    createdAt: now,
    updatedAt: now
  };
  assert.equal(validateJobEntity(job).ok, true);

  // 4. CandidateSkill
  const skill = {
    id: "sk-1",
    candidateId: "cand-1",
    resumeId: "res-1",
    skill: "Node.js",
    levelOfEvidence: "shown_in_project",
    sourceLocation: "Projects Section",
    createdAt: now,
    updatedAt: now
  };
  assert.equal(validateCandidateSkillEntity(skill).ok, true);
  assert.equal(validateCandidateSkillEntity({ ...skill, levelOfEvidence: "rumored" }).ok, false);

  // 5. MatchResult
  const matchResult = {
    id: "m-1",
    candidateId: "cand-1",
    jobId: "job-1",
    overallScore: 85,
    scoreBreakdown: { skillScore: 90, experienceScore: 80 },
    matchedSkills: ["Node.js"],
    missingMandatorySkills: [],
    evidence: ["Demonstrated in project"],
    concerns: [],
    matcherVersion: "baseline-tfidf-v1.0",
    createdAt: now
  };
  assert.equal(validateMatchResultEntity(matchResult).ok, true);

  // 6. RecruitmentStage
  const stage = {
    id: "st-1",
    candidateId: "cand-1",
    jobId: "job-1",
    stage: "shortlisted",
    notes: "Passed resume screening",
    createdBy: "recruiter_1",
    timestamp: now,
    createdAt: now
  };
  assert.equal(validateRecruitmentStageEntity(stage).ok, true);
  assert.equal(validateRecruitmentStageEntity({ ...stage, stage: "disqualified_unknown" }).ok, false);

  // 7. RecruiterReview (Mandatory Reason Rule!)
  const review = {
    id: "rev-1",
    candidateId: "cand-1",
    jobId: "job-1",
    decision: "shortlist",
    reason: "Strong Node.js background and relevant cloud experience",
    notes: "Schedule technical interview round",
    reviewerId: "lead_recruiter",
    timestamp: now,
    createdAt: now
  };
  assert.equal(validateRecruiterReviewEntity(review).ok, true);
  // Decision without reason MUST fail
  assert.equal(validateRecruiterReviewEntity({ ...review, reason: "" }).ok, false);
  assert.equal(validateRecruiterReviewEntity({ ...review, reason: "   " }).ok, false);

  // 8. AuditLogEntry
  const audit = {
    id: "aud-1",
    entityType: "Candidate",
    entityId: "cand-1",
    action: "create",
    changes: { name: "Priya Patel" },
    actor: "system_intake",
    timestamp: now
  };
  assert.equal(validateAuditLogEntry(audit).ok, true);
  assert.equal(validateAuditLogEntry({ ...audit, action: "" }).ok, false);
});
