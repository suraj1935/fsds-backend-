const path = require("path");
const { checkFileExists } = require("./safetyChecks");
const { ExtractorQueue } = require("./extractorQueue");
const { extractLinks } = require("./linkExtractor");

// Global shared singleton queue for extraction
let sharedQueue = null;

function getSharedQueue() {
  if (!sharedQueue) {
    sharedQueue = new ExtractorQueue({ concurrency: 1 });
  }
  return sharedQueue;
}

function toFixedErrorCode(error) {
  if (!error) return null;
  const s = String(error).toLowerCase();
  if (s.includes("timeout")) return "timeout";
  if (s.includes("crash") || s.includes("worker")) return "worker_crash";
  if (s.includes("corrupt")) return "corrupt_zip";
  if (s.includes("bomb")) return "zip_bomb";
  if (s.includes("not_found") || s.includes("missing")) return "file_missing";
  if (s.includes("empty")) return "file_empty";
  if (s.includes("parse") || s.includes("extract")) return "parse_error";
  return "unexpected_error";
}

/**
 * Orchestrates text extraction for a single resume.
 * Status transitions: Uploaded -> Processing -> Extracted | Review Required | Failed
 * Updates status, extracted text, and extraction history atomically inside a transaction.
 */
async function extractResumeText(resumeId, {
  repository,
  leadsDir,
  queue = getSharedQueue(),
  actor = "system_extraction_pipeline",
  mockDocText = undefined,
  simulateHang = false,
} = {}) {
  if (!repository || !resumeId) {
    throw new Error("repository and resumeId are required for extractResumeText.");
  }

  // 1. Fetch current resume
  const resume = repository.getResumeById(resumeId);
  if (!resume) {
    return null;
  }
  if (resume.processingStatus !== "Uploaded") {
    // Only 'Uploaded' resumes can enter the extraction pipeline
    return { status: resume.processingStatus, resumeId, skipped: true };
  }

  const startTime = Date.now();

  // 2. Transition: Uploaded -> Processing
  const processingHistoryEntry = {
    timestamp: new Date().toISOString(),
    from_status: "Uploaded",
    to_status: "Processing",
  };

  const existingHistory = Array.isArray(resume.extractionHistory) ? resume.extractionHistory : [];
  const midHistory = [...existingHistory, processingHistoryEntry];

  repository.withTransaction((tx) => {
    tx.updateResume(resume.id, {
      processingStatus: "Processing",
      extractionHistory: midHistory,
    }, actor);
  });

  // 3. Resolve file path and safety check
  const fullPath = path.isAbsolute(resume.storagePath)
    ? resume.storagePath
    : path.join(leadsDir || "", resume.storagePath);

  const fileCheck = checkFileExists(fullPath);
  let outcome = null;

  if (!fileCheck.ok) {
    outcome = {
      ok: false,
      status: "Failed",
      error: fileCheck.error,
      reason: fileCheck.reason,
      text: "",
    };
  } else {
    // Check format for immediate Review Required tag
    const ext = (path.extname(resume.originalFilename || fullPath) || "").toLowerCase();
    const isRtf = resume.mimeType === "application/rtf" || ext === ".rtf";
    const isKnown = isRtf ||
      resume.mimeType === "application/pdf" || ext === ".pdf" ||
      resume.mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" || ext === ".docx" ||
      resume.mimeType === "application/msword" || ext === ".doc";

    if (isRtf) {
      outcome = {
        ok: true,
        status: "Review Required",
        reason: "needs manual conversion",
        text: "",
      };
    } else if (!isKnown) {
      outcome = {
        ok: true,
        status: "Review Required",
        reason: "unsupported file format",
        text: "",
      };
    } else {
      // 4. Delegate to worker thread via serial queue
      const activeQueue = queue || getSharedQueue();
      outcome = await activeQueue.runTask({
        filePath: fullPath,
        mimeType: resume.mimeType,
        originalName: resume.originalFilename,
        mockDocText,
        simulateHang,
      });
    }
  }

  const durationMs = Date.now() - startTime;

  // 5. Extract, clean, and classify profile links (Part B)
  const links = extractLinks({
    text: outcome.text || "",
    rawLinks: outcome.rawLinks || [],
  });

  // 6. Final transition history (NO text or PII in history)
  const fixedErrorCode = toFixedErrorCode(outcome.error);
  const errorClass = outcome.errorClass || (fixedErrorCode ? "Error" : null);

  const finalHistoryEntry = {
    timestamp: new Date().toISOString(),
    from_status: "Processing",
    to_status: outcome.status,
    duration_ms: durationMs,
    reason: outcome.reason || null,
    error: fixedErrorCode,
    error_class: errorClass,
    links_found: links.length,
  };

  const finalHistory = [...midHistory, finalHistoryEntry];

  // 7. Update resume, persist links, and create audit entries in a single atomic transaction
  repository.withTransaction((tx) => {
    tx.updateResume(resume.id, {
      processingStatus: outcome.status,
      extractedText: outcome.text || "",
      extractionHistory: finalHistory,
    }, actor);

    // Save profile links and detect cross-candidate shared links
    for (const linkItem of links) {
      if (typeof tx.findCandidateLinkByUrl === "function") {
        const existingByUrl = tx.findCandidateLinkByUrl(linkItem.url);
        if (existingByUrl && existingByUrl.candidateId !== resume.candidateId) {
          // Do NOT merge candidates. Write audit entry recording both candidate IDs only.
          tx.createAuditEntry({
            entityType: "Candidate",
            entityId: resume.candidateId,
            action: "shared_profile_link",
            changes: {
              candidateId: resume.candidateId,
              otherCandidateId: existingByUrl.candidateId,
              platform: linkItem.platform,
            },
            actor,
          });
        }
      }

      tx.createCandidateLinkIfNew({
        candidateId: resume.candidateId,
        resumeId: resume.id,
        platform: linkItem.platform,
        kind: linkItem.kind,
        url: linkItem.url,
        handle: linkItem.handle,
        source: linkItem.source,
      }, actor);
    }
  });

  return {
    status: outcome.status,
    resumeId: resume.id,
    durationMs,
    textLength: (outcome.text || "").length,
    linksFound: links.length,
  };
}

module.exports = {
  extractResumeText,
  getSharedQueue,
};
