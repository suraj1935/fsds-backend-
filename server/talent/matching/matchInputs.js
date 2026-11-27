"use strict";

// One place that gathers what the matcher needs from the database: every active (not erased) candidate with their
// skills, extracted profile and resume sections. The CLI (scripts/talent-match.js) and the admin match route both
// use this, so the TF-IDF corpus is identical and the same resume and job give the same score in both places.
const { parseResumeSections } = require("../extraction/profileExtractor");

function loadMatchInputs(repo) {
  const candidates = repo.listCandidates().filter((c) => !c.erasedAt && c.name !== "Erased");
  const candidateSkillsMap = new Map();
  const candidateProfilesMap = new Map();
  const resumeSectionsMap = new Map();

  for (const cand of candidates) {
    candidateSkillsMap.set(cand.id, repo.listCandidateSkills(cand.id));

    const resumes = repo.listResumesByCandidateId(cand.id);
    if (resumes.length > 0) {
      const latestResume = resumes[0];
      cand.resumeStatus = latestResume.processingStatus;

      const prof = repo.getCandidateProfileByResumeId(latestResume.id);
      if (prof && prof.profileJson) candidateProfilesMap.set(cand.id, prof.profileJson);

      const resumeText = latestResume.extractedText || latestResume.cleanedText || "";
      if (resumeText) resumeSectionsMap.set(cand.id, parseResumeSections(resumeText));
    }
  }

  return { candidates, candidateSkillsMap, candidateProfilesMap, resumeSectionsMap };
}

module.exports = { loadMatchInputs };
