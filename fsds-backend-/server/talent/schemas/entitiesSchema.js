/**
 * Entity Schemas and Validation Functions for the 7 Core Entities + AuditLog.
 * Enforces unique IDs, timestamps, strict enum constraints, and audit logging integrity.
 */

const RESUME_PROCESSING_STATUSES = [
  "Uploaded",
  "Processing",
  "Extracted",
  "Review Required",
  "Completed",
  "Failed"
];

const RECRUITMENT_STAGES = [
  "screening",
  "shortlisted",
  "interview",
  "offer",
  "joined",
  "rejected"
];

const RECRUITER_DECISIONS = ["shortlist", "reject", "hold", "hire"];
const SKILL_EVIDENCE_LEVELS = ["mentioned", "shown_in_project", "verified_by_recruiter"];

// Helper for validating ISO 8601 strings
function isIsoDate(str) {
  if (typeof str !== "string") return false;
  const d = new Date(str);
  return !isNaN(d.getTime());
}

/**
 * 1. Candidate Entity Validator
 * Requires at least one normalized email or normalized phone for deduplication.
 */
function validateCandidateEntity(entity) {
  const errors = [];
  if (!entity || typeof entity !== "object") return { ok: false, errors: ["Candidate must be an object."] };

  if (!entity.id || typeof entity.id !== "string" || !entity.id.trim()) errors.push("Candidate id is required.");
  if (!entity.name || typeof entity.name !== "string" || !entity.name.trim()) errors.push("Candidate name is required.");

  const isErased = Boolean(entity.erasedAt && typeof entity.erasedAt === "string" && entity.erasedAt.trim());

  if (entity.erasedAt !== undefined && entity.erasedAt !== null) {
    if (!isIsoDate(entity.erasedAt)) {
      errors.push("Candidate erasedAt must be a valid ISO date.");
    }
  }

  if (!isErased) {
    const hasEmail = Boolean(entity.email && typeof entity.email === "string" && entity.email.trim());
    const hasPhone = Boolean(entity.phone && typeof entity.phone === "string" && entity.phone.trim());
    if (!hasEmail && !hasPhone) {
      errors.push("Candidate must have at least one of email or phone.");
    }

    const hasNormEmail = Boolean(entity.normalizedEmail && typeof entity.normalizedEmail === "string" && entity.normalizedEmail.trim());
    const hasNormPhone = Boolean(entity.normalizedPhone && typeof entity.normalizedPhone === "string" && entity.normalizedPhone.trim());
    if (!hasNormEmail && !hasNormPhone) {
      errors.push("Candidate must have at least one valid normalizedEmail or normalizedPhone.");
    }
  }

  if (!isIsoDate(entity.createdAt)) errors.push("Candidate createdAt must be a valid ISO date.");
  if (!isIsoDate(entity.updatedAt)) errors.push("Candidate updatedAt must be a valid ISO date.");

  return errors.length ? { ok: false, errors } : { ok: true, value: entity };
}

/**
 * 2. Resume Entity Validator
 */
function validateResumeEntity(entity) {
  const errors = [];
  if (!entity || typeof entity !== "object") return { ok: false, errors: ["Resume must be an object."] };

  if (!entity.id || typeof entity.id !== "string" || !entity.id.trim()) errors.push("Resume id is required.");
  if (!entity.candidateId || typeof entity.candidateId !== "string" || !entity.candidateId.trim()) errors.push("Resume candidateId is required.");
  if (!entity.originalFilename || typeof entity.originalFilename !== "string" || !entity.originalFilename.trim()) errors.push("Resume originalFilename is required.");
  if (!entity.storagePath || typeof entity.storagePath !== "string" || !entity.storagePath.trim()) errors.push("Resume storagePath is required.");
  if (!entity.sha256 || typeof entity.sha256 !== "string" || entity.sha256.length !== 64) errors.push("Resume sha256 hash must be 64 characters.");
  if (!RESUME_PROCESSING_STATUSES.includes(entity.processingStatus)) {
    errors.push(`Resume processingStatus must be one of: ${RESUME_PROCESSING_STATUSES.join(", ")}.`);
  }
  if (!Array.isArray(entity.extractionHistory)) errors.push("Resume extractionHistory must be an array.");
  if (!isIsoDate(entity.createdAt)) errors.push("Resume createdAt must be a valid ISO date.");
  if (!isIsoDate(entity.updatedAt)) errors.push("Resume updatedAt must be a valid ISO date.");

  return errors.length ? { ok: false, errors } : { ok: true, value: entity };
}

/**
 * 3. Job Entity Validator
 */
function validateJobEntity(entity) {
  const errors = [];
  if (!entity || typeof entity !== "object") return { ok: false, errors: ["Job must be an object."] };

  if (!entity.id || typeof entity.id !== "string" || !entity.id.trim()) errors.push("Job id is required.");
  if (!entity.title || typeof entity.title !== "string" || !entity.title.trim()) errors.push("Job title is required.");
  if (!Array.isArray(entity.mandatorySkills)) errors.push("Job mandatorySkills must be an array.");
  if (!Array.isArray(entity.preferredSkills)) errors.push("Job preferredSkills must be an array.");
  if (entity.minimumExperience !== undefined && entity.minimumExperience !== null && typeof entity.minimumExperience !== "number") {
    errors.push("Job minimumExperience must be a number or null.");
  }
  if (entity.maximumExperience !== undefined && entity.maximumExperience !== null && typeof entity.maximumExperience !== "number") {
    errors.push("Job maximumExperience must be a number or null.");
  }
  if (!isIsoDate(entity.lastUpdatedAt)) errors.push("Job lastUpdatedAt must be a valid ISO date.");
  if (!isIsoDate(entity.createdAt)) errors.push("Job createdAt must be a valid ISO date.");
  if (!isIsoDate(entity.updatedAt)) errors.push("Job updatedAt must be a valid ISO date.");

  return errors.length ? { ok: false, errors } : { ok: true, value: entity };
}

/**
 * 4. CandidateSkill Entity Validator
 */
function validateCandidateSkillEntity(entity) {
  const errors = [];
  if (!entity || typeof entity !== "object") return { ok: false, errors: ["CandidateSkill must be an object."] };

  if (!entity.id || typeof entity.id !== "string" || !entity.id.trim()) errors.push("CandidateSkill id is required.");
  if (!entity.candidateId || typeof entity.candidateId !== "string" || !entity.candidateId.trim()) errors.push("CandidateSkill candidateId is required.");
  if (!entity.skill || typeof entity.skill !== "string" || !entity.skill.trim()) errors.push("CandidateSkill skill name is required.");
  if (!SKILL_EVIDENCE_LEVELS.includes(entity.levelOfEvidence)) {
    errors.push(`CandidateSkill levelOfEvidence must be one of: ${SKILL_EVIDENCE_LEVELS.join(", ")}.`);
  }
  if (!isIsoDate(entity.createdAt)) errors.push("CandidateSkill createdAt must be a valid ISO date.");
  if (!isIsoDate(entity.updatedAt)) errors.push("CandidateSkill updatedAt must be a valid ISO date.");

  return errors.length ? { ok: false, errors } : { ok: true, value: entity };
}

/**
 * 5. MatchResult Entity Validator
 */
function validateMatchResultEntity(entity) {
  const errors = [];
  if (!entity || typeof entity !== "object") return { ok: false, errors: ["MatchResult must be an object."] };

  if (!entity.id || typeof entity.id !== "string" || !entity.id.trim()) errors.push("MatchResult id is required.");
  if (!entity.candidateId || typeof entity.candidateId !== "string" || !entity.candidateId.trim()) errors.push("MatchResult candidateId is required.");
  if (!entity.jobId || typeof entity.jobId !== "string" || !entity.jobId.trim()) errors.push("MatchResult jobId is required.");
  if (typeof entity.overallScore !== "number" || entity.overallScore < 0 || entity.overallScore > 100) {
    errors.push("MatchResult overallScore must be a number between 0 and 100.");
  }
  if (!entity.scoreBreakdown || typeof entity.scoreBreakdown !== "object") errors.push("MatchResult scoreBreakdown must be an object.");
  if (!Array.isArray(entity.matchedSkills)) errors.push("MatchResult matchedSkills must be an array.");
  if (!Array.isArray(entity.missingMandatorySkills)) errors.push("MatchResult missingMandatorySkills must be an array.");
  if (!entity.matcherVersion || typeof entity.matcherVersion !== "string" || !entity.matcherVersion.trim()) errors.push("MatchResult matcherVersion is required.");
  if (!isIsoDate(entity.createdAt)) errors.push("MatchResult createdAt must be a valid ISO date.");

  return errors.length ? { ok: false, errors } : { ok: true, value: entity };
}

/**
 * 6. RecruitmentStage Entity Validator
 */
function validateRecruitmentStageEntity(entity) {
  const errors = [];
  if (!entity || typeof entity !== "object") return { ok: false, errors: ["RecruitmentStage must be an object."] };

  if (!entity.id || typeof entity.id !== "string" || !entity.id.trim()) errors.push("RecruitmentStage id is required.");
  if (!entity.candidateId || typeof entity.candidateId !== "string" || !entity.candidateId.trim()) errors.push("RecruitmentStage candidateId is required.");
  if (!RECRUITMENT_STAGES.includes(entity.stage)) {
    errors.push(`RecruitmentStage stage must be one of: ${RECRUITMENT_STAGES.join(", ")}.`);
  }
  if (!isIsoDate(entity.timestamp)) errors.push("RecruitmentStage timestamp must be a valid ISO date.");
  if (!isIsoDate(entity.createdAt)) errors.push("RecruitmentStage createdAt must be a valid ISO date.");

  return errors.length ? { ok: false, errors } : { ok: true, value: entity };
}

/**
 * 7. RecruiterReview Entity Validator
 * NOTE: Reason is mandatory for 'reject' and 'hold' (training labels), and optional for other decisions.
 */
function validateRecruiterReviewEntity(entity) {
  const errors = [];
  if (!entity || typeof entity !== "object") return { ok: false, errors: ["RecruiterReview must be an object."] };

  if (!entity.id || typeof entity.id !== "string" || !entity.id.trim()) errors.push("RecruiterReview id is required.");
  if (!entity.candidateId || typeof entity.candidateId !== "string" || !entity.candidateId.trim()) errors.push("RecruiterReview candidateId is required.");
  if (!RECRUITER_DECISIONS.includes(entity.decision)) {
    errors.push(`RecruiterReview decision must be one of: ${RECRUITER_DECISIONS.join(", ")}.`);
  }

  // Reason is mandatory for reject and hold
  if (entity.decision === "reject" || entity.decision === "hold") {
    if (!entity.reason || typeof entity.reason !== "string" || !entity.reason.trim()) {
      errors.push(`RecruiterReview reason is mandatory for decision "${entity.decision}" (training label).`);
    }
  }

  if (!entity.reviewerId || typeof entity.reviewerId !== "string" || !entity.reviewerId.trim()) {
    errors.push("RecruiterReview reviewerId is required.");
  }
  if (!isIsoDate(entity.timestamp)) errors.push("RecruiterReview timestamp must be a valid ISO date.");
  if (!isIsoDate(entity.createdAt)) errors.push("RecruiterReview createdAt must be a valid ISO date.");

  return errors.length ? { ok: false, errors } : { ok: true, value: entity };
}

/**
 * 8. AuditLogEntry Validator
 */
function validateAuditLogEntry(entry) {
  const errors = [];
  if (!entry || typeof entry !== "object") return { ok: false, errors: ["AuditLogEntry must be an object."] };

  if (!entry.id || typeof entry.id !== "string" || !entry.id.trim()) errors.push("AuditLogEntry id is required.");
  if (!entry.entityType || typeof entry.entityType !== "string" || !entry.entityType.trim()) errors.push("AuditLogEntry entityType is required.");
  if (!entry.entityId || typeof entry.entityId !== "string" || !entry.entityId.trim()) errors.push("AuditLogEntry entityId is required.");
  if (!entry.action || typeof entry.action !== "string" || !entry.action.trim()) errors.push("AuditLogEntry action is required.");
  if (!isIsoDate(entry.timestamp)) errors.push("AuditLogEntry timestamp must be a valid ISO date.");

  return errors.length ? { ok: false, errors } : { ok: true, value: entry };
}

const APPLICATION_SOURCES = ["careers", "chatbot"];
const CANDIDATE_LINK_KINDS = ["profile", "project", "other"];
const CANDIDATE_LINK_SOURCES = ["text", "pdf_annotation", "docx_hyperlink"];

/**
 * 9. Application Entity Validator
 */
function validateApplicationEntity(entity) {
  const errors = [];
  if (!entity || typeof entity !== "object") return { ok: false, errors: ["Application must be an object."] };

  if (!entity.id || typeof entity.id !== "string" || !entity.id.trim()) errors.push("Application id is required.");
  if (!entity.candidateId || typeof entity.candidateId !== "string" || !entity.candidateId.trim()) errors.push("Application candidateId is required.");
  if (!APPLICATION_SOURCES.includes(entity.source)) {
    errors.push(`Application source must be one of: ${APPLICATION_SOURCES.join(", ")}.`);
  }
  if (!isIsoDate(entity.appliedAt)) errors.push("Application appliedAt must be a valid ISO date.");
  if (!isIsoDate(entity.createdAt)) errors.push("Application createdAt must be a valid ISO date.");

  return errors.length ? { ok: false, errors } : { ok: true, value: entity };
}

/**
 * 10. CandidateLink Entity Validator
 */
function validateCandidateLinkEntity(entity) {
  const errors = [];
  if (!entity || typeof entity !== "object") return { ok: false, errors: ["CandidateLink must be an object."] };

  if (!entity.id || typeof entity.id !== "string" || !entity.id.trim()) errors.push("CandidateLink id is required.");
  if (!entity.candidateId || typeof entity.candidateId !== "string" || !entity.candidateId.trim()) errors.push("CandidateLink candidateId is required.");
  if (!entity.platform || typeof entity.platform !== "string" || !entity.platform.trim()) errors.push("CandidateLink platform is required.");
  if (!CANDIDATE_LINK_KINDS.includes(entity.kind)) {
    errors.push(`CandidateLink kind must be one of: ${CANDIDATE_LINK_KINDS.join(", ")}.`);
  }
  if (!entity.url || typeof entity.url !== "string" || !entity.url.trim()) {
    errors.push("CandidateLink url is required.");
  } else if (entity.url.length > 300) {
    errors.push("CandidateLink url must not exceed 300 characters.");
  } else {
    try {
      const parsed = new URL(entity.url);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        errors.push("CandidateLink url protocol must be http or https.");
      }
      if (parsed.username || parsed.password) {
        errors.push("CandidateLink url must not contain credentials.");
      }
      const host = parsed.hostname.toLowerCase();
      if (host === "localhost" || /^(\d{1,3}\.){3}\d{1,3}$/.test(host) || host.includes(":")) {
        errors.push("CandidateLink host must not be localhost or an IP address.");
      }
    } catch {
      errors.push("CandidateLink url must be a valid URL.");
    }
  }

  if (!CANDIDATE_LINK_SOURCES.includes(entity.source)) {
    errors.push(`CandidateLink source must be one of: ${CANDIDATE_LINK_SOURCES.join(", ")}.`);
  }
  if (!isIsoDate(entity.createdAt)) errors.push("CandidateLink createdAt must be a valid ISO date.");

  return errors.length ? { ok: false, errors } : { ok: true, value: entity };
}

/**
 * 10. Candidate Profile Entity Validator
 * Validates candidate_profiles row and profile_json payload.
 * profile_json must contain skills, experience, education, certifications only.
 * Must NOT contain name, email, phone, or links.
 */
function validateCandidateProfileEntity(entity) {
  const errors = [];
  if (!entity || typeof entity !== "object") return { ok: false, errors: ["CandidateProfile must be an object."] };

  if (!entity.id || typeof entity.id !== "string" || !entity.id.trim()) errors.push("CandidateProfile id is required.");
  if (!entity.candidateId || typeof entity.candidateId !== "string" || !entity.candidateId.trim()) {
    errors.push("CandidateProfile candidateId is required.");
  }
  if (!entity.resumeId || typeof entity.resumeId !== "string" || !entity.resumeId.trim()) {
    errors.push("CandidateProfile resumeId is required.");
  }
  if (!entity.taxonomyVersion || typeof entity.taxonomyVersion !== "string" || !entity.taxonomyVersion.trim()) {
    errors.push("CandidateProfile taxonomyVersion is required.");
  }
  if (!entity.extractorVersion || typeof entity.extractorVersion !== "string" || !entity.extractorVersion.trim()) {
    errors.push("CandidateProfile extractorVersion is required.");
  }

  let profile = entity.profileJson;
  if (typeof profile === "string") {
    try {
      profile = JSON.parse(profile);
    } catch {
      errors.push("CandidateProfile profileJson must be valid JSON.");
    }
  }

  if (profile && typeof profile === "object") {
    // Must NOT contain personal data or links
    if ("name" in profile) errors.push("CandidateProfile profileJson must not contain name.");
    if ("email" in profile) errors.push("CandidateProfile profileJson must not contain email.");
    if ("phone" in profile) errors.push("CandidateProfile profileJson must not contain phone.");
    if ("links" in profile) errors.push("CandidateProfile profileJson must not contain links.");

    if (!Array.isArray(profile.skills)) {
      errors.push("CandidateProfile profileJson.skills must be an array.");
    }
    if (profile.experience !== null && profile.experience !== undefined && typeof profile.experience !== "number") {
      errors.push("CandidateProfile profileJson.experience must be a number or null.");
    }
    if (!Array.isArray(profile.education)) {
      errors.push("CandidateProfile profileJson.education must be an array.");
    }
    if (!Array.isArray(profile.certifications)) {
      errors.push("CandidateProfile profileJson.certifications must be an array.");
    }
  } else if (!errors.length) {
    errors.push("CandidateProfile profileJson must be an object.");
  }

  if (entity.skillsFound !== undefined && (typeof entity.skillsFound !== "number" || entity.skillsFound < 0)) {
    errors.push("CandidateProfile skillsFound must be a non-negative integer.");
  }
  if (!isIsoDate(entity.createdAt)) errors.push("CandidateProfile createdAt must be a valid ISO date.");

  return errors.length ? { ok: false, errors } : { ok: true, value: entity };
}

module.exports = {
  RESUME_PROCESSING_STATUSES,
  RECRUITMENT_STAGES,
  RECRUITER_DECISIONS,
  SKILL_EVIDENCE_LEVELS,
  APPLICATION_SOURCES,
  CANDIDATE_LINK_KINDS,
  CANDIDATE_LINK_SOURCES,
  validateCandidateEntity,
  validateResumeEntity,
  validateJobEntity,
  validateCandidateSkillEntity,
  validateMatchResultEntity,
  validateRecruitmentStageEntity,
  validateRecruiterReviewEntity,
  validateAuditLogEntry,
  validateApplicationEntity,
  validateCandidateLinkEntity,
  validateCandidateProfileEntity,
};
