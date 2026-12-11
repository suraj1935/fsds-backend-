"use strict";

const path = require("path");
const fs = require("fs");
const { extractCandidateProfile } = require("./profileExtractor");

let defaultTaxonomy = null;
function getDefaultTaxonomy() {
  if (!defaultTaxonomy) {
    require("../taxonomy/customSkills").load();
    defaultTaxonomy = require("../taxonomy/skills.json"); // the shared list, so skills staff added are read from resumes too
  }
  return defaultTaxonomy;
}

/**
 * Orchestrates profile extraction for an Extracted resume.
 * Transitions resume:
 *   - "Extracted" -> "Completed" if skills_found > 0
 *   - "Extracted" -> "Review Required" with reason "no skills detected" if skills_found === 0
 * Updates extraction_history with counts and versions only, never text.
 * Persists CandidateProfile and syncs CandidateSkills atomically.
 *
 * @param {object} params
 * @param {object} params.repository - ITalentRepository implementation
 * @param {string} params.resumeId - ID of resume to process
 * @param {object} [params.taxonomy] - Skills taxonomy (defaults to server/talent/taxonomy/skills.json)
 * @param {string} [params.actor="system"] - Audit actor
 * @returns {Promise<object>} Outcome summary
 */
async function processResumeProfile({ repository, resumeId, taxonomy, actor = "system" }) {
  if (!repository) throw new Error("repository is required");
  if (!resumeId) throw new Error("resumeId is required");

  const tax = taxonomy || getDefaultTaxonomy();
  const resume = repository.getResumeById(resumeId);
  if (!resume) {
    throw new Error(`Resume with id "${resumeId}" not found`);
  }

  // Extract profile from clean extracted text
  const profile = extractCandidateProfile(resume.extractedText || "", tax);
  const skillsFound = profile.skills.length;
  const nextStatus = skillsFound > 0 ? "Completed" : "Review Required";
  const reason = skillsFound > 0 ? null : "no skills detected";

  const historyEntry = {
    timestamp: new Date().toISOString(),
    from_status: resume.processingStatus,
    to_status: nextStatus,
    reason,
    skills_found: skillsFound,
    taxonomy_version: tax.version || "1.0.0",
    extractor_version: "1.0.0",
  };

  const newHistory = [...(resume.extractionHistory || []), historyEntry];

  let savedProfile = null;
  repository.withTransaction((tx) => {
    tx.updateResume(resume.id, {
      processingStatus: nextStatus,
      extractionHistory: newHistory,
    }, actor);

    savedProfile = tx.saveCandidateProfile({
      candidateId: resume.candidateId,
      resumeId: resume.id,
      taxonomyVersion: tax.version || "1.0.0",
      extractorVersion: "1.0.0",
      profileJson: profile,
      skillsFound,
    }, actor);
  });

  return {
    status: nextStatus,
    resumeId: resume.id,
    candidateId: resume.candidateId,
    skillsFound,
    reason,
    profile: savedProfile,
  };
}

module.exports = {
  processResumeProfile,
  getDefaultTaxonomy,
};
