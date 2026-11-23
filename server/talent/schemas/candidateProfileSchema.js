/**
 * Versioned Schema & Validator for CandidateProfile_v1.0
 * Decoupled candidate representation consumed by the matching engine.
 */

const CANDIDATE_PROFILE_VERSION = "1.0";
const EVIDENCE_LEVELS = ["mentioned", "shown_in_project", "verified_by_recruiter"];

const CandidateProfileSchema_v1 = {
  $id: "https://fsdss.com/schemas/talent/CandidateProfile_v1.0.json",
  type: "object",
  required: [
    "schemaVersion",
    "candidateId",
    "fullName",
    "contact",
    "skills",
    "createdAt",
    "updatedAt"
  ],
  properties: {
    schemaVersion: { type: "string", enum: [CANDIDATE_PROFILE_VERSION] },
    candidateId: { type: "string", minLength: 1 },
    fullName: { type: "string", minLength: 1, maxLength: 200 },
    contact: {
      type: "object",
      required: ["email"],
      properties: {
        email: { type: "string" },
        normalizedEmail: { type: "string" },
        phone: { type: "string" },
        normalizedPhone: { type: "string" },
        location: { type: "string" }
      }
    },
    headline: { type: "string", maxLength: 300 },
    summary: { type: "string", maxLength: 2000 },
    totalExperienceYears: { type: "number", minimum: 0, maximum: 60 },
    skills: {
      type: "array",
      items: {
        type: "object",
        required: ["name", "evidenceLevel"],
        properties: {
          name: { type: "string", minLength: 1, maxLength: 80 },
          evidenceLevel: { type: "string", enum: EVIDENCE_LEVELS },
          context: { type: "string", maxLength: 500 }
        }
      }
    },
    experience: {
      type: "array",
      items: {
        type: "object",
        required: ["title"],
        properties: {
          title: { type: "string", minLength: 1, maxLength: 150 },
          company: { type: "string", maxLength: 150 },
          duration: { type: "string", maxLength: 100 },
          description: { type: "string", maxLength: 2000 }
        }
      }
    },
    education: {
      type: "array",
      items: {
        type: "object",
        required: ["degree"],
        properties: {
          degree: { type: "string", minLength: 1, maxLength: 150 },
          institution: { type: "string", maxLength: 150 },
          year: { type: "string", maxLength: 20 }
        }
      }
    },
    certifications: {
      type: "array",
      items: { type: "string", maxLength: 150 }
    },
    createdAt: { type: "string" },
    updatedAt: { type: "string" }
  }
};

/**
 * Validates a candidate profile object against v1.0 specifications.
 * Returns { ok: true, value } or { ok: false, errors: string[] }
 */
function validateCandidateProfile(profile) {
  const errors = [];
  if (!profile || typeof profile !== "object") {
    return { ok: false, errors: ["Profile must be an object."] };
  }

  if (profile.schemaVersion !== CANDIDATE_PROFILE_VERSION) {
    errors.push(`schemaVersion must be "${CANDIDATE_PROFILE_VERSION}".`);
  }

  if (!profile.candidateId || typeof profile.candidateId !== "string" || !profile.candidateId.trim()) {
    errors.push("candidateId is required and must be a non-empty string.");
  }

  if (!profile.fullName || typeof profile.fullName !== "string" || !profile.fullName.trim()) {
    errors.push("fullName is required and must be a non-empty string.");
  }

  if (!profile.contact || typeof profile.contact !== "object") {
    errors.push("contact object is required.");
  } else {
    if (!profile.contact.email || typeof profile.contact.email !== "string") {
      errors.push("contact.email is required.");
    }
  }

  if (!Array.isArray(profile.skills)) {
    errors.push("skills must be an array.");
  } else {
    profile.skills.forEach((skill, index) => {
      if (!skill || typeof skill !== "object") {
        errors.push(`skills[${index}] must be an object.`);
      } else {
        if (!skill.name || typeof skill.name !== "string" || !skill.name.trim()) {
          errors.push(`skills[${index}].name is required.`);
        }
        if (!EVIDENCE_LEVELS.includes(skill.evidenceLevel)) {
          errors.push(`skills[${index}].evidenceLevel must be one of: ${EVIDENCE_LEVELS.join(", ")}.`);
        }
      }
    });
  }

  if (profile.totalExperienceYears !== undefined && (typeof profile.totalExperienceYears !== "number" || isNaN(profile.totalExperienceYears) || profile.totalExperienceYears < 0)) {
    errors.push("totalExperienceYears must be a non-negative number.");
  }

  if (!profile.createdAt || typeof profile.createdAt !== "string") {
    errors.push("createdAt must be an ISO 8601 date string.");
  }
  if (!profile.updatedAt || typeof profile.updatedAt !== "string") {
    errors.push("updatedAt must be an ISO 8601 date string.");
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, value: profile };
}

module.exports = {
  CANDIDATE_PROFILE_VERSION,
  EVIDENCE_LEVELS,
  CandidateProfileSchema_v1,
  validateCandidateProfile
};
