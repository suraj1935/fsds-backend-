/**
 * In-Memory Implementation of ITalentRepository for hermetic, sub-second testing.
 * Enforces the identical validation rules, duplicate constraints, audit append-only rules,
 * and rollback guarantees as the SQLite repository.
 */

const crypto = require("crypto");
const { ITalentRepository } = require("./ITalentRepository");
const { normalizeEmail, normalizePhone } = require("../utils/normalizers");
const {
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
} = require("../schemas");

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

class InMemoryTalentRepository extends ITalentRepository {
  constructor() {
    super();
    this.candidates = new Map();
    this.resumes = new Map();
    this.jobs = new Map();
    this.candidateSkills = new Map();
    this.matchResults = new Map();
    this.recruitmentStages = new Map();
    this.recruiterReviews = new Map();
    this.applications = new Map();
    this.candidateLinks = new Map();
    this.candidateProfiles = new Map();
    this.settings = new Map();
    this.aiFits = new Map();
    this.auditLog = [];
  }

  close() {}

  // --- Transactions ---
  withTransaction(workFn) {
    const snapshot = {
      candidates: new Map([...this.candidates].map(([k, v]) => [k, clone(v)])),
      resumes: new Map([...this.resumes].map(([k, v]) => [k, clone(v)])),
      jobs: new Map([...this.jobs].map(([k, v]) => [k, clone(v)])),
      candidateSkills: new Map([...this.candidateSkills].map(([k, v]) => [k, clone(v)])),
      matchResults: new Map([...this.matchResults].map(([k, v]) => [k, clone(v)])),
      recruitmentStages: new Map([...this.recruitmentStages].map(([k, v]) => [k, clone(v)])),
      recruiterReviews: new Map([...this.recruiterReviews].map(([k, v]) => [k, clone(v)])),
      applications: new Map([...this.applications].map(([k, v]) => [k, clone(v)])),
      candidateLinks: new Map([...this.candidateLinks].map(([k, v]) => [k, clone(v)])),
      candidateProfiles: new Map([...this.candidateProfiles].map(([k, v]) => [k, clone(v)])),
      aiFits: new Map([...this.aiFits].map(([k, v]) => [k, clone(v)])),
      auditLog: [...this.auditLog].map(clone),
    };

    try {
      return workFn(this);
    } catch (err) {
      // Rollback to snapshot
      this.candidates = snapshot.candidates;
      this.resumes = snapshot.resumes;
      this.jobs = snapshot.jobs;
      this.candidateSkills = snapshot.candidateSkills;
      this.matchResults = snapshot.matchResults;
      this.recruitmentStages = snapshot.recruitmentStages;
      this.recruiterReviews = snapshot.recruiterReviews;
      this.applications = snapshot.applications;
      this.candidateLinks = snapshot.candidateLinks;
      this.candidateProfiles = snapshot.candidateProfiles;
      this.aiFits = snapshot.aiFits;
      this.auditLog = snapshot.auditLog;
      throw err;
    }
  }

  // --- Audit Log ---
  createAuditEntry(entry) {
    const now = new Date().toISOString();
    const record = {
      id: entry.id || crypto.randomUUID(),
      entityType: entry.entityType,
      entityId: entry.entityId,
      action: entry.action,
      changes: clone(entry.changes || {}),
      actor: entry.actor || "system",
      timestamp: entry.timestamp || now,
    };

    const val = validateAuditLogEntry(record);
    if (!val.ok) {
      throw new Error(`AuditLogEntry validation failed: ${val.errors.join("; ")}`);
    }

    this.auditLog.push(record);
    return clone(record);
  }

  listAuditEntries({ entityType, entityId } = {}) {
    return this.auditLog
      .filter((e) => {
        if (entityType && e.entityType !== entityType) return false;
        if (entityId && e.entityId !== entityId) return false;
        return true;
      })
      .map(clone)
      .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  }

  // --- Candidates ---
  createCandidate(candidate, actor = "system") {
    const now = new Date().toISOString();
    const record = {
      id: candidate.id || crypto.randomUUID(),
      name: candidate.name,
      email: candidate.email || "",
      normalizedEmail: candidate.normalizedEmail || normalizeEmail(candidate.email),
      phone: candidate.phone || "",
      normalizedPhone: candidate.normalizedPhone || normalizePhone(candidate.phone),
      currentTitle: candidate.currentTitle || "",
      experienceYears: candidate.experienceYears !== undefined ? candidate.experienceYears : null,
      location: candidate.location || "",
      status: candidate.status || "active",
      erasedAt: candidate.erasedAt || null,
      resourcePoolVisible: candidate.resourcePoolVisible === true,
      createdAt: candidate.createdAt || now,
      updatedAt: candidate.updatedAt || now,
    };

    const val = validateCandidateEntity(record);
    if (!val.ok) {
      throw new Error(`Candidate validation failed: ${val.errors.join("; ")}`);
    }

    // Check unique partial index constraints
    for (const existing of this.candidates.values()) {
      if (
        record.normalizedEmail &&
        existing.normalizedEmail &&
        existing.normalizedEmail === record.normalizedEmail &&
        existing.id !== record.id
      ) {
        throw new Error(`UNIQUE constraint failed: candidates.normalized_email "${record.normalizedEmail}"`);
      }
      if (
        record.normalizedPhone &&
        existing.normalizedPhone &&
        existing.normalizedPhone === record.normalizedPhone &&
        existing.id !== record.id
      ) {
        throw new Error(`UNIQUE constraint failed: candidates.normalized_phone "${record.normalizedPhone}"`);
      }
    }

    this.candidates.set(record.id, clone(record));

    this.createAuditEntry({
      entityType: "Candidate",
      entityId: record.id,
      action: "create",
      // Store only field names, never personal data values.
      changes: { fields: Object.keys(record).filter((k) => k !== "id"), entityId: record.id },
      actor,
    });

    return clone(record);
  }

  getCandidateById(id) {
    if (!id || !this.candidates.has(id)) return null;
    return clone(this.candidates.get(id));
  }

  updateCandidate(id, updates, actor = "system") {
    const existing = this.getCandidateById(id);
    if (!existing) {
      throw new Error(`Candidate with id "${id}" not found.`);
    }

    const now = new Date().toISOString();
    const updated = {
      ...existing,
      ...updates,
      id: existing.id,
      erasedAt: updates.erasedAt !== undefined ? updates.erasedAt : existing.erasedAt,
      createdAt: existing.createdAt,
      updatedAt: now,
    };

    if (updates.email !== undefined && updates.normalizedEmail === undefined) {
      updated.normalizedEmail = normalizeEmail(updates.email);
    }
    if (updates.phone !== undefined && updates.normalizedPhone === undefined) {
      updated.normalizedPhone = normalizePhone(updates.phone);
    }

    const val = validateCandidateEntity(updated);
    if (!val.ok) {
      throw new Error(`Candidate validation failed: ${val.errors.join("; ")}`);
    }

    // Check unique partial index constraints
    for (const other of this.candidates.values()) {
      if (other.id === id) continue;
      if (
        updated.normalizedEmail &&
        other.normalizedEmail &&
        other.normalizedEmail === updated.normalizedEmail
      ) {
        throw new Error(`UNIQUE constraint failed: candidates.normalized_email "${updated.normalizedEmail}"`);
      }
      if (
        updated.normalizedPhone &&
        other.normalizedPhone &&
        other.normalizedPhone === updated.normalizedPhone
      ) {
        throw new Error(`UNIQUE constraint failed: candidates.normalized_phone "${updated.normalizedPhone}"`);
      }
    }

    this.candidates.set(id, clone(updated));

    this.createAuditEntry({
      entityType: "Candidate",
      entityId: id,
      action: "update",
      // Store only the names of fields that were updated, never their values.
      changes: { fields: Object.keys(updates), entityId: id },
      actor,
    });

    return clone(updated);
  }

  listCandidates({ status, search } = {}) {
    let list = Array.from(this.candidates.values());
    if (status) {
      list = list.filter((c) => c.status === status);
    }
    if (search) {
      const q = search.toLowerCase();
      list = list.filter(
        (c) =>
          (c.name && c.name.toLowerCase().includes(q)) ||
          (c.normalizedEmail && c.normalizedEmail.toLowerCase().includes(q)) ||
          (c.currentTitle && c.currentTitle.toLowerCase().includes(q))
      );
    }
    return list.map(clone).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  findCandidateByEmailOrPhone({ email, phone }) {
    const byEmail = this._findByNormEmail(normalizeEmail(email));
    const byPhone = this._findByNormPhone(normalizePhone(phone));
    if (byEmail) return byEmail;
    if (byPhone) return byPhone;
    return null;
  }

  /** Internal helper: find candidate by exact normalised email. */
  _findByNormEmail(normEmail) {
    if (!normEmail) return null;
    for (const c of this.candidates.values()) {
      if (c.normalizedEmail && c.normalizedEmail === normEmail) return clone(c);
    }
    return null;
  }

  /** Internal helper: find candidate by exact normalised phone. */
  _findByNormPhone(normPhone) {
    if (!normPhone) return null;
    for (const c of this.candidates.values()) {
      if (c.normalizedPhone && c.normalizedPhone === normPhone) return clone(c);
    }
    return null;
  }

  /**
   * Erases personal fields on a candidate while preserving ids, stages, and decisions.
   * Runs atomically via snapshot rollback. Physical file deletion is a separate step.
   * Returns { candidate, storagePathsToDelete }.
   */
  anonymiseCandidate(id, actor = "system") {
    return this.withTransaction((repo) => {
      const existing = repo.getCandidateById(id);
      if (!existing) {
        throw new Error(`Candidate with id "${id}" not found.`);
      }
      const now = new Date().toISOString();

      // 1. Candidate
      const erased = {
        ...existing,
        name: "Erased",
        email: "",
        normalizedEmail: "",
        phone: "",
        normalizedPhone: "",
        currentTitle: "",
        location: "",
        erasedAt: now,
        updatedAt: now,
      };
      repo.candidates.set(id, clone(erased));

      repo.deleteAiFitsForCandidate(id);

      // 2. Resumes
      const storagePathsToDelete = [];
      for (const r of repo.resumes.values()) {
        if (r.candidateId !== id) continue;
        if (r.storagePath) {
          storagePathsToDelete.push(r.storagePath);
        }
        const erasedResume = {
          ...r,
          extractedText: "",
          originalFilename: "erased",
          safeFilename: "erased",
          extractionHistory: [],
          updatedAt: now,
        };
        repo.resumes.set(r.id, clone(erasedResume));
        repo.createAuditEntry({
          entityType: "Resume",
          entityId: r.id,
          action: "anonymise",
          changes: { fields: ["extractedText", "originalFilename", "safeFilename", "extractionHistory"], entityId: r.id },
          actor,
        });
      }

      // 3. RecruitmentStages: blank notes
      for (const s of repo.recruitmentStages.values()) {
        if (s.candidateId !== id) continue;
        s.notes = "";
        s.updatedAt = now;
      }

      // 4. RecruiterReviews: blank notes; reason set to 'erased' for reject/hold
      for (const rev of repo.recruiterReviews.values()) {
        if (rev.candidateId !== id) continue;
        rev.notes = "";
        rev.reason = (rev.decision === "reject" || rev.decision === "hold") ? "erased" : "";
      }

      // 5. CandidateSkills: set sourceLocation to null
      for (const sk of repo.candidateSkills.values()) {
        if (sk.candidateId !== id) continue;
        sk.sourceLocation = null;
        sk.updatedAt = now;
      }

      // 6. MatchResults: set evidence and concerns to []
      for (const m of repo.matchResults.values()) {
        if (m.candidateId !== id) continue;
        m.evidence = [];
        m.concerns = [];
      }

      // 7. Applications: blank roleText to '', collect distinct lead_ids
      const leadIdsToDelete = [];
      const seenLeads = new Set();
      for (const app of repo.applications.values()) {
        if (app.candidateId === id) {
          if (app.leadId && !seenLeads.has(app.leadId)) {
            seenLeads.add(app.leadId);
            leadIdsToDelete.push(app.leadId);
          }
          app.roleText = "";
        }
      }

      // 8. CandidateLinks: delete all links for this candidate
      for (const [linkId, link] of repo.candidateLinks.entries()) {
        if (link.candidateId === id) {
          repo.candidateLinks.delete(linkId);
        }
      }

      // 9. CandidateProfiles: delete all profiles for this candidate
      for (const [profId, prof] of repo.candidateProfiles.entries()) {
        if (prof.candidateId === id) {
          repo.candidateProfiles.delete(profId);
        }
      }

      // 10. Candidate audit entry
      repo.createAuditEntry({
        entityType: "Candidate",
        entityId: id,
        action: "anonymise",
        changes: {
          fields: [
            "name",
            "email",
            "normalizedEmail",
            "phone",
            "normalizedPhone",
            "currentTitle",
            "location",
            "erasedAt",
            "candidateLinks",
            "candidateProfiles",
          ],
          entityId: id,
        },
        actor,
      });

      return {
        candidate: clone(erased),
        storagePathsToDelete,
        leadIdsToDelete,
      };
    });
  }

  // --- Resumes ---
  createResume(resume, actor = "system") {
    const now = new Date().toISOString();
    const record = {
      id: resume.id || crypto.randomUUID(),
      candidateId: resume.candidateId,
      originalFilename: resume.originalFilename,
      safeFilename: resume.safeFilename || resume.originalFilename,
      storagePath: resume.storagePath,
      mimeType: resume.mimeType,
      fileSizeBytes: Number(resume.fileSizeBytes || 0),
      sha256: resume.sha256,
      extractedText: resume.extractedText || "",
      extractionHistory: clone(Array.isArray(resume.extractionHistory) ? resume.extractionHistory : []),
      processingStatus: resume.processingStatus || "Uploaded",
      createdAt: resume.createdAt || now,
      updatedAt: resume.updatedAt || now,
    };

    const val = validateResumeEntity(record);
    if (!val.ok) {
      throw new Error(`Resume validation failed: ${val.errors.join("; ")}`);
    }

    this.resumes.set(record.id, clone(record));

    this.createAuditEntry({
      entityType: "Resume",
      entityId: record.id,
      action: "create",
      changes: { candidateId: record.candidateId, filename: record.originalFilename, status: record.processingStatus },
      actor,
    });

    return clone(record);
  }

  getResumeById(id) {
    if (!id || !this.resumes.has(id)) return null;
    return clone(this.resumes.get(id));
  }

  updateResume(id, updates, actor = "system") {
    const existing = this.getResumeById(id);
    if (!existing) {
      throw new Error(`Resume with id "${id}" not found.`);
    }

    const now = new Date().toISOString();
    const updated = {
      ...existing,
      ...updates,
      id: existing.id,
      candidateId: existing.candidateId,
      createdAt: existing.createdAt,
      updatedAt: now,
    };

    const val = validateResumeEntity(updated);
    if (!val.ok) {
      throw new Error(`Resume validation failed: ${val.errors.join("; ")}`);
    }

    this.resumes.set(id, clone(updated));

    this.createAuditEntry({
      entityType: "Resume",
      entityId: id,
      action: "update",
      // Store only field names, never extractedText or personal values.
      changes: { fields: Object.keys(updates), entityId: id },
      actor,
    });

    return clone(updated);
  }

  listResumesByCandidateId(candidateId) {
    if (!candidateId) return [];
    return Array.from(this.resumes.values())
      .filter((r) => r.candidateId === candidateId)
      .map(clone)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  findResumeBySha256(sha256) {
    if (!sha256) return null;
    for (const r of this.resumes.values()) {
      if (r.sha256 === sha256) {
        return clone(r);
      }
    }
    return null;
  }

  listResumes({ status, limit, candidateId } = {}) {
    let items = Array.from(this.resumes.values());
    if (status) {
      items = items.filter((r) => r.processingStatus === status);
    }
    if (candidateId) {
      items = items.filter((r) => r.candidateId === candidateId);
    }
    items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    if (typeof limit === "number" && limit > 0) {
      items = items.slice(0, limit);
    }
    return items.map((r) => clone(r));
  }

  // --- Jobs ---
  createJob(job, actor = "system") {
    const now = new Date().toISOString();
    const record = {
      id: job.id || crypto.randomUUID(),
      title: job.title,
      summary: job.summary || "",
      category: job.category || "",
      jobType: job.jobType || "",
      workMode: job.workMode || "",
      locations: clone(Array.isArray(job.locations) ? job.locations : []),
      experienceText: job.experienceText || "",
      minimumExperience: job.minimumExperience !== undefined ? job.minimumExperience : null,
      maximumExperience: job.maximumExperience !== undefined ? job.maximumExperience : null,
      skills: clone(Array.isArray(job.skills) ? job.skills : []),
      mandatorySkills: clone(Array.isArray(job.mandatorySkills) ? job.mandatorySkills : []),
      preferredSkills: clone(Array.isArray(job.preferredSkills) ? job.preferredSkills : []),
      experienceSkills: clone(Array.isArray(job.experienceSkills) ? job.experienceSkills : []),
      experienceSkillsSet: Boolean(job.experienceSkillsSet),
      educationRequirements: clone(Array.isArray(job.educationRequirements) ? job.educationRequirements : []),
      certifications: clone(Array.isArray(job.certifications) ? job.certifications : []),
      roleResponsibilities: clone(Array.isArray(job.roleResponsibilities) ? job.roleResponsibilities : []),
      jobPriority: job.jobPriority || null,
      status: job.status || "open",
      keywords: clone(Array.isArray(job.keywords) ? job.keywords : []),
      lastUpdatedAt: job.lastUpdatedAt || now,
      createdAt: job.createdAt || now,
      updatedAt: job.updatedAt || now,
    };

    const val = validateJobEntity(record);
    if (!val.ok) {
      throw new Error(`Job validation failed: ${val.errors.join("; ")}`);
    }

    this.jobs.set(record.id, clone(record));

    this.createAuditEntry({
      entityType: "Job",
      entityId: record.id,
      action: "create",
      changes: { title: record.title, status: record.status },
      actor,
    });

    return clone(record);
  }

  getJobById(id) {
    if (!id || !this.jobs.has(id)) return null;
    return clone(this.jobs.get(id));
  }

  updateJob(id, updates, actor = "system") {
    const existing = this.getJobById(id);
    if (!existing) {
      throw new Error(`Job with id "${id}" not found.`);
    }

    const now = new Date().toISOString();
    const updated = {
      ...existing,
      ...updates,
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: now,
      lastUpdatedAt: updates.lastUpdatedAt || now,
    };

    const val = validateJobEntity(updated);
    if (!val.ok) {
      throw new Error(`Job validation failed: ${val.errors.join("; ")}`);
    }

    this.jobs.set(id, clone(updated));

    this.createAuditEntry({
      entityType: "Job",
      entityId: id,
      action: "update",
      changes: { fields: Object.keys(updates), entityId: id },
      actor,
    });

    return clone(updated);
  }

  listJobs({ status, category } = {}) {
    let list = Array.from(this.jobs.values());
    if (status) {
      list = list.filter((j) => j.status === status);
    }
    if (category) {
      list = list.filter((j) => j.category === category);
    }
    return list.map(clone).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  // --- CandidateSkills ---
  createCandidateSkill(skill, actor = "system") {
    const now = new Date().toISOString();
    const record = {
      id: skill.id || crypto.randomUUID(),
      candidateId: skill.candidateId,
      resumeId: skill.resumeId || null,
      skill: skill.skill,
      levelOfEvidence: skill.levelOfEvidence || "mentioned",
      sourceLocation: skill.sourceLocation !== undefined ? skill.sourceLocation : null,
      createdAt: skill.createdAt || now,
      updatedAt: skill.updatedAt || now,
    };

    const val = validateCandidateSkillEntity(record);
    if (!val.ok) {
      throw new Error(`CandidateSkill validation failed: ${val.errors.join("; ")}`);
    }

    this.candidateSkills.set(record.id, clone(record));

    this.createAuditEntry({
      entityType: "CandidateSkill",
      entityId: record.id,
      action: "create",
      changes: { candidateId: record.candidateId, skill: record.skill, evidence: record.levelOfEvidence },
      actor,
    });

    return clone(record);
  }

  listCandidateSkills(candidateId) {
    if (!candidateId) return [];
    return Array.from(this.candidateSkills.values())
      .filter((s) => s.candidateId === candidateId)
      .map(clone)
      .sort((a, b) => a.skill.localeCompare(b.skill));
  }

  deleteCandidateSkill(id, actor = "system") {
    const existing = this.candidateSkills.get(id);
    if (!existing) return false;

    this.candidateSkills.delete(id);

    this.createAuditEntry({
      entityType: "CandidateSkill",
      entityId: id,
      action: "delete",
      changes: { skill: existing.skill, candidateId: existing.candidateId },
      actor,
    });

    return true;
  }

  updateCandidateSkill(id, updates, actor = "system") {
    const existing = this.candidateSkills.get(id);
    if (!existing) return null;

    const updated = {
      ...existing,
      ...updates,
      id: existing.id,
      candidateId: existing.candidateId,
      skill: existing.skill,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    };

    const val = validateCandidateSkillEntity(updated);
    if (!val.ok) {
      throw new Error(`CandidateSkill validation failed: ${val.errors.join("; ")}`);
    }

    this.candidateSkills.set(id, clone(updated));

    this.createAuditEntry({
      entityType: "CandidateSkill",
      entityId: id,
      action: "update",
      changes: {
        fields: Object.keys(updates),
        entityId: id,
      },
      actor,
    });

    return clone(updated);
  }

  // --- MatchResults ---
  createMatchResult(matchResult, actor = "system") {
    const now = new Date().toISOString();
    const record = {
      id: matchResult.id || crypto.randomUUID(),
      candidateId: matchResult.candidateId,
      jobId: matchResult.jobId,
      overallScore: Number(matchResult.overallScore),
      scoreBreakdown: clone(matchResult.scoreBreakdown || {}),
      matchedSkills: clone(Array.isArray(matchResult.matchedSkills) ? matchResult.matchedSkills : []),
      missingMandatorySkills: clone(Array.isArray(matchResult.missingMandatorySkills) ? matchResult.missingMandatorySkills : []),
      evidence: clone(Array.isArray(matchResult.evidence) ? matchResult.evidence : []),
      concerns: clone(Array.isArray(matchResult.concerns) ? matchResult.concerns : []),
      matcherVersion: matchResult.matcherVersion,
      createdAt: matchResult.createdAt || now,
    };

    const val = validateMatchResultEntity(record);
    if (!val.ok) {
      throw new Error(`MatchResult validation failed: ${val.errors.join("; ")}`);
    }

    this.matchResults.set(record.id, clone(record));

    this.createAuditEntry({
      entityType: "MatchResult",
      entityId: record.id,
      action: "create",
      changes: { candidateId: record.candidateId, jobId: record.jobId, score: record.overallScore },
      actor,
    });

    return clone(record);
  }

  getMatchResultById(id) {
    if (!id || !this.matchResults.has(id)) return null;
    return clone(this.matchResults.get(id));
  }

  findMatchResult(candidateId, jobId, matcherVersion) {
    if (!candidateId || !jobId || !matcherVersion) return null;
    for (const m of this.matchResults.values()) {
      if (m.candidateId === candidateId && m.jobId === jobId && m.matcherVersion === matcherVersion) {
        return clone(m);
      }
    }
    return null;
  }

  updateMatchResult(id, updates, actor = "system") {
    const existing = this.getMatchResultById(id);
    if (!existing) {
      throw new Error(`MatchResult with id "${id}" not found.`);
    }

    const updated = {
      ...existing,
      ...updates,
      id: existing.id,
      candidateId: existing.candidateId,
      jobId: existing.jobId,
      matcherVersion: existing.matcherVersion,
      createdAt: existing.createdAt,
    };

    const val = validateMatchResultEntity(updated);
    if (!val.ok) {
      throw new Error(`MatchResult validation failed: ${val.errors.join("; ")}`);
    }

    this.matchResults.set(id, clone(updated));

    this.createAuditEntry({
      entityType: "MatchResult",
      entityId: id,
      action: "update",
      changes: { fields: Object.keys(updates), entityId: id },
      actor,
    });

    return clone(updated);
  }

  listMatchResultsByCandidateId(candidateId) {
    if (!candidateId) return [];
    return Array.from(this.matchResults.values())
      .filter((m) => m.candidateId === candidateId)
      .map(clone)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  listMatchResultsByJobId(jobId) {
    if (!jobId) return [];
    return Array.from(this.matchResults.values())
      .filter((m) => m.jobId === jobId)
      .map(clone)
      .sort((a, b) => b.overallScore - a.overallScore);
  }

  // --- RecruitmentStages ---
  createRecruitmentStage(stage, actor = "system") {
    const now = new Date().toISOString();
    const record = {
      id: stage.id || crypto.randomUUID(),
      candidateId: stage.candidateId,
      jobId: stage.jobId || null,
      stage: stage.stage,
      notes: stage.notes || "",
      createdBy: stage.createdBy || actor,
      timestamp: stage.timestamp || now,
      createdAt: stage.createdAt || now,
      updatedAt: stage.updatedAt || now,
    };

    const val = validateRecruitmentStageEntity(record);
    if (!val.ok) {
      throw new Error(`RecruitmentStage validation failed: ${val.errors.join("; ")}`);
    }

    this.recruitmentStages.set(record.id, clone(record));

    this.createAuditEntry({
      entityType: "RecruitmentStage",
      entityId: record.id,
      action: "create",
      changes: { candidateId: record.candidateId, stage: record.stage },
      actor,
    });

    return clone(record);
  }

  listRecruitmentStages(candidateId) {
    if (!candidateId) return [];
    return Array.from(this.recruitmentStages.values())
      .filter((s) => s.candidateId === candidateId)
      .map(clone)
      .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  }

  // --- RecruiterReviews ---
  createRecruiterReview(review, actor = "system") {
    const now = new Date().toISOString();
    const record = {
      id: review.id || crypto.randomUUID(),
      candidateId: review.candidateId,
      jobId: review.jobId || null,
      decision: review.decision,
      reason: review.reason || "",
      notes: review.notes || "",
      reviewerId: review.reviewerId || actor,
      timestamp: review.timestamp || now,
      createdAt: review.createdAt || now,
    };

    const val = validateRecruiterReviewEntity(record);
    if (!val.ok) {
      throw new Error(`RecruiterReview validation failed: ${val.errors.join("; ")}`);
    }

    this.recruiterReviews.set(record.id, clone(record));

    this.createAuditEntry({
      entityType: "RecruiterReview",
      entityId: record.id,
      action: "create",
      changes: { candidateId: record.candidateId, decision: record.decision, reason: record.reason },
      actor: record.reviewerId,
    });

    return clone(record);
  }

  listRecruiterReviews(candidateId) {
    if (!candidateId) return [];
    return Array.from(this.recruiterReviews.values())
      .filter((r) => r.candidateId === candidateId)
      .map(clone)
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }

  // --- Applications ---
  createApplication(application, actor = "system") {
    const now = new Date().toISOString();
    const record = {
      id: application.id || crypto.randomUUID(),
      candidateId: application.candidateId,
      leadId: application.leadId || null,
      source: application.source,
      roleText: application.roleText || "",
      jobId: application.jobId || null,
      resumeId: application.resumeId || null,
      appliedAt: application.appliedAt || now,
      createdAt: application.createdAt || now,
    };

    const val = validateApplicationEntity(record);
    if (!val.ok) {
      throw new Error(`Application validation failed: ${val.errors.join("; ")}`);
    }

    // Check unique partial index constraint on leadId
    if (record.leadId) {
      for (const existing of this.applications.values()) {
        if (existing.leadId && existing.leadId === record.leadId && existing.id !== record.id) {
          throw new Error(`UNIQUE constraint failed: applications.lead_id "${record.leadId}"`);
        }
      }
    }

    this.applications.set(record.id, clone(record));

    this.createAuditEntry({
      entityType: "Application",
      entityId: record.id,
      action: "create",
      changes: { candidateId: record.candidateId, leadId: record.leadId },
      actor,
    });

    return clone(record);
  }

  updateApplication(id, { roleText, appliedAt, resumeId }, actor = "system") {
    const a = this.applications.get(id);
    if (!a) return;
    this.applications.set(id, { ...a, roleText, appliedAt, resumeId: resumeId || null });
    this.createAuditEntry({ entityType: "Application", entityId: id, action: "update", changes: { fields: ["roleText", "appliedAt", "resumeId"] }, actor });
  }

  listApplicationsByCandidateId(candidateId) {
    if (!candidateId) return [];
    return Array.from(this.applications.values())
      .filter((a) => a.candidateId === candidateId)
      .map(clone)
      .sort((a, b) => b.appliedAt.localeCompare(a.appliedAt));
  }

  findApplicationByLeadId(leadId) {
    if (!leadId) return null;
    for (const a of this.applications.values()) {
      if (a.leadId === leadId) return clone(a);
    }
    return null;
  }

  // --- CandidateLinks ---
  createCandidateLinkIfNew(link, actor = "system") {
    for (const existing of this.candidateLinks.values()) {
      if (existing.candidateId === link.candidateId && existing.url === link.url) {
        return { link: clone(existing), created: false };
      }
    }

    const now = new Date().toISOString();
    const record = {
      id: link.id || crypto.randomUUID(),
      candidateId: link.candidateId,
      resumeId: link.resumeId || null,
      platform: link.platform,
      kind: link.kind || "other",
      url: link.url,
      handle: link.handle || null,
      source: link.source || "text",
      createdAt: link.createdAt || now,
    };

    const val = validateCandidateLinkEntity(record);
    if (!val.ok) {
      throw new Error(`CandidateLink validation failed: ${val.errors.join("; ")}`);
    }

    this.candidateLinks.set(record.id, clone(record));

    this.createAuditEntry({
      entityType: "CandidateLink",
      entityId: record.id,
      action: "create",
      changes: { candidateId: record.candidateId, platform: record.platform, kind: record.kind },
      actor,
    });

    return { link: clone(record), created: true };
  }

  listCandidateLinks(candidateId) {
    if (!candidateId) return [];
    return Array.from(this.candidateLinks.values())
      .filter((l) => l.candidateId === candidateId)
      .map(clone)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  findCandidateLinkByUrl(url) {
    if (!url) return null;
    for (const l of this.candidateLinks.values()) {
      if (l.url === url) return clone(l);
    }
    return null;
  }

  // --- CandidateProfiles ---
  saveCandidateProfile(profileData, actor = "system") {
    return this.withTransaction((repo) => {
      const now = new Date().toISOString();
      const profileJson = typeof profileData.profileJson === "string"
        ? JSON.parse(profileData.profileJson)
        : (profileData.profileJson || {});

      // 1. Upsert candidate_profiles by resumeId
      let existing = null;
      for (const p of repo.candidateProfiles.values()) {
        if (p.resumeId === profileData.resumeId) {
          existing = p;
          break;
        }
      }

      const record = {
        id: existing ? existing.id : (profileData.id || crypto.randomUUID()),
        candidateId: profileData.candidateId,
        resumeId: profileData.resumeId,
        taxonomyVersion: profileData.taxonomyVersion || "1.0.0",
        extractorVersion: profileData.extractorVersion || "1.0.0",
        profileJson: clone(profileJson),
        skillsFound: Number(profileData.skillsFound !== undefined ? profileData.skillsFound : (profileJson.skills ? profileJson.skills.length : 0)),
        createdAt: existing ? existing.createdAt : (profileData.createdAt || now),
      };

      const val = validateCandidateProfileEntity(record);
      if (!val.ok) {
        throw new Error(`CandidateProfile validation failed: ${val.errors.join("; ")}`);
      }

      repo.candidateProfiles.set(record.id, clone(record));

      // 2. Candidate skills: atomic sync
      // Re-running on the same resume replaces that resume's non-verified skills
      for (const [sId, s] of Array.from(repo.candidateSkills.entries())) {
        if (s.candidateId === record.candidateId && s.resumeId === record.resumeId && s.levelOfEvidence !== "verified_by_recruiter") {
          repo.candidateSkills.delete(sId);
        }
      }

      const existingSkills = repo.listCandidateSkills(record.candidateId);
      const existingMap = new Map();
      for (const s of existingSkills) {
        existingMap.set(s.skill.toLowerCase(), s);
      }

      const rank = {
        mentioned: 1,
        shown_in_project: 2,
        verified_by_recruiter: 3,
      };

      const extractedSkills = Array.isArray(profileJson.skills) ? profileJson.skills : [];
      for (const item of extractedSkills) {
        const skillName = item.skill;
        const newEvidence = item.levelOfEvidence || "mentioned";
        const sourceLoc = item.sourceLocation || "Skills";
        const key = skillName.toLowerCase();

        if (existingMap.has(key)) {
          const current = existingMap.get(key);
          if (current.levelOfEvidence === "verified_by_recruiter") {
            continue;
          }
          if (rank[newEvidence] > rank[current.levelOfEvidence]) {
            repo.updateCandidateSkill(current.id, {
              levelOfEvidence: newEvidence,
              sourceLocation: sourceLoc,
              resumeId: record.resumeId,
            }, actor);
            existingMap.set(key, { ...current, levelOfEvidence: newEvidence, sourceLocation: sourceLoc, resumeId: record.resumeId });
          }
        } else {
          const created = repo.createCandidateSkill({
            candidateId: record.candidateId,
            resumeId: record.resumeId,
            skill: skillName,
            levelOfEvidence: newEvidence,
            sourceLocation: sourceLoc,
          }, actor);
          existingMap.set(key, created);
        }
      }

      // 3. Update candidate experience_years if candidate.experienceYears is null/undefined
      if (profileJson.experience !== null && profileJson.experience !== undefined && typeof profileJson.experience === "number") {
        const cand = repo.getCandidateById(record.candidateId);
        if (cand && (cand.experienceYears === null || cand.experienceYears === undefined)) {
          repo.updateCandidate(cand.id, { experienceYears: profileJson.experience }, actor);
        }
      }

      // 4. Audit entry for CandidateProfile (ids only)
      repo.createAuditEntry({
        entityType: "CandidateProfile",
        entityId: record.id,
        action: existing ? "update" : "create",
        changes: {
          candidateId: record.candidateId,
          resumeId: record.resumeId,
          skillsFound: record.skillsFound,
          taxonomyVersion: record.taxonomyVersion,
        },
        actor,
      });

      return clone(record);
    });
  }

  getCandidateProfileByResumeId(resumeId) {
    if (!resumeId) return null;
    for (const p of this.candidateProfiles.values()) {
      if (p.resumeId === resumeId) return clone(p);
    }
    return null;
  }

  getCandidateProfileByCandidateId(candidateId) {
    if (!candidateId) return null;
    const matches = Array.from(this.candidateProfiles.values())
      .filter((p) => p.candidateId === candidateId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return matches.length > 0 ? clone(matches[0]) : null;
  }

  listCandidateProfiles(candidateId) {
    if (!candidateId) return [];
    return Array.from(this.candidateProfiles.values())
      .filter((p) => p.candidateId === candidateId)
      .map(clone)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  // --- Transactional Intake Operation ---
  saveIntakeApplication({ candidate, resume, skills = [], stage = null, application = null, auditActor = "intake" }) {
    return this.withTransaction((repo) => {
      const normEmail = normalizeEmail(candidate.email);
      const normPhone = normalizePhone(candidate.phone);

      // Look up email and phone SEPARATELY to detect conflicts.
      const byEmail = normEmail ? repo._findByNormEmail(normEmail) : null;
      const byPhone = normPhone ? repo._findByNormPhone(normPhone) : null;

      // Conflict: email and phone match DIFFERENT candidates.
      if (byEmail && byPhone && byEmail.id !== byPhone.id) {
        repo.createAuditEntry({
          entityType: "Candidate",
          entityId: byEmail.id,
          action: "intake_conflict",
          changes: { conflictCandidateIds: [byEmail.id, byPhone.id] },
          actor: auditActor,
        });
        return {
          status: "conflict",
          candidateIds: [byEmail.id, byPhone.id],
        };
      }

      let savedCandidate;
      const existing = byEmail || byPhone;

      if (existing) {
        const updates = {
          name: candidate.name || existing.name,
          currentTitle: candidate.currentTitle || existing.currentTitle,
          experienceYears: candidate.experienceYears !== undefined ? candidate.experienceYears : existing.experienceYears,
          location: candidate.location || existing.location,
        };

        // Fill missing email if the new one is valid and not owned by another candidate.
        if (normEmail && !existing.normalizedEmail) {
          updates.email = candidate.email;
          updates.normalizedEmail = normEmail;
        }
        // Fill missing phone if the new one is valid and not owned by another candidate.
        if (normPhone && !existing.normalizedPhone) {
          updates.phone = candidate.phone;
          updates.normalizedPhone = normPhone;
        }

        savedCandidate = repo.updateCandidate(existing.id, updates, auditActor);
      } else {
        savedCandidate = repo.createCandidate(candidate, auditActor);
      }

      let resumeRecord = null;
      if (resume) {
        resumeRecord = repo.createResume({
          ...resume,
          candidateId: savedCandidate.id,
        }, auditActor);
      }

      const savedSkills = [];
      for (const skill of skills) {
        const s = repo.createCandidateSkill({
          ...skill,
          candidateId: savedCandidate.id,
          resumeId: resumeRecord ? resumeRecord.id : null,
        }, auditActor);
        savedSkills.push(s);
      }

      let savedStage = null;
      if (stage) {
        savedStage = repo.createRecruitmentStage({
          ...stage,
          candidateId: savedCandidate.id,
        }, auditActor);
      }

      // Application if provided
      let savedApplication = null;
      if (application) {
        savedApplication = repo.createApplication({
          ...application,
          candidateId: savedCandidate.id,
          resumeId: resumeRecord ? resumeRecord.id : (application.resumeId || null),
        }, auditActor);
      }

      return {
        status: "ok",
        candidate: savedCandidate,
        resume: resumeRecord,
        skills: savedSkills,
        stage: savedStage,
        application: savedApplication,
      };
    });
  }

  // --- Stored AI fit opinions ---
  saveAiFit({ candidateId, jobId, resumeId = "", jobStamp = "", promptVersion = "", model = "", opinion }) {
    const rec = { candidateId: String(candidateId), jobId: String(jobId), resumeId: String(resumeId), jobStamp: String(jobStamp), promptVersion: String(promptVersion), model: String(model), opinion: clone(opinion), createdAt: new Date().toISOString() };
    this.aiFits.set(rec.candidateId + "|" + rec.jobId, rec);
    return clone(rec);
  }

  getAiFit(candidateId, jobId) {
    const r = this.aiFits.get(String(candidateId) + "|" + String(jobId));
    return r ? clone(r) : null;
  }

  listAiFitsForJob(jobId) {
    return [...this.aiFits.values()].filter((r) => r.jobId === String(jobId)).map(clone);
  }

  deleteAiFitsForCandidate(candidateId) {
    for (const [k, r] of [...this.aiFits]) if (r.candidateId === String(candidateId)) this.aiFits.delete(k);
    return true;
  }

  // --- Talent Settings & Audit Listing ---
  getSetting(key) {
    const item = this.settings.get(String(key));
    return item ? clone(item) : null;
  }

  setSetting(key, value) {
    const now = new Date().toISOString();
    const rec = { key: String(key), value: String(value), updatedAt: now };
    this.settings.set(String(key), rec);
    return clone(rec);
  }

  deleteSetting(key) {
    this.settings.delete(String(key));
    return true;
  }

  listSettings() {
    return Array.from(this.settings.values())
      .map(clone)
      .sort((a, b) => a.key.localeCompare(b.key));
  }

  listAuditLogs({ limit = 100 } = {}) {
    const cap = Math.max(1, Math.min(500, Number(limit) || 100));
    return this.auditLog
      .slice()
      .sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)))
      .slice(0, cap)
      .map(clone);
  }
}

module.exports = {
  InMemoryTalentRepository,
};
