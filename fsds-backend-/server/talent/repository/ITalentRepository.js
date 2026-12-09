/**
 * ITalentRepository Interface Definition.
 * Defines the contract for talent persistence, deduplication, audit logging,
 * and multi-row transactional operations.
 */

class ITalentRepository {
  // Candidates
  createCandidate(candidate, actor) { throw new Error("Not implemented"); }
  getCandidateById(id) { throw new Error("Not implemented"); }
  updateCandidate(id, updates, actor) { throw new Error("Not implemented"); }
  listCandidates(filter) { throw new Error("Not implemented"); }
  findCandidateByEmailOrPhone({ email, phone }) { throw new Error("Not implemented"); }

  // Resumes
  createResume(resume, actor) { throw new Error("Not implemented"); }
  getResumeById(id) { throw new Error("Not implemented"); }
  updateResume(id, updates, actor) { throw new Error("Not implemented"); }
  listResumesByCandidateId(candidateId) { throw new Error("Not implemented"); }
  findResumeBySha256(sha256) { throw new Error("Not implemented"); }
  listResumes(filter) { throw new Error("Not implemented"); }

  // Jobs
  createJob(job, actor) { throw new Error("Not implemented"); }
  getJobById(id) { throw new Error("Not implemented"); }
  updateJob(id, updates, actor) { throw new Error("Not implemented"); }
  listJobs(filter) { throw new Error("Not implemented"); }

  // CandidateSkills
  createCandidateSkill(skill, actor) { throw new Error("Not implemented"); }
  updateCandidateSkill(id, updates, actor) { throw new Error("Not implemented"); }
  listCandidateSkills(candidateId) { throw new Error("Not implemented"); }
  deleteCandidateSkill(id, actor) { throw new Error("Not implemented"); }

  // CandidateProfiles
  saveCandidateProfile(profile, actor) { throw new Error("Not implemented"); }
  getCandidateProfileByResumeId(resumeId) { throw new Error("Not implemented"); }
  getCandidateProfileByCandidateId(candidateId) { throw new Error("Not implemented"); }
  listCandidateProfiles(candidateId) { throw new Error("Not implemented"); }

  // MatchResults
  createMatchResult(matchResult, actor) { throw new Error("Not implemented"); }
  getMatchResultById(id) { throw new Error("Not implemented"); }
  findMatchResult(candidateId, jobId, matcherVersion) { throw new Error("Not implemented"); }
  updateMatchResult(id, updates, actor) { throw new Error("Not implemented"); }
  listMatchResultsByCandidateId(candidateId) { throw new Error("Not implemented"); }
  listMatchResultsByJobId(jobId) { throw new Error("Not implemented"); }

  // RecruitmentStages
  createRecruitmentStage(stage, actor) { throw new Error("Not implemented"); }
  listRecruitmentStages(candidateId) { throw new Error("Not implemented"); }

  // RecruiterReviews
  createRecruiterReview(review, actor) { throw new Error("Not implemented"); }
  listRecruiterReviews(candidateId) { throw new Error("Not implemented"); }

  // Applications
  createApplication(application, actor) { throw new Error("Not implemented"); }
  updateApplication(id, updates, actor) { throw new Error("Not implemented"); }
  listApplicationsByCandidateId(candidateId) { throw new Error("Not implemented"); }
  findApplicationByLeadId(leadId) { throw new Error("Not implemented"); }

  // CandidateLinks
  createCandidateLinkIfNew(link, actor) { throw new Error("Not implemented"); }
  listCandidateLinks(candidateId) { throw new Error("Not implemented"); }

  // AuditLog
  createAuditEntry(entry) { throw new Error("Not implemented"); }
  listAuditEntries(filter) { throw new Error("Not implemented"); }

  // Lifecycle
  close() {}

  // Privacy
  anonymiseCandidate(id, actor) { throw new Error("Not implemented"); }
  saveAiFit(record) { throw new Error("Not implemented"); }
  getAiFit(candidateId, jobId) { throw new Error("Not implemented"); }
  listAiFitsForJob(jobId) { throw new Error("Not implemented"); }
  deleteAiFitsForCandidate(candidateId) { throw new Error("Not implemented"); }

  // Transactions
  withTransaction(workFn) { throw new Error("Not implemented"); }
  saveIntakeApplication(payload) { throw new Error("Not implemented"); }
}

module.exports = { ITalentRepository };
