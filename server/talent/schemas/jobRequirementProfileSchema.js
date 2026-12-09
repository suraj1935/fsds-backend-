/**
 * Versioned Schema & Validator for JobRequirementProfile_v1.0
 * Decoupled job requirement representation consumed by the matching engine.
 */

const JOB_REQUIREMENT_PROFILE_VERSION = "1.0";
const JOB_PRIORITIES = ["low", "medium", "high", "urgent"];
const JOB_STATUSES = ["open", "closed", "draft", "archived"];
const WORK_MODES = ["", "Onsite", "Hybrid", "Remote"];
const JOB_TYPES = ["", "Full time", "Contract", "Contract to hire", "Part time", "Internship"];

const JobRequirementProfileSchema_v1 = {
  $id: "urn:fsds:talent:JobRequirementProfile:1.0",
  type: "object",
  required: [
    "schemaVersion",
    "jobId",
    "title",
    "mandatorySkills",
    "status",
    "lastUpdatedAt"
  ],
  properties: {
    schemaVersion: { type: "string", enum: [JOB_REQUIREMENT_PROFILE_VERSION] },
    jobId: { type: "string", minLength: 1 },
    title: { type: "string", minLength: 1, maxLength: 200 },
    summary: { type: "string", maxLength: 2000 },
    category: { type: "string", maxLength: 100 },
    jobType: { type: "string", enum: JOB_TYPES },
    workMode: { type: "string", enum: WORK_MODES },
    locations: {
      type: "array",
      items: { type: "string", maxLength: 100 }
    },
    experienceText: { type: "string", maxLength: 200 },
    minimumExperience: {
      oneOf: [
        { type: "number", minimum: 0 },
        { type: "null" }
      ]
    },
    maximumExperience: {
      oneOf: [
        { type: "number", minimum: 0 },
        { type: "null" }
      ]
    },
    mandatorySkills: {
      type: "array",
      items: { type: "string", minLength: 1, maxLength: 80 }
    },
    preferredSkills: {
      type: "array",
      items: { type: "string", minLength: 1, maxLength: 80 }
    },
    allSkills: {
      type: "array",
      items: { type: "string", minLength: 1, maxLength: 80 }
    },
    educationRequirements: {
      type: "array",
      items: { type: "string", maxLength: 150 }
    },
    certifications: {
      type: "array",
      items: { type: "string", maxLength: 150 }
    },
    roleResponsibilities: {
      type: "array",
      items: { type: "string", maxLength: 500 }
    },
    jobPriority: { type: "string", enum: JOB_PRIORITIES },
    status: { type: "string", enum: JOB_STATUSES },
    keywords: {
      type: "array",
      items: { type: "string", maxLength: 80 }
    },
    createdAt: { type: "string" },
    lastUpdatedAt: { type: "string" }
  }
};

/**
 * Validates a job requirement profile object against v1.0 specifications.
 * Supports numeric minimum/maximum experience (0 or more) or null (unknown).
 * Returns { ok: true, value } or { ok: false, errors: string[] }
 */
function validateJobRequirementProfile(profile) {
  const errors = [];
  if (!profile || typeof profile !== "object") {
    return { ok: false, errors: ["Job requirement profile must be an object."] };
  }

  if (profile.schemaVersion !== JOB_REQUIREMENT_PROFILE_VERSION) {
    errors.push(`schemaVersion must be "${JOB_REQUIREMENT_PROFILE_VERSION}".`);
  }

  if (!profile.jobId || typeof profile.jobId !== "string" || !profile.jobId.trim()) {
    errors.push("jobId is required and must be a non-empty string.");
  }

  if (!profile.title || typeof profile.title !== "string" || !profile.title.trim()) {
    errors.push("title is required and must be a non-empty string.");
  }

  if (!Array.isArray(profile.mandatorySkills)) {
    errors.push("mandatorySkills must be an array of strings.");
  }

  // minimumExperience: number (>= 0) or null
  if (profile.minimumExperience !== undefined && profile.minimumExperience !== null) {
    if (typeof profile.minimumExperience !== "number" || isNaN(profile.minimumExperience) || profile.minimumExperience < 0) {
      errors.push("minimumExperience must be a non-negative number or null (unknown).");
    }
  }

  // maximumExperience: number (>= 0) or null
  if (profile.maximumExperience !== undefined && profile.maximumExperience !== null) {
    if (typeof profile.maximumExperience !== "number" || isNaN(profile.maximumExperience) || profile.maximumExperience < 0) {
      errors.push("maximumExperience must be a non-negative number or null (unknown).");
    }
  }

  // If both are numbers, max cannot be less than min
  if (
    typeof profile.minimumExperience === "number" &&
    typeof profile.maximumExperience === "number" &&
    profile.maximumExperience < profile.minimumExperience
  ) {
    errors.push("maximumExperience cannot be less than minimumExperience.");
  }

  if (profile.experienceText !== undefined && typeof profile.experienceText !== "string") {
    errors.push("experienceText must be a string.");
  }

  if (profile.jobPriority && !JOB_PRIORITIES.includes(profile.jobPriority)) {
    errors.push(`jobPriority must be one of: ${JOB_PRIORITIES.join(", ")}.`);
  }

  if (!profile.status || !JOB_STATUSES.includes(profile.status)) {
    errors.push(`status must be one of: ${JOB_STATUSES.join(", ")}.`);
  }

  if (!profile.lastUpdatedAt || typeof profile.lastUpdatedAt !== "string") {
    errors.push("lastUpdatedAt must be an ISO 8601 date string.");
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, value: profile };
}

module.exports = {
  JOB_REQUIREMENT_PROFILE_VERSION,
  JOB_PRIORITIES,
  JOB_STATUSES,
  WORK_MODES,
  JOB_TYPES,
  JobRequirementProfileSchema_v1,
  validateJobRequirementProfile
};
