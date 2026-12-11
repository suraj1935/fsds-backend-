const crypto = require("crypto");
const path = require("path");
const { normalizeEmail, normalizePhone } = require("../utils/normalizers");

function safeName(n) {
  const base = path.basename(String(n || "file").replace(/\\/g, "/"));
  return base.replace(/[\u0000-\u001f<>:"|?*]/g, "").trim().slice(0, 100) || "file";
}

/**
 * Detect resume format via magic bytes.
 * Never throws. Returns format and mimeType.
 */
function detectResumeFormat(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { format: "unknown", mimeType: "application/octet-stream" };
  }
  // PDF: %PDF- (5 bytes)
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString("latin1") === "%PDF-") {
    return { format: "pdf", mimeType: "application/pdf" };
  }
  // DOC (CFBF): D0 CF 11 E0 (4 bytes)
  if (
    buffer.length >= 4 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0
  ) {
    return { format: "doc", mimeType: "application/msword" };
  }
  // DOCX / ZIP: PK (0x50, 0x4b)
  if (buffer.length >= 2 && buffer[0] === 0x50 && buffer[1] === 0x4b) {
    return {
      format: "docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    };
  }
  // RTF: {\rtf (5 bytes)
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString("latin1") === "{\\rtf") {
    return { format: "rtf", mimeType: "application/rtf" };
  }
  return { format: "unknown", mimeType: "application/octet-stream" };
}

/**
 * Parses experienceYears from freeform input.
 * Accepts plain numbers (0, 5, 5.5) or "N years" / "N yrs".
 * Returns number or null.
 */
function parseExperienceYears(val) {
  if (typeof val === "number" && !Number.isNaN(val)) {
    return val >= 0 ? val : null;
  }
  if (!val || typeof val !== "string") {
    return null;
  }
  const trimmed = val.trim();
  if (!trimmed) return null;

  // Plain number: "5", "5.5", "0"
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    return Number(trimmed);
  }

  // "N years", "N year", "N yrs", "N yr", "N+ years", "N yrs+"
  const match = trimmed.match(/^(\d+(\.\d+)?)\s*(?:\+\s*)?(?:years?|yrs?)(?:\s*\+)?$/i);
  if (match) {
    return Number(match[1]);
  }

  return null;
}

/**
 * Creates the Talent Intake service.
 * Ingests validated Jobs leads and optional attached resumes.
 */
function createTalentIntake({
  repository = null,
  getRepository = null,
  leadsDir = "leads",
  logger = console,
  extractionEnabled = false,
  extractionQueue = null,
  profileEnabled = false,
} = {}) {
  const resolveRepo = () => {
    if (repository) return repository;
    if (typeof getRepository === "function") {
      try {
        repository = getRepository();
        return repository;
      } catch (err) {
        if (logger && logger.error) {
          logger.error("Failed to initialize talent repository:", err && err.message);
        }
        return null;
      }
    }
    return null;
  };

  // Background extraction hook (behind TALENT_EXTRACTION_ENABLED)
  function runExtraction(repo, resume) {
    if (extractionEnabled && resume && resume.id && resume.processingStatus === "Uploaded") {
      Promise.resolve().then(async () => {
        try {
          const { extractResumeText } = require("../extraction/extractResumeText");
          const extractOutcome = await extractResumeText(resume.id, {
            repository: repo,
            leadsDir,
            queue: extractionQueue,
            actor: "intake_extraction_hook",
          });

          // 8. Chained profile extraction hook (behind TALENT_PROFILE_ENABLED)
          if (profileEnabled && extractOutcome && extractOutcome.status === "Extracted") {
            try {
              const { processResumeProfile } = require("../extraction/processResumeProfile");
              await processResumeProfile({
                repository: repo,
                resumeId: resume.id,
                actor: "intake_profile_hook",
              });
            } catch (profErr) {
              if (logger && logger.error) {
                logger.error("Async profile extraction hook error:", profErr && profErr.message);
              }
            }
          }
        } catch (e) {
          if (logger && logger.error) {
            logger.error("Async resume extraction hook error:", e && e.message);
          }
        }
      }).catch(() => {});
    }
  }

  async function ingestJobsLead(record, resumeFile, { replace = false } = {}) {
    // Lead must exist and topic MUST be 'Jobs'
    if (!record || record.topic !== "Jobs") {
      return null;
    }

    const repo = resolveRepo();
    if (!repo) {
      if (logger && logger.warn) {
        logger.warn("Talent intake skipped: repository not available.");
      }
      return { status: "skipped_no_repository", leadId: record.id };
    }

    try {
      // 0. Idempotency check: if an application with this lead_id already exists, do nothing at all.
      let updating = null;
      if (record.id) {
        const existingApp = repo.findApplicationByLeadId(record.id);
        if (existingApp && replace) {
          updating = existingApp;
        } else if (existingApp) {
          return { status: "already_processed", leadId: record.id, applicationId: existingApp.id };
        }
      }

      // 1. Resolve and normalize contact information
      const rawEmail = typeof record.email === "string" ? record.email.trim() : "";
      let rawPhone = typeof record.phone === "string" ? record.phone.trim() : "";

      // If phone is missing, check record.contact (if not an email)
      if (!rawPhone && typeof record.contact === "string") {
        const contactStr = record.contact.trim();
        if (!contactStr.includes("@")) {
          rawPhone = contactStr;
        }
      }

      // If email was empty but contact is an email:
      let effectiveEmail = rawEmail;
      if (!effectiveEmail && typeof record.contact === "string" && record.contact.includes("@")) {
        effectiveEmail = record.contact.trim();
      }

      const normEmail = normalizeEmail(effectiveEmail);
      const normPhone = normalizePhone(rawPhone);

      // If neither gives a non-empty normalised value, write audit entry intake_skipped_no_contact and stop
      if (!normEmail && !normPhone) {
        repo.createAuditEntry({
          entityType: "Candidate",
          entityId: record.id,
          action: "intake_skipped_no_contact",
          changes: { leadId: record.id, reason: "no_valid_contact" },
          actor: "intake",
        });
        return {
          status: "skipped_no_contact",
          leadId: record.id,
        };
      }

      // 2. Build candidate entity
      const candidateEntity = {
        name: record.name || "Applicant",
        email: effectiveEmail,
        phone: rawPhone,
        currentTitle: "",
        experienceYears: parseExperienceYears(record.experience),
        location: "",
      };

      // 3. Process resume file (if provided)
      let resumePayload = null;
      let duplicateHashDifferentCandidate = null;
      let reuseResumeId = null;

      if (resumeFile && (resumeFile.buffer || resumeFile.stored)) {
        const buffer = resumeFile.buffer || Buffer.alloc(0);
        const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
        const detected = detectResumeFormat(buffer);

        const safeFilename = resumeFile.stored || resumeFile.safeFilename || `${record.id}_0.${detected.format === "unknown" ? "bin" : detected.format}`;
        const originalFilename = resumeFile.name || resumeFile.safeName || resumeFile.originalFilename || (resumeFile.originalname ? safeName(resumeFile.originalname) : safeFilename);
        const storagePath = leadsDir ? path.join(leadsDir, safeFilename) : path.join("leads", safeFilename);
        const fileSizeBytes = resumeFile.size || buffer.length || 0;

        let processingStatus = "Uploaded";
        let extractionHistory = [];
        if (detected.format === "rtf" || detected.format === "unknown") {
          processingStatus = "Review Required";
          extractionHistory = [
            {
              step: "format_detection",
              status: "review_required",
              format: detected.format,
              note: `Unsupported or non-standard format: ${detected.format}`,
              timestamp: new Date().toISOString(),
            },
          ];
        }

        const candidateResume = {
          originalFilename,
          safeFilename,
          storagePath,
          mimeType: detected.mimeType,
          fileSizeBytes,
          sha256,
          extractedText: "",
          extractionHistory,
          processingStatus,
        };

        // Check if a resume with this sha256 already exists
        const existingResume = repo.findResumeBySha256(sha256);
        if (existingResume) {
          const ownerCandidate = repo.getCandidateById(existingResume.candidateId);
          const isSameCandidate = ownerCandidate && (
            (normEmail && ownerCandidate.normalizedEmail === normEmail) ||
            (normPhone && ownerCandidate.normalizedPhone === normPhone)
          );

          if (isSameCandidate) {
            // Same candidate: do not create a second resume row, write audit entry
            repo.createAuditEntry({
              entityType: "Resume",
              entityId: existingResume.id,
              action: "duplicate_resume_ignored",
              changes: { candidateId: ownerCandidate.id, sha256 },
              actor: "intake",
            });
            resumePayload = null;
            reuseResumeId = existingResume.id;
          } else {
            // Different candidate: do not merge them. Write an audit entry recording both candidate ids.
            duplicateHashDifferentCandidate = {
              existingResumeId: existingResume.id,
              existingCandidateId: ownerCandidate ? ownerCandidate.id : existingResume.candidateId,
              sha256,
            };
            resumePayload = candidateResume;
          }
        } else {
          resumePayload = candidateResume;
        }
      }

      // A newer application for the same lead: add the new resume to the same candidate and point the application at it.
      if (updating) {
        const roleText = typeof record.query === "string" ? record.query.slice(0, 160).trim() : "";
        const saved = resumePayload ? repo.createResume({ ...resumePayload, candidateId: updating.candidateId }, "intake") : null;
        repo.updateApplication(updating.id, { roleText, appliedAt: record.receivedAt, resumeId: saved ? saved.id : reuseResumeId || updating.resumeId }, "intake");
        const years = parseExperienceYears(record.experience);
        if (years !== null) repo.updateCandidate(updating.candidateId, { experienceYears: years }, "intake");
        runExtraction(repo, saved);
        return { status: "updated", leadId: record.id, applicationId: updating.id };
      }

      // 4. Initial Stage
      const initialStage = {
        stage: "screening",
        notes: record.source ? `Intake source: ${record.source}` : "Intake from website lead",
        createdBy: "intake",
      };

      // 5. Application Record
      const source = record.source === "careers" || record.page === "careers" ? "careers" : "chatbot";
      const applicationPayload = {
        leadId: record.id || null,
        source,
        roleText: typeof record.query === "string" ? record.query.slice(0, 160).trim() : "",
        appliedAt: record.receivedAt || new Date().toISOString(),
        resumeId: reuseResumeId,
      };

      // 6. Call saveIntakeApplication
      const result = repo.saveIntakeApplication({
        candidate: candidateEntity,
        resume: resumePayload,
        skills: [],
        stage: initialStage,
        application: applicationPayload,
        auditActor: "intake",
      });

      if (result.status === "conflict") {
        if (logger && logger.warn) {
          logger.warn(`Intake conflict for lead ${record.id}: candidates ${result.candidateIds.join(", ")}`);
        }
        return result;
      }

      // 6. If different candidate had duplicate hash, write audit entry recording both candidate ids
      if (duplicateHashDifferentCandidate && result.status === "ok" && result.candidate) {
        repo.createAuditEntry({
          entityType: "Resume",
          entityId: duplicateHashDifferentCandidate.existingResumeId,
          action: "duplicate_hash_different_candidate",
          changes: {
            existingCandidateId: duplicateHashDifferentCandidate.existingCandidateId,
            incomingCandidateId: result.candidate.id,
            sha256: duplicateHashDifferentCandidate.sha256,
          },
          actor: "intake",
        });
      }

      if (result.status === "ok") runExtraction(repo, result.resume);

      return result;
    } catch (err) {
      if (logger && logger.error) {
        logger.error(`Error during talent intake for lead ${record.id}:`, err && err.message);
      }
      return { status: "error", error: err && err.message };
    }
  }

  return {
    ingestJobsLead,
    getRepository: resolveRepo,
  };
}

module.exports = {
  createTalentIntake,
  detectResumeFormat,
  parseExperienceYears,
  safeName,
};
