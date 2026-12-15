/**
 * SQLite Implementation of ITalentRepository using Node.js native `node:sqlite`.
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

function parseJson(str, fallback) {
  if (!str) return fallback;
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

function rowToCandidate(r) {
  if (!r) return null;
  return {
    id: r.id,
    name: r.name,
    email: r.email || "",
    normalizedEmail: r.normalized_email || "",
    phone: r.phone || "",
    normalizedPhone: r.normalized_phone || "",
    currentTitle: r.current_title || "",
    experienceYears: r.experience_years !== null ? Number(r.experience_years) : null,
    location: r.location || "",
    status: r.status,
    erasedAt: r.erased_at || null,
    resourcePoolVisible: !!r.resource_pool_visible,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function rowToResume(r) {
  if (!r) return null;
  return {
    id: r.id,
    candidateId: r.candidate_id,
    originalFilename: r.original_filename,
    safeFilename: r.safe_filename,
    storagePath: r.storage_path,
    mimeType: r.mime_type,
    fileSizeBytes: Number(r.file_size_bytes),
    sha256: r.sha256,
    extractedText: r.extracted_text || "",
    extractionHistory: parseJson(r.extraction_history, []),
    processingStatus: r.processing_status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function rowToJob(r) {
  if (!r) return null;
  return {
    id: r.id,
    title: r.title,
    summary: r.summary || "",
    category: r.category || "",
    jobType: r.job_type || "",
    workMode: r.work_mode || "",
    locations: parseJson(r.locations, []),
    experienceText: r.experience_text || "",
    minimumExperience: r.minimum_experience !== null ? Number(r.minimum_experience) : null,
    maximumExperience: r.maximum_experience !== null ? Number(r.maximum_experience) : null,
    skills: parseJson(r.skills, []),
    mandatorySkills: parseJson(r.mandatory_skills, []),
    preferredSkills: parseJson(r.preferred_skills, []),
    experienceSkills: parseJson(r.experience_skills, []),
    experienceSkillsSet: Boolean(r.experience_skills_set),
    educationRequirements: parseJson(r.education_requirements, []),
    certifications: parseJson(r.certifications, []),
    roleResponsibilities: parseJson(r.role_responsibilities, []),
    jobPriority: r.job_priority || null,
    status: r.status,
    keywords: parseJson(r.keywords, []),
    lastUpdatedAt: r.last_updated_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function rowToCandidateSkill(r) {
  if (!r) return null;
  return {
    id: r.id,
    candidateId: r.candidate_id,
    resumeId: r.resume_id || null,
    skill: r.skill,
    levelOfEvidence: r.level_of_evidence,
    sourceLocation: r.source_location !== undefined ? r.source_location : null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function rowToMatchResult(r) {
  if (!r) return null;
  return {
    id: r.id,
    candidateId: r.candidate_id,
    jobId: r.job_id,
    overallScore: Number(r.overall_score),
    scoreBreakdown: parseJson(r.score_breakdown, {}),
    matchedSkills: parseJson(r.matched_skills, []),
    missingMandatorySkills: parseJson(r.missing_mandatory_skills, []),
    evidence: parseJson(r.evidence, []),
    concerns: parseJson(r.concerns, []),
    matcherVersion: r.matcher_version,
    createdAt: r.created_at,
  };
}

function rowToRecruitmentStage(r) {
  if (!r) return null;
  return {
    id: r.id,
    candidateId: r.candidate_id,
    jobId: r.job_id || null,
    stage: r.stage,
    notes: r.notes || "",
    createdBy: r.created_by || "",
    timestamp: r.timestamp,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function rowToRecruiterReview(r) {
  if (!r) return null;
  return {
    id: r.id,
    candidateId: r.candidate_id,
    jobId: r.job_id || null,
    decision: r.decision,
    reason: r.reason || "",
    notes: r.notes || "",
    reviewerId: r.reviewer_id,
    timestamp: r.timestamp,
    createdAt: r.created_at,
  };
}

function rowToApplication(r) {
  if (!r) return null;
  return {
    id: r.id,
    candidateId: r.candidate_id,
    leadId: r.lead_id || null,
    source: r.source,
    roleText: r.role_text || "",
    jobId: r.job_id || null,
    resumeId: r.resume_id || null,
    appliedAt: r.applied_at,
    createdAt: r.created_at,
  };
}

function rowToCandidateLink(r) {
  if (!r) return null;
  return {
    id: r.id,
    candidateId: r.candidate_id,
    resumeId: r.resume_id || null,
    platform: r.platform,
    kind: r.kind,
    url: r.url,
    handle: r.handle || null,
    source: r.source,
    createdAt: r.created_at,
  };
}

function rowToCandidateProfile(r) {
  if (!r) return null;
  return {
    id: r.id,
    candidateId: r.candidate_id,
    resumeId: r.resume_id,
    taxonomyVersion: r.taxonomy_version,
    extractorVersion: r.extractor_version,
    profileJson: parseJson(r.profile_json, {}),
    skillsFound: Number(r.skills_found || 0),
    createdAt: r.created_at,
  };
}

function rowToAuditEntry(r) {
  if (!r) return null;
  return {
    id: r.id,
    entityType: r.entity_type,
    entityId: r.entity_id,
    action: r.action,
    changes: parseJson(r.changes, {}),
    actor: r.actor,
    timestamp: r.timestamp,
  };
}

class SqliteTalentRepository extends ITalentRepository {
  constructor(db) {
    super();
    this.db = db;
  }

  close() {
    if (this.db) {
      try {
        this.db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
      } catch {
        /* ignore checkpoint error if busy */
      }
      try {
        this.db.close();
      } catch {
        /* ignore if already closed */
      }
    }
  }

  // --- Transactions ---
  withTransaction(workFn) {
    if (this._inTransaction) {
      return workFn(this);
    }
    this._inTransaction = true;
    this.db.exec("BEGIN IMMEDIATE;");
    try {
      const result = workFn(this);
      this.db.exec("COMMIT;");
      return result;
    } catch (err) {
      try {
        this.db.exec("ROLLBACK;");
      } catch {
        /* ignore rollback error */
      }
      throw err;
    } finally {
      this._inTransaction = false;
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
      // changes stores ONLY field names and entity ids, NEVER personal data values.
      changes: entry.changes || {},
      actor: entry.actor || "system",
      timestamp: entry.timestamp || now,
    };

    const val = validateAuditLogEntry(record);
    if (!val.ok) {
      throw new Error(`AuditLogEntry validation failed: ${val.errors.join("; ")}`);
    }

    const stmt = this.db.prepare(`
      INSERT INTO audit_log (id, entity_type, entity_id, action, changes, actor, timestamp)
      VALUES (?, ?, ?, ?, ?, ?, ?);
    `);
    stmt.run(
      record.id,
      record.entityType,
      record.entityId,
      record.action,
      JSON.stringify(record.changes),
      record.actor,
      record.timestamp
    );

    return record;
  }

  listAuditEntries({ entityType, entityId } = {}) {
    let sql = "SELECT * FROM audit_log WHERE 1=1";
    const params = [];
    if (entityType) {
      sql += " AND entity_type = ?";
      params.push(entityType);
    }
    if (entityId) {
      sql += " AND entity_id = ?";
      params.push(entityId);
    }
    sql += " ORDER BY timestamp ASC;";
    const rows = this.db.prepare(sql).all(...params);
    return rows.map(rowToAuditEntry);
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

    const stmt = this.db.prepare(`
      INSERT INTO candidates (
        id, name, email, normalized_email, phone, normalized_phone,
        current_title, experience_years, location, status, erased_at, resource_pool_visible, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
    `);

    stmt.run(
      record.id,
      record.name,
      record.email,
      record.normalizedEmail,
      record.phone,
      record.normalizedPhone,
      record.currentTitle,
      record.experienceYears,
      record.location,
      record.status,
      record.erasedAt,
      record.resourcePoolVisible ? 1 : 0,
      record.createdAt,
      record.updatedAt
    );

    this.createAuditEntry({
      entityType: "Candidate",
      entityId: record.id,
      action: "create",
      // Store only field names, never personal data values.
      changes: { fields: Object.keys(record).filter((k) => k !== "id"), entityId: record.id },
      actor,
    });

    return record;
  }

  getCandidateById(id) {
    if (!id) return null;
    const row = this.db.prepare("SELECT * FROM candidates WHERE id = ?;").get(id);
    return rowToCandidate(row);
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

    const stmt = this.db.prepare(`
      UPDATE candidates SET
        name = ?, email = ?, normalized_email = ?, phone = ?, normalized_phone = ?,
        current_title = ?, experience_years = ?, location = ?, status = ?, erased_at = ?, resource_pool_visible = ?, updated_at = ?
      WHERE id = ?;
    `);

    stmt.run(
      updated.name,
      updated.email,
      updated.normalizedEmail,
      updated.phone,
      updated.normalizedPhone,
      updated.currentTitle,
      updated.experienceYears,
      updated.location,
      updated.status,
      updated.erasedAt,
      updated.resourcePoolVisible ? 1 : 0,
      updated.updatedAt,
      id
    );

    this.createAuditEntry({
      entityType: "Candidate",
      entityId: id,
      action: "update",
      // Store only the names of fields that were updated, never their values.
      changes: { fields: Object.keys(updates), entityId: id },
      actor,
    });

    return updated;
  }

  listCandidates({ status, search, excludeErased = false } = {}) {
    let sql = "SELECT * FROM candidates WHERE 1=1";
    const params = [];
    if (excludeErased) {
      sql += " AND erased_at IS NULL";
    }
    if (status) {
      sql += " AND status = ?";
      params.push(status);
    }
    if (search) {
      sql += " AND (name LIKE ? OR normalized_email LIKE ? OR current_title LIKE ?)";
      const term = `%${search}%`;
      params.push(term, term, term);
    }
    sql += " ORDER BY created_at DESC;";
    const rows = this.db.prepare(sql).all(...params);
    return rows.map(rowToCandidate);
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
    const row = this.db.prepare(
      "SELECT * FROM candidates WHERE normalized_email IS NOT NULL AND normalized_email != '' AND normalized_email = ? LIMIT 1;"
    ).get(normEmail);
    return rowToCandidate(row);
  }

  /** Internal helper: find candidate by exact normalised phone. */
  _findByNormPhone(normPhone) {
    if (!normPhone) return null;
    const row = this.db.prepare(
      "SELECT * FROM candidates WHERE normalized_phone IS NOT NULL AND normalized_phone != '' AND normalized_phone = ? LIMIT 1;"
    ).get(normPhone);
    return rowToCandidate(row);
  }

  /**
   * Erases personal fields on a candidate while preserving ids, stages, and decisions.
   * Runs atomically inside a single transaction. Physical file deletion is a separate step.
   * Returns { candidate, storagePathsToDelete }.
   */
  anonymiseCandidate(id, actor = "system") {
    return this.withTransaction((repo) => {
      const existing = repo.getCandidateById(id);
      if (!existing) {
        throw new Error(`Candidate with id "${id}" not found.`);
      }
      const now = new Date().toISOString();

      // 1. Update candidate: blank personal fields and set erased_at
      const stmt = repo.db.prepare(`
        UPDATE candidates SET
          name = 'Erased',
          email = '',
          normalized_email = '',
          phone = '',
          normalized_phone = '',
          current_title = '',
          location = '',
          erased_at = ?,
          updated_at = ?
        WHERE id = ?;
      `);
      stmt.run(now, now, id);

      // 2. Resumes: blank extracted text, filenames, extraction history, and collect storage paths
      const resumes = repo.listResumesByCandidateId(id);
      const storagePathsToDelete = [];
      for (const r of resumes) {
        if (r.storagePath) {
          storagePathsToDelete.push(r.storagePath);
        }
        repo.db.prepare(`
          UPDATE resumes SET
            extracted_text = '',
            original_filename = 'erased',
            safe_filename = 'erased',
            extraction_history = '[]',
            updated_at = ?
          WHERE id = ?;
        `).run(now, r.id);

        repo.createAuditEntry({
          entityType: "Resume",
          entityId: r.id,
          action: "anonymise",
          changes: { fields: ["extractedText", "originalFilename", "safeFilename", "extractionHistory"], entityId: r.id },
          actor,
        });
      }

      // 3. RecruitmentStages: blank notes
      repo.db.prepare(`
        UPDATE recruitment_stages SET
          notes = '',
          updated_at = ?
        WHERE candidate_id = ?;
      `).run(now, id);

      // 4. RecruiterReviews: blank notes; reason set to 'erased' for reject/hold (per CHECK constraint)
      repo.db.prepare(`
        UPDATE recruiter_reviews SET
          notes = '',
          reason = CASE WHEN decision IN ('reject', 'hold') THEN 'erased' ELSE '' END
        WHERE candidate_id = ?;
      `).run(id);

      // 4b. Stored AI opinions are removed
      repo.deleteAiFitsForCandidate(id);

      // 5. CandidateSkills: set source_location to NULL
      repo.db.prepare(`
        UPDATE candidate_skills SET
          source_location = NULL,
          updated_at = ?
        WHERE candidate_id = ?;
      `).run(now, id);

      // 6. MatchResults: set evidence and concerns to '[]'
      repo.db.prepare(`
        UPDATE match_results SET
          evidence = '[]',
          concerns = '[]'
        WHERE candidate_id = ?;
      `).run(id);

      // 7. Applications: blank role_text to '', collect distinct lead_ids
      const applications = repo.listApplicationsByCandidateId(id);
      const leadIdsToDelete = [];
      const seenLeads = new Set();
      for (const app of applications) {
        if (app.leadId && !seenLeads.has(app.leadId)) {
          seenLeads.add(app.leadId);
          leadIdsToDelete.push(app.leadId);
        }
        repo.db.prepare(`
          UPDATE applications SET
            role_text = ''
          WHERE id = ?;
        `).run(app.id);
      }

      // 8. CandidateLinks: delete all profile links for this candidate
      repo.db.prepare(`
        DELETE FROM candidate_links WHERE candidate_id = ?;
      `).run(id);

      // 9. CandidateProfiles: delete all profiles for this candidate
      repo.db.prepare(`
        DELETE FROM candidate_profiles WHERE candidate_id = ?;
      `).run(id);

      // 10. Audit entry for candidate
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
        candidate: repo.getCandidateById(id),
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
      extractionHistory: Array.isArray(resume.extractionHistory) ? resume.extractionHistory : [],
      processingStatus: resume.processingStatus || "Uploaded",
      createdAt: resume.createdAt || now,
      updatedAt: resume.updatedAt || now,
    };

    const val = validateResumeEntity(record);
    if (!val.ok) {
      throw new Error(`Resume validation failed: ${val.errors.join("; ")}`);
    }

    const stmt = this.db.prepare(`
      INSERT INTO resumes (
        id, candidate_id, original_filename, safe_filename, storage_path,
        mime_type, file_size_bytes, sha256, extracted_text, extraction_history,
        processing_status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
    `);

    stmt.run(
      record.id,
      record.candidateId,
      record.originalFilename,
      record.safeFilename,
      record.storagePath,
      record.mimeType,
      record.fileSizeBytes,
      record.sha256,
      record.extractedText,
      JSON.stringify(record.extractionHistory),
      record.processingStatus,
      record.createdAt,
      record.updatedAt
    );

    this.createAuditEntry({
      entityType: "Resume",
      entityId: record.id,
      action: "create",
      changes: { candidateId: record.candidateId, filename: record.originalFilename, status: record.processingStatus },
      actor,
    });

    return record;
  }

  getResumeById(id) {
    if (!id) return null;
    const row = this.db.prepare("SELECT * FROM resumes WHERE id = ?;").get(id);
    return rowToResume(row);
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

    const stmt = this.db.prepare(`
      UPDATE resumes SET
        original_filename = ?, safe_filename = ?, storage_path = ?, mime_type = ?,
        file_size_bytes = ?, sha256 = ?, extracted_text = ?, extraction_history = ?,
        processing_status = ?, updated_at = ?
      WHERE id = ?;
    `);

    stmt.run(
      updated.originalFilename,
      updated.safeFilename,
      updated.storagePath,
      updated.mimeType,
      updated.fileSizeBytes,
      updated.sha256,
      updated.extractedText,
      JSON.stringify(updated.extractionHistory),
      updated.processingStatus,
      updated.updatedAt,
      id
    );

    this.createAuditEntry({
      entityType: "Resume",
      entityId: id,
      action: "update",
      // Store only field names, never extractedText or personal values.
      changes: { fields: Object.keys(updates), entityId: id },
      actor,
    });

    return updated;
  }

  listResumesByCandidateId(candidateId) {
    if (!candidateId) return [];
    const rows = this.db.prepare("SELECT * FROM resumes WHERE candidate_id = ? ORDER BY created_at DESC;").all(candidateId);
    return rows.map(rowToResume);
  }

  findResumeBySha256(sha256) {
    if (!sha256) return null;
    // A resume that belongs to an active candidate is found before one whose candidate was erased.
    const row = this.db.prepare(
      "SELECT r.* FROM resumes r LEFT JOIN candidates c ON c.id = r.candidate_id WHERE r.sha256 = ? ORDER BY (c.erased_at IS NOT NULL) ASC LIMIT 1;"
    ).get(sha256);
    return rowToResume(row);
  }

  listResumes({ status, limit, candidateId } = {}) {
    let sql = "SELECT * FROM resumes";
    const conditions = [];
    const params = [];
    if (status) {
      conditions.push("processing_status = ?");
      params.push(status);
    }
    if (candidateId) {
      conditions.push("candidate_id = ?");
      params.push(candidateId);
    }
    if (conditions.length > 0) {
      sql += " WHERE " + conditions.join(" AND ");
    }
    sql += " ORDER BY created_at ASC";
    if (typeof limit === "number" && limit > 0) {
      sql += " LIMIT ?";
      params.push(limit);
    }
    const rows = this.db.prepare(sql).all(...params);
    return rows.map(rowToResume);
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
      locations: Array.isArray(job.locations) ? job.locations : [],
      experienceText: job.experienceText || "",
      minimumExperience: job.minimumExperience !== undefined ? job.minimumExperience : null,
      maximumExperience: job.maximumExperience !== undefined ? job.maximumExperience : null,
      skills: Array.isArray(job.skills) ? job.skills : [],
      mandatorySkills: Array.isArray(job.mandatorySkills) ? job.mandatorySkills : [],
      preferredSkills: Array.isArray(job.preferredSkills) ? job.preferredSkills : [],
      experienceSkills: Array.isArray(job.experienceSkills) ? job.experienceSkills : [],
      experienceSkillsSet: Boolean(job.experienceSkillsSet),
      educationRequirements: Array.isArray(job.educationRequirements) ? job.educationRequirements : [],
      certifications: Array.isArray(job.certifications) ? job.certifications : [],
      roleResponsibilities: Array.isArray(job.roleResponsibilities) ? job.roleResponsibilities : [],
      jobPriority: job.jobPriority || null,
      status: job.status || "open",
      keywords: Array.isArray(job.keywords) ? job.keywords : [],
      lastUpdatedAt: job.lastUpdatedAt || now,
      createdAt: job.createdAt || now,
      updatedAt: job.updatedAt || now,
    };

    const val = validateJobEntity(record);
    if (!val.ok) {
      throw new Error(`Job validation failed: ${val.errors.join("; ")}`);
    }

    const stmt = this.db.prepare(`
      INSERT INTO jobs (
        id, title, summary, category, job_type, work_mode, locations,
        experience_text, minimum_experience, maximum_experience, skills,
        mandatory_skills, preferred_skills, education_requirements, certifications,
        role_responsibilities, job_priority, status, keywords, last_updated_at,
        created_at, updated_at, experience_skills, experience_skills_set
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
    `);

    stmt.run(
      record.id,
      record.title,
      record.summary,
      record.category,
      record.jobType,
      record.workMode,
      JSON.stringify(record.locations),
      record.experienceText,
      record.minimumExperience,
      record.maximumExperience,
      JSON.stringify(record.skills),
      JSON.stringify(record.mandatorySkills),
      JSON.stringify(record.preferredSkills),
      JSON.stringify(record.educationRequirements),
      JSON.stringify(record.certifications),
      JSON.stringify(record.roleResponsibilities),
      record.jobPriority,
      record.status,
      JSON.stringify(record.keywords),
      record.lastUpdatedAt,
      record.createdAt,
      record.updatedAt,
      JSON.stringify(record.experienceSkills),
      record.experienceSkillsSet ? 1 : 0
    );

    this.createAuditEntry({
      entityType: "Job",
      entityId: record.id,
      action: "create",
      changes: { title: record.title, status: record.status },
      actor,
    });

    return record;
  }

  getJobById(id) {
    if (!id) return null;
    const row = this.db.prepare("SELECT * FROM jobs WHERE id = ?;").get(id);
    return rowToJob(row);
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

    const stmt = this.db.prepare(`
      UPDATE jobs SET
        title = ?, summary = ?, category = ?, job_type = ?, work_mode = ?, locations = ?,
        experience_text = ?, minimum_experience = ?, maximum_experience = ?, skills = ?,
        mandatory_skills = ?, preferred_skills = ?, education_requirements = ?, certifications = ?,
        role_responsibilities = ?, job_priority = ?, status = ?, keywords = ?, last_updated_at = ?,
        updated_at = ?, experience_skills = ?, experience_skills_set = ?
      WHERE id = ?;
    `);

    stmt.run(
      updated.title,
      updated.summary,
      updated.category,
      updated.jobType,
      updated.workMode,
      JSON.stringify(updated.locations),
      updated.experienceText,
      updated.minimumExperience,
      updated.maximumExperience,
      JSON.stringify(updated.skills),
      JSON.stringify(updated.mandatorySkills),
      JSON.stringify(updated.preferredSkills),
      JSON.stringify(updated.educationRequirements),
      JSON.stringify(updated.certifications),
      JSON.stringify(updated.roleResponsibilities),
      updated.jobPriority,
      updated.status,
      JSON.stringify(updated.keywords),
      updated.lastUpdatedAt,
      updated.updatedAt,
      JSON.stringify(Array.isArray(updated.experienceSkills) ? updated.experienceSkills : []),
      updated.experienceSkillsSet ? 1 : 0,
      id
    );

    this.createAuditEntry({
      entityType: "Job",
      entityId: id,
      action: "update",
      changes: { fields: Object.keys(updates), entityId: id },
      actor,
    });

    return updated;
  }

  listJobs({ status, category } = {}) {
    let sql = "SELECT * FROM jobs WHERE 1=1";
    const params = [];
    if (status) {
      sql += " AND status = ?";
      params.push(status);
    }
    if (category) {
      sql += " AND category = ?";
      params.push(category);
    }
    sql += " ORDER BY created_at DESC;";
    const rows = this.db.prepare(sql).all(...params);
    return rows.map(rowToJob);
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

    const stmt = this.db.prepare(`
      INSERT INTO candidate_skills (id, candidate_id, resume_id, skill, level_of_evidence, source_location, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?);
    `);

    stmt.run(
      record.id,
      record.candidateId,
      record.resumeId,
      record.skill,
      record.levelOfEvidence,
      record.sourceLocation,
      record.createdAt,
      record.updatedAt
    );

    this.createAuditEntry({
      entityType: "CandidateSkill",
      entityId: record.id,
      action: "create",
      changes: { candidateId: record.candidateId, skill: record.skill, evidence: record.levelOfEvidence },
      actor,
    });

    return record;
  }

  listCandidateSkills(candidateId) {
    if (!candidateId) return [];
    const rows = this.db.prepare("SELECT * FROM candidate_skills WHERE candidate_id = ? ORDER BY skill ASC;").all(candidateId);
    return rows.map(rowToCandidateSkill);
  }

  deleteCandidateSkill(id, actor = "system") {
    const row = this.db.prepare("SELECT * FROM candidate_skills WHERE id = ?;").get(id);
    if (!row) return false;

    this.db.prepare("DELETE FROM candidate_skills WHERE id = ?;").run(id);

    this.createAuditEntry({
      entityType: "CandidateSkill",
      entityId: id,
      action: "delete",
      changes: { skill: row.skill, candidateId: row.candidate_id },
      actor,
    });

    return true;
  }

  updateCandidateSkill(id, updates, actor = "system") {
    const row = this.db.prepare("SELECT * FROM candidate_skills WHERE id = ?;").get(id);
    if (!row) return null;

    const current = rowToCandidateSkill(row);
    const updated = {
      ...current,
      ...updates,
      updatedAt: new Date().toISOString(),
    };

    const val = validateCandidateSkillEntity(updated);
    if (!val.ok) {
      throw new Error(`CandidateSkill validation failed: ${val.errors.join("; ")}`);
    }

    this.db.prepare(`
      UPDATE candidate_skills SET
        resume_id = ?,
        level_of_evidence = ?,
        source_location = ?,
        updated_at = ?
      WHERE id = ?;
    `).run(
      updated.resumeId || null,
      updated.levelOfEvidence,
      updated.sourceLocation !== undefined ? updated.sourceLocation : null,
      updated.updatedAt,
      id
    );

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

    return updated;
  }

  // --- MatchResults ---
  createMatchResult(matchResult, actor = "system") {
    const now = new Date().toISOString();
    const record = {
      id: matchResult.id || crypto.randomUUID(),
      candidateId: matchResult.candidateId,
      jobId: matchResult.jobId,
      overallScore: Number(matchResult.overallScore),
      scoreBreakdown: matchResult.scoreBreakdown || {},
      matchedSkills: Array.isArray(matchResult.matchedSkills) ? matchResult.matchedSkills : [],
      missingMandatorySkills: Array.isArray(matchResult.missingMandatorySkills) ? matchResult.missingMandatorySkills : [],
      evidence: Array.isArray(matchResult.evidence) ? matchResult.evidence : [],
      concerns: Array.isArray(matchResult.concerns) ? matchResult.concerns : [],
      matcherVersion: matchResult.matcherVersion,
      createdAt: matchResult.createdAt || now,
    };

    const val = validateMatchResultEntity(record);
    if (!val.ok) {
      throw new Error(`MatchResult validation failed: ${val.errors.join("; ")}`);
    }

    const stmt = this.db.prepare(`
      INSERT INTO match_results (
        id, candidate_id, job_id, overall_score, score_breakdown,
        matched_skills, missing_mandatory_skills, evidence, concerns,
        matcher_version, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
    `);

    stmt.run(
      record.id,
      record.candidateId,
      record.jobId,
      record.overallScore,
      JSON.stringify(record.scoreBreakdown),
      JSON.stringify(record.matchedSkills),
      JSON.stringify(record.missingMandatorySkills),
      JSON.stringify(record.evidence),
      JSON.stringify(record.concerns),
      record.matcherVersion,
      record.createdAt
    );

    this.createAuditEntry({
      entityType: "MatchResult",
      entityId: record.id,
      action: "create",
      changes: { candidateId: record.candidateId, jobId: record.jobId, score: record.overallScore },
      actor,
    });

    return record;
  }

  getMatchResultById(id) {
    if (!id) return null;
    const row = this.db.prepare("SELECT * FROM match_results WHERE id = ?;").get(id);
    return rowToMatchResult(row);
  }

  findMatchResult(candidateId, jobId, matcherVersion) {
    if (!candidateId || !jobId || !matcherVersion) return null;
    const row = this.db
      .prepare("SELECT * FROM match_results WHERE candidate_id = ? AND job_id = ? AND matcher_version = ?;")
      .get(candidateId, jobId, matcherVersion);
    return rowToMatchResult(row);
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

    const stmt = this.db.prepare(`
      UPDATE match_results SET
        overall_score = ?, score_breakdown = ?, matched_skills = ?,
        missing_mandatory_skills = ?, evidence = ?, concerns = ?
      WHERE id = ?;
    `);

    stmt.run(
      updated.overallScore,
      JSON.stringify(updated.scoreBreakdown),
      JSON.stringify(updated.matchedSkills),
      JSON.stringify(updated.missingMandatorySkills),
      JSON.stringify(updated.evidence),
      JSON.stringify(updated.concerns),
      id
    );

    this.createAuditEntry({
      entityType: "MatchResult",
      entityId: id,
      action: "update",
      changes: { fields: Object.keys(updates), entityId: id },
      actor,
    });

    return updated;
  }

  listMatchResultsByCandidateId(candidateId) {
    if (!candidateId) return [];
    const rows = this.db.prepare("SELECT * FROM match_results WHERE candidate_id = ? ORDER BY created_at DESC;").all(candidateId);
    return rows.map(rowToMatchResult);
  }

  listMatchResultsByJobId(jobId) {
    if (!jobId) return [];
    const rows = this.db.prepare("SELECT * FROM match_results WHERE job_id = ? ORDER BY overall_score DESC;").all(jobId);
    return rows.map(rowToMatchResult);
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

    const stmt = this.db.prepare(`
      INSERT INTO recruitment_stages (id, candidate_id, job_id, stage, notes, created_by, timestamp, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);
    `);

    stmt.run(
      record.id,
      record.candidateId,
      record.jobId,
      record.stage,
      record.notes,
      record.createdBy,
      record.timestamp,
      record.createdAt,
      record.updatedAt
    );

    this.createAuditEntry({
      entityType: "RecruitmentStage",
      entityId: record.id,
      action: "create",
      changes: { candidateId: record.candidateId, stage: record.stage },
      actor,
    });

    return record;
  }

  listRecruitmentStages(candidateId) {
    if (!candidateId) return [];
    const rows = this.db.prepare("SELECT * FROM recruitment_stages WHERE candidate_id = ? ORDER BY timestamp ASC;").all(candidateId);
    return rows.map(rowToRecruitmentStage);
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

    const stmt = this.db.prepare(`
      INSERT INTO recruiter_reviews (id, candidate_id, job_id, decision, reason, notes, reviewer_id, timestamp, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);
    `);

    stmt.run(
      record.id,
      record.candidateId,
      record.jobId,
      record.decision,
      record.reason,
      record.notes,
      record.reviewerId,
      record.timestamp,
      record.createdAt
    );

    this.createAuditEntry({
      entityType: "RecruiterReview",
      entityId: record.id,
      action: "create",
      changes: { candidateId: record.candidateId, decision: record.decision, reason: record.reason },
      actor: record.reviewerId,
    });

    return record;
  }

  listRecruiterReviews(candidateId) {
    if (!candidateId) return [];
    const rows = this.db.prepare("SELECT * FROM recruiter_reviews WHERE candidate_id = ? ORDER BY timestamp DESC;").all(candidateId);
    return rows.map(rowToRecruiterReview);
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

    const stmt = this.db.prepare(`
      INSERT INTO applications (id, candidate_id, lead_id, source, role_text, job_id, resume_id, applied_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);
    `);

    stmt.run(
      record.id,
      record.candidateId,
      record.leadId,
      record.source,
      record.roleText,
      record.jobId,
      record.resumeId,
      record.appliedAt,
      record.createdAt
    );

    this.createAuditEntry({
      entityType: "Application",
      entityId: record.id,
      action: "create",
      changes: { candidateId: record.candidateId, leadId: record.leadId },
      actor,
    });

    return record;
  }

  updateApplication(id, { roleText, appliedAt, resumeId }, actor = "system") {
    this.db.prepare("UPDATE applications SET role_text = ?, applied_at = ?, resume_id = ? WHERE id = ?;").run(roleText, appliedAt, resumeId || null, id);
    // Field names only: no personal values in the audit log.
    this.createAuditEntry({ entityType: "Application", entityId: id, action: "update", changes: { fields: ["roleText", "appliedAt", "resumeId"] }, actor });
  }

  listApplicationsByCandidateId(candidateId) {
    if (!candidateId) return [];
    const rows = this.db.prepare("SELECT * FROM applications WHERE candidate_id = ? ORDER BY applied_at DESC;").all(candidateId);
    return rows.map(rowToApplication);
  }

  findApplicationByLeadId(leadId) {
    if (!leadId) return null;
    const row = this.db.prepare("SELECT * FROM applications WHERE lead_id = ? LIMIT 1;").get(leadId);
    return rowToApplication(row);
  }

  // --- CandidateLinks ---
  createCandidateLinkIfNew(link, actor = "system") {
    const existing = this.db.prepare(`
      SELECT * FROM candidate_links WHERE candidate_id = ? AND url = ? LIMIT 1;
    `).get(link.candidateId, link.url);
    if (existing) {
      return { link: rowToCandidateLink(existing), created: false };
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

    this.db.prepare(`
      INSERT INTO candidate_links (id, candidate_id, resume_id, platform, kind, url, handle, source, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);
    `).run(
      record.id,
      record.candidateId,
      record.resumeId,
      record.platform,
      record.kind,
      record.url,
      record.handle,
      record.source,
      record.createdAt
    );

    this.createAuditEntry({
      entityType: "CandidateLink",
      entityId: record.id,
      action: "create",
      changes: { candidateId: record.candidateId, platform: record.platform, kind: record.kind },
      actor,
    });

    return { link: record, created: true };
  }

  listCandidateLinks(candidateId) {
    if (!candidateId) return [];
    const rows = this.db.prepare(`
      SELECT * FROM candidate_links WHERE candidate_id = ? ORDER BY created_at ASC;
    `).all(candidateId);
    return rows.map(rowToCandidateLink);
  }

  findCandidateLinkByUrl(url) {
    if (!url) return null;
    const row = this.db.prepare(`
      SELECT * FROM candidate_links WHERE url = ? LIMIT 1;
    `).get(url);
    return rowToCandidateLink(row);
  }

  // --- CandidateProfiles ---
  saveCandidateProfile(profileData, actor = "system") {
    return this.withTransaction((repo) => {
      const now = new Date().toISOString();
      const profileJson = typeof profileData.profileJson === "string"
        ? parseJson(profileData.profileJson, {})
        : (profileData.profileJson || {});

      const skillsFound = Array.isArray(profileJson.skills) ? profileJson.skills.length : 0;

      const record = {
        id: profileData.id || crypto.randomUUID(),
        candidateId: profileData.candidateId,
        resumeId: profileData.resumeId,
        taxonomyVersion: profileData.taxonomyVersion,
        extractorVersion: profileData.extractorVersion,
        profileJson: typeof profileData.profileJson === "string" ? profileData.profileJson : JSON.stringify(profileJson),
        skillsFound: profileData.skillsFound !== undefined ? profileData.skillsFound : skillsFound,
        createdAt: profileData.createdAt || now,
      };

      const val = validateCandidateProfileEntity(record);
      if (!val.ok) {
        throw new Error(`CandidateProfile validation failed: ${val.errors.join("; ")}`);
      }

      // 1. Insert or update candidate_profiles
      const existing = repo.getCandidateProfileByResumeId(record.resumeId);
      if (existing) {
        repo.db.prepare(`
          UPDATE candidate_profiles SET
            taxonomy_version = ?,
            extractor_version = ?,
            profile_json = ?,
            skills_found = ?
          WHERE resume_id = ?;
        `).run(
          record.taxonomyVersion,
          record.extractorVersion,
          record.profileJson,
          record.skillsFound,
          record.resumeId
        );
        record.id = existing.id;
        record.createdAt = existing.createdAt;
      } else {
        repo.db.prepare(`
          INSERT INTO candidate_profiles (id, candidate_id, resume_id, taxonomy_version, extractor_version, profile_json, skills_found, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?);
        `).run(
          record.id,
          record.candidateId,
          record.resumeId,
          record.taxonomyVersion,
          record.extractorVersion,
          record.profileJson,
          record.skillsFound,
          record.createdAt
        );
      }

      // 2. Candidate skills: atomic sync
      // Re-running on the same resume replaces that resume's non-verified skills atomically.
      repo.db.prepare(`
        DELETE FROM candidate_skills
        WHERE candidate_id = ? AND resume_id = ? AND level_of_evidence != 'verified_by_recruiter';
      `).run(record.candidateId, record.resumeId);

      // Fetch all candidate skills currently stored for candidate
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
            // Never overwrite or lower verified_by_recruiter!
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

      return repo.getCandidateProfileByResumeId(record.resumeId);
    });
  }

  getCandidateProfileByResumeId(resumeId) {
    if (!resumeId) return null;
    const row = this.db.prepare(`
      SELECT * FROM candidate_profiles WHERE resume_id = ? LIMIT 1;
    `).get(resumeId);
    return rowToCandidateProfile(row);
  }

  getCandidateProfileByCandidateId(candidateId) {
    if (!candidateId) return null;
    const row = this.db.prepare(`
      SELECT * FROM candidate_profiles WHERE candidate_id = ? ORDER BY created_at DESC LIMIT 1;
    `).get(candidateId);
    return rowToCandidateProfile(row);
  }

  listCandidateProfiles(candidateId) {
    if (!candidateId) return [];
    const rows = this.db.prepare(`
      SELECT * FROM candidate_profiles WHERE candidate_id = ? ORDER BY created_at ASC;
    `).all(candidateId);
    return rows.map(rowToCandidateProfile);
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
        // Build the update: add missing email/phone only if not owned by another candidate.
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

      // Create Resume linked to candidate if provided
      let resumeRecord = null;
      if (resume) {
        resumeRecord = repo.createResume({
          ...resume,
          candidateId: savedCandidate.id,
        }, auditActor);
      }

      // Create CandidateSkills linked to candidate and resume
      const savedSkills = [];
      for (const skill of skills) {
        const s = repo.createCandidateSkill({
          ...skill,
          candidateId: savedCandidate.id,
          resumeId: resumeRecord ? resumeRecord.id : null,
        }, auditActor);
        savedSkills.push(s);
      }

      // Initial Stage if provided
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

  // --- Stored AI fit opinions (Migration 008) ---
  saveAiFit({ candidateId, jobId, resumeId = "", jobStamp = "", promptVersion = "", model = "", opinion }) {
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO ai_fit_results (candidate_id, job_id, resume_id, job_stamp, prompt_version, model, opinion, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(candidate_id, job_id) DO UPDATE SET
        resume_id = excluded.resume_id, job_stamp = excluded.job_stamp, prompt_version = excluded.prompt_version,
        model = excluded.model, opinion = excluded.opinion, created_at = excluded.created_at;
    `).run(String(candidateId), String(jobId), String(resumeId), String(jobStamp), String(promptVersion), String(model), JSON.stringify(opinion), now);
    return this.getAiFit(candidateId, jobId);
  }

  _aiFitRow(r) {
    return { candidateId: r.candidate_id, jobId: r.job_id, resumeId: r.resume_id, jobStamp: r.job_stamp, promptVersion: r.prompt_version, model: r.model, opinion: JSON.parse(r.opinion), createdAt: r.created_at };
  }

  getAiFit(candidateId, jobId) {
    const r = this.db.prepare("SELECT * FROM ai_fit_results WHERE candidate_id = ? AND job_id = ?;").get(String(candidateId), String(jobId));
    return r ? this._aiFitRow(r) : null;
  }

  listAiFitsForJob(jobId) {
    return this.db.prepare("SELECT * FROM ai_fit_results WHERE job_id = ?;").all(String(jobId)).map((r) => this._aiFitRow(r));
  }

  deleteAiFitsForCandidate(candidateId) {
    this.db.prepare("DELETE FROM ai_fit_results WHERE candidate_id = ?;").run(String(candidateId));
    return true;
  }

  // --- Talent Settings (Migration 005) & Audit Listing ---
  getSetting(key) {
    const row = this.db.prepare("SELECT key, value, updated_at FROM talent_settings WHERE key = ?;").get(String(key));
    return row ? { key: row.key, value: row.value, updatedAt: row.updated_at } : null;
  }

  setSetting(key, value) {
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO talent_settings (key, value, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at;
    `).run(String(key), String(value), now);
    return { key: String(key), value: String(value), updatedAt: now };
  }

  deleteSetting(key) {
    this.db.prepare("DELETE FROM talent_settings WHERE key = ?;").run(String(key));
    return true;
  }

  listSettings() {
    const rows = this.db.prepare("SELECT key, value, updated_at FROM talent_settings ORDER BY key ASC;").all();
    return rows.map((r) => ({ key: r.key, value: r.value, updatedAt: r.updated_at }));
  }

  listAuditLogs({ limit = 100 } = {}) {
    const cap = Math.max(1, Math.min(500, Number(limit) || 100));
    const rows = this.db.prepare("SELECT * FROM audit_log ORDER BY timestamp DESC LIMIT ?;").all(cap);
    return rows.map((r) => ({
      id: r.id,
      entityType: r.entity_type,
      entityId: r.entity_id,
      action: r.action,
      changes: JSON.parse(r.changes || "{}"),
      actor: r.actor,
      timestamp: r.timestamp,
    }));
  }
}

module.exports = {
  SqliteTalentRepository,
};
