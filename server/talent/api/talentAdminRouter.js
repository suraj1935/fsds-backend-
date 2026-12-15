"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const express = require("express");
const rateLimit = require("express-rate-limit");
const multer = require("multer");
const { normalizeKey, adminFailMax, devAuthNote } = require("../../keys");

const { detectResumeFormat } = require("../intake/talentIntake");
const { ExtractorQueue } = require("../extraction/extractorQueue");
const { extractCandidateProfile } = require("../extraction/profileExtractor");
const { rankCandidatesForJob } = require("../matching/candidateMatcher");
const { fieldExperience } = require("../matching/fieldExperience");
const { loadMatchInputs } = require("../matching/matchInputs");
const { createLlmClient, scrubSecret } = require("../ai/client");
const { redactResumeText } = require("../ai/redact");
const { buildExtractionMessages } = require("../ai/prompt");
const { buildFitMessages, parseFitReply, guardFitOpinion, FIT_PROMPT_VERSION } = require("../ai/fit");
const { validateAndFilterReply, applyAddOnlyMode } = require("../ai/schema");
const { detectPromptInjection } = require("../ai/injection");
const careersJobs = require("../jobs/careersJobs");
const resourcesBench = require("../../resources");
const defaultTaxonomyForJobs = require("../taxonomy/skills.json");
const {
  validateBaseUrl,
  getPublicSettings,
  getRuntimeLlmConfig,
  updateSettings,
} = require("../admin/talentSettings");

const MAX_UPLOAD_BYTES = 3 * 1024 * 1024; // 3 MB
const ALLOWED_FORMATS = new Set(["pdf", "docx", "doc"]);

function sha256Buf(v) {
  return crypto.createHash("sha256").update(String(v)).digest();
}

const NO_TEXT_REASON = "no_text_found";
const NO_TEXT_FLAG = "Needs manual review (no text found)";
function resumeFlag(resume) {
  const h = resume && Array.isArray(resume.extractionHistory) ? resume.extractionHistory : [];
  return h.some((e) => e && e.reasonCode === NO_TEXT_REASON) ? NO_TEXT_FLAG : undefined;
}

function makePseudonym(cand) {
  const idPart = String((cand && cand.id) || "unknown").replace(/[^a-zA-Z0-9]/g, "").slice(0, 8);
  return `Candidate ${idPart || "unknown"}`;
}

// When the skill list is updated, profiles saved under an older list are read again from the stored resume text.
// Skills a recruiter verified are never touched. Anything that goes wrong here is skipped, never fatal.
function refreshStaleProfiles(repo) {
  try {
    const version = require("../taxonomy/skills.json").version;
    for (const c of repo.listCandidates({ excludeErased: true })) {
      try {
        const latest = repo.listResumesByCandidateId(c.id)[0];
        if (!latest || !String(latest.extractedText || "").trim()) continue;
        const prof = repo.getCandidateProfileByResumeId(latest.id);
        if (prof && prof.taxonomyVersion === version && prof.profileJson && Array.isArray(prof.profileJson.roles)) continue;
        const profile = extractCandidateProfile(latest.extractedText);
        repo.saveCandidateProfile(
          { candidateId: c.id, resumeId: latest.id, taxonomyVersion: version, extractorVersion: "rules-1", profileJson: profile, skillsFound: profile.skills.length },
          "system"
        );
      } catch { /* skip this candidate */ }
    }
  } catch { /* skip */ }
}

// Other ways a resume may write each job skill ("Vlocity" for "Salesforce Vlocity"), so the AI does not read names too literally.
function aliasesForJob(job) {
  const out = {};
  const wanted = new Set([...(job.mandatorySkills || []), ...(job.preferredSkills || [])]);
  for (const e of defaultTaxonomyForJobs.skills || []) {
    if (wanted.has(e.name) && !e.ambiguous && Array.isArray(e.aliases) && e.aliases.length) out[e.name] = e.aliases.slice(0, 6);
  }
  return out;
}

// Years measured by the rules for this candidate and job, given to the AI so it does not guess its own.
function experienceFactsFor(repo, cand, resume, job) {
  try {
    const prof = resume ? repo.getCandidateProfileByResumeId(resume.id) : null;
    const pj = prof && prof.profileJson ? prof.profileJson : null;
    const total = cand.experienceYears !== undefined && cand.experienceYears !== null ? cand.experienceYears : pj && pj.experience !== undefined ? pj.experience : null;
    const fieldSkills = Array.isArray(job.experienceSkills) ? job.experienceSkills : [];
    const fe = fieldSkills.length ? fieldExperience(pj, fieldSkills) : { years: null };
    return { totalYears: total, fieldSkills, fieldYears: fe.years };
  } catch {
    return null;
  }
}

function createTalentAdminRouter({
  config,
  repo,
  managedDir,
  extractorQueue = null,
  fetchImpl = null,
  dnsLookup = null,
  sessionAuth = null,
  openingsLoader = null,
}) {
  const router = express.Router();
  refreshStaleProfiles(repo);
  const isProd = config && config.NODE_ENV === "production";
  const talentAdminEnabled = Boolean(config && config.TALENT_ADMIN_ENABLED);
  const separateKey = normalizeKey(config && config.TALENT_ADMIN_KEY);
  const leadsKey = normalizeKey(config && config.ADMIN_KEY);
  const leadsKeyFallbackAllowed = !isProd && Boolean(config && config.TALENT_ADMIN_USE_LEADS_KEY);
  const talentAdminKeySet = separateKey.length >= 24;
  const activeAuthKey = talentAdminKeySet
    ? separateKey
    : leadsKeyFallbackAllowed && leadsKey.length > 0
    ? leadsKey
    : "";
  // Signed-in session users (owner, recruiter) need only TALENT_ADMIN_ENABLED, no second talent key.
  const sessionsOn = Boolean(sessionAuth);
  const isReady = talentAdminEnabled && (Boolean(activeAuthKey) || sessionsOn) && Boolean(repo);

  function buildStatusPayload(viaSession = null) {
    let reasonCode = "ready";
    let message = "Ready";
    if (!talentAdminEnabled) {
      reasonCode = "disabled";
      message = "Talent is switched off (TALENT_ADMIN_ENABLED is not true)";
    } else if (!activeAuthKey && !sessionsOn) {
      reasonCode = "no_talent_key";
      message = "Talent is on but no talent key is configured";
    } else if (!repo) {
      reasonCode = "repo_unavailable";
      message = "Talent is on but the server needs a restart to pick up changes";
    }
    return {
      ok: true,
      ready: isReady,
      talentAdminEnabled,
      talentAdminKeySet,
      leadsKeyFallbackAllowed,
      // Which key the talent routes accept: "separate", "leads_key" or "none". Booleans/labels only, never key values.
      authMode: viaSession ? "session" : !activeAuthKey ? "none" : talentAdminKeySet ? "separate" : "leads_key",
      leadsKeyAccepted: !viaSession && Boolean(activeAuthKey) && !talentAdminKeySet,
      sessionRole: viaSession ? viaSession.role : undefined,
      repoReady: Boolean(repo),
      reasonCode,
      message,
    };
  }

  const authFails = rateLimit({
    windowMs: 10 * 60_000,
    max: adminFailMax(process.env),
    message: { ok: false, error: "Too many attempts. Try again later." },
    handler: (req, res, next, options) => { devAuthNote(process.env, req, leadsKey, "talent_locked_429"); res.status(options.statusCode).json(options.message); },
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    // A request with no key and no session cookie guesses nothing, so it does not count toward the lockout.
    skip: (req) => !(/^Bearer /.test(req.headers.authorization || "") || String(req.headers.cookie || "").includes("admin_session=")),
  });

  function bearerMatches(req, expectedKey) {
    if (!expectedKey) return false;
    const m = /^Bearer (.+)$/.exec(req.headers.authorization || "");
    if (!m) return false;
    return crypto.timingSafeEqual(sha256Buf(normalizeKey(m[1])), sha256Buf(expectedKey));
  }

   router.get("/status", authFails, async (req, res) => {
    res.set("Cache-Control", "no-store");
    const hasBearer = /^Bearer /.test(req.headers.authorization || "");
    const sess = sessionAuth && !hasBearer ? await sessionAuth.check(req, ["owner", "recruiter"]) : null;
    const authorized = bearerMatches(req, leadsKey) || (talentAdminKeySet && bearerMatches(req, separateKey)) || Boolean(sess && sess.ok);
    if (!authorized) {
      devAuthNote(process.env, req, leadsKey, "talent_wrong_key_401");
      if (sess && sess.status === 403) return res.status(403).json({ ok: false, error: sess.error });
      if (!isReady) {
        return res.status(404).json({ ok: false, error: "Not found" });
      }
      return res.status(401).json({ ok: false, error: "Wrong access key." });
    }
    return res.json(buildStatusPayload(sess && sess.ok ? sess.admin : null));
  });

  const authMiddleware = async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!isReady) {
      return res.status(404).json({ ok: false, error: "Not found" });
    }
    if (activeAuthKey && bearerMatches(req, activeAuthKey)) return next();
    if (sessionAuth && !/^Bearer /.test(req.headers.authorization || "")) {
      // AI settings (and model listing) are owner only; the rest of Talent is for owner and recruiter.
      const ownerOnly = req.path.startsWith("/settings") || req.path.startsWith("/models");
      try {
        const r = await sessionAuth.check(req, ownerOnly ? ["owner"] : ["owner", "recruiter"]);
        if (r.ok) return next();
        return res.status(r.status).json({ ok: false, error: r.error });
      } catch (e) {
        console.error("talent admin guard error:", e.message);
        return res.status(500).json({ ok: false, error: "Server error." });
      }
    }
    return res.status(401).json({ ok: false, error: "Wrong access key." });
  };
  router.use(authFails, authMiddleware);

  const jsonBody = express.json({ limit: "16kb" });
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  });

  const queue = extractorQueue || new ExtractorQueue({ concurrency: 1 });
  const allowlist = (config && config.TALENT_LLM_URL_ALLOWLIST) || undefined;
  const masterKey = (config && config.TALENT_SETTINGS_MASTER_KEY) || process.env.TALENT_SETTINGS_MASTER_KEY || "";

  // 1. Settings
  router.get("/settings", (req, res) => {
    try {
      res.json({ ok: true, settings: getPublicSettings(repo) });
    } catch (err) {
      res.status(500).json({ ok: false, error: "Could not load settings." });
    }
  });

  router.put("/settings", jsonBody, async (req, res) => {
    try {
      const result = await updateSettings(repo, req.body || {}, {
        masterKey,
        allowlist,
        dnsLookup: dnsLookup || undefined,
        actor: "talent-admin",
      });
      if (!result.ok) {
        return res.status(result.status || 400).json({ ok: false, error: result.error });
      }
      res.json({ ok: true, settings: result.settings });
    } catch (err) {
      res.status(500).json({ ok: false, error: "Could not save settings." });
    }
  });

  router.post("/settings/test-connection", async (req, res) => {
    let runtime;
    try {
      runtime = getRuntimeLlmConfig(repo, { masterKey });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err.message });
    }

    if (!runtime.baseUrl || !runtime.apiKey || !runtime.model) {
      return res.status(400).json({ ok: false, error: "baseUrl, model, and apiKey must be configured first." });
    }

    const urlCheck = await validateBaseUrl(runtime.baseUrl, { allowlist, dnsLookup: dnsLookup || undefined });
    if (!urlCheck.ok) {
      return res.status(400).json({ ok: false, error: urlCheck.error });
    }

    try {
      const client = createLlmClient({
        baseUrl: urlCheck.normalizedUrl,
        apiKey: runtime.apiKey,
        timeoutMs: Math.min(runtime.timeoutMs || 30000, 30000),
        maxRetries: 0,
        fetchImpl: fetchImpl || undefined,
      });
      const r = await client.chatCompletions({
        model: runtime.model,
        messages: [{ role: "user", content: 'Reply with JSON: {"ok":true}' }],
        maxTokens: 64,
      });
      res.json({ ok: true, status: "connected", latencyMs: r.latencyMs });
    } catch (err) {
      res.status(502).json({ ok: false, error: scrubSecret(err.message, runtime.apiKey) });
    }
  });

  router.get("/models", async (req, res) => {
    let runtime;
    try {
      runtime = getRuntimeLlmConfig(repo, { masterKey });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err.message });
    }

    if (!runtime.baseUrl || !runtime.apiKey) {
      return res.status(400).json({ ok: false, error: "baseUrl and apiKey must be configured first." });
    }

    const urlCheck = await validateBaseUrl(runtime.baseUrl, { allowlist, dnsLookup: dnsLookup || undefined });
    if (!urlCheck.ok) {
      return res.status(400).json({ ok: false, error: urlCheck.error });
    }

    try {
      const client = createLlmClient({
        baseUrl: urlCheck.normalizedUrl,
        apiKey: runtime.apiKey,
        timeoutMs: Math.min(runtime.timeoutMs || 30000, 30000),
        maxRetries: 0,
        fetchImpl: fetchImpl || undefined,
      });
      const r = await client.listModels();
      res.json({ ok: true, models: r.models });
    } catch (err) {
      res.status(502).json({ ok: false, error: scrubSecret(err.message, runtime.apiKey) });
    }
  });

  function rejectUpload(res, statusCode, reasonCode, errorMessage) {
    try {
      repo.createAuditEntry({
        entityType: "Candidate",
        entityId: "upload",
        action: "upload_rejected",
        changes: { reasonCode },
        actor: "talent-admin",
      });
    } catch {
      // Never leak or crash on audit failure
    }
    return res.status(statusCode).json({ ok: false, reasonCode, error: errorMessage });
  }

  // 2. Upload (multipart, 5MB max, magic-byte checked, managed folder, worker extract, rules profile)
  router.post("/upload", (req, res, next) => {
    upload.single("resume")(req, res, (err) => {
      if (err) {
        if (err.code === "LIMIT_FILE_SIZE") {
          return rejectUpload(res, 413, "too_large", "File exceeds the 5 MB limit.");
        }
        return rejectUpload(res, 400, "extraction_failed", "Invalid upload request.");
      }
      next();
    });
  }, async (req, res) => {
    try {
      const file = req.file;
      if (!file || !file.buffer || file.buffer.length === 0) {
        return rejectUpload(res, 400, "empty_file", "The uploaded file is empty.");
      }

      const ext = path.extname(file.originalname || "").toLowerCase();
      if (ext && ![".pdf", ".docx", ".doc"].includes(ext)) {
        return rejectUpload(res, 400, "unsupported_type", "Unsupported file type. Only PDF, DOCX, and DOC files are accepted.");
      }

      const detected = detectResumeFormat(file.buffer);
      if (!ALLOWED_FORMATS.has(detected.format)) {
        return rejectUpload(
          res,
          400,
          "wrong_signature",
          "File content does not match an allowed PDF, DOCX, or DOC signature."
        );
      }

      const sha256 = crypto.createHash("sha256").update(file.buffer).digest("hex");
      const foundRes = repo.findResumeBySha256(sha256);
      // A file whose candidate was erased may be uploaded again.
      const foundOwner = foundRes ? repo.getCandidateById(foundRes.candidateId) : null;
      const existingRes = foundRes && foundOwner && !foundOwner.erasedAt ? foundRes : null;
      if (existingRes) {
        const pseudonym = makePseudonym({ id: existingRes.candidateId });
        repo.createAuditEntry({
          entityType: "Candidate",
          entityId: existingRes.candidateId,
          action: "upload_rejected",
          changes: { reasonCode: "duplicate_file" },
          actor: "talent-admin",
        });
        return res.status(409).json({
          ok: false,
          reasonCode: "duplicate_file",
          error: `This resume was already uploaded as candidate ${pseudonym}.`,
          candidateId: existingRes.candidateId,
          pseudonym,
        });
      }

      const targetDir = path.resolve(managedDir || path.join(__dirname, "..", "..", "..", "data", "talent-resumes"));
      fs.mkdirSync(targetDir, { recursive: true });
      const storedPath = path.join(targetDir, `${sha256}.${detected.format}`);
      fs.writeFileSync(storedPath, file.buffer);

      const outcome = await queue.runTask({
        filePath: storedPath,
        mimeType: detected.mimeType,
        originalName: `upload.${detected.format}`,
      });

      if (!outcome || outcome.status === "Failed") {
        const reason = String((outcome && outcome.reason) || "");
        if (/password|encrypt|corrupt|zip_bomb|unreadable/i.test(reason)) {
          return rejectUpload(res, 422, "unreadable_or_protected", "The file is password protected, corrupt, or unreadable.");
        }
        return rejectUpload(res, 422, "extraction_failed", "Text extraction failed for this file.");
      }

      if (outcome.status === "Review Required") {
        const reason = String(outcome.reason || "");
        if (/password|encrypt|corrupt|unreadable/i.test(reason)) {
          return rejectUpload(res, 422, "unreadable_or_protected", "The file is password protected, corrupt, or unreadable.");
        }
      }

      // A scanned PDF has no text layer. It is accepted, not refused: it is stored and flagged for a person to read.
      const extractedText = outcome && outcome.text ? outcome.text : "";
      const noTextFound = !extractedText.trim();

      const profile = noTextFound ? { skills: [], learningSkills: [], experience: null, experienceSource: null, education: [], certifications: [] } : extractCandidateProfile(extractedText);

      const candId = crypto.randomUUID();
      const resumeId = crypto.randomUUID();
      const profileId = crypto.randomUUID();

      const emailMatch = extractedText.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
      const phoneMatch = extractedText.match(/(?:\+?\d[\d\s().-]{7,}\d)/);
      const extractedEmail = emailMatch ? emailMatch[0] : "";
      const extractedPhone = phoneMatch ? phoneMatch[0] : "";
      const existingByContact = (extractedEmail || extractedPhone)
        ? repo.findCandidateByEmailOrPhone({ email: extractedEmail, phone: extractedPhone })
        : null;

      if (existingByContact) {
        try {
          if (fs.existsSync(storedPath)) fs.unlinkSync(storedPath);
        } catch {
          /* ignore cleanup error */
        }
        const pseudonym = makePseudonym({ id: existingByContact.id });
        repo.createAuditEntry({
          entityType: "Candidate",
          entityId: existingByContact.id,
          action: "upload_rejected",
          changes: { reasonCode: "duplicate_contact" },
          actor: "talent-admin",
        });
        return res.status(409).json({
          ok: false,
          reasonCode: "duplicate_contact",
          error: `A resume with this email or phone was already uploaded as candidate ${pseudonym}.`,
          candidateId: existingByContact.id,
          pseudonym,
        });
      }

      const placeholderEmail = extractedEmail || `admin-${sha256.slice(0, 12)}@local.invalid`;
      const cand = repo.createCandidate(
        {
          id: candId,
          name: `Candidate ${candId.slice(0, 8)}`,
          email: placeholderEmail,
          phone: extractedPhone,
          experienceYears: profile.experience,
          status: "new",
        },
        "talent-admin"
      );

      const processingStatus =
        noTextFound || (outcome && outcome.status === "Review Required")
          ? "Review Required"
          : profile.skills.length > 0
          ? "Completed"
          : "Review Required";

      repo.createResume(
        {
          id: resumeId,
          candidateId: cand.id,
          originalFilename: `upload.${detected.format}`,
          storagePath: storedPath,
          mimeType: detected.mimeType,
          fileSizeBytes: file.buffer.length,
          sha256,
          extractedText,
          processingStatus,
          extractionHistory: noTextFound ? [{ timestamp: new Date().toISOString(), status: "Review Required", reasonCode: NO_TEXT_REASON }] : [],
        },
        "talent-admin"
      );

      repo.saveCandidateProfile(
        {
          id: profileId,
          candidateId: cand.id,
          resumeId,
          taxonomyVersion: require("../taxonomy/skills.json").version,
          extractorVersion: "rules-1",
          profileJson: profile,
          skillsFound: profile.skills.length,
        },
        "talent-admin"
      );

      repo.createAuditEntry({
        entityType: "Candidate",
        entityId: cand.id,
        action: "admin_upload",
        changes: { fields: ["candidate", "resume", "profile", "skills"] },
        actor: "talent-admin",
      });

      res.status(201).json({
        ok: true,
        candidateId: cand.id,
        pseudonym: makePseudonym(cand),
        resumeStatus: processingStatus,
        flag: noTextFound ? NO_TEXT_FLAG : undefined,
        skillsCount: profile.skills.length,
      });
    } catch (err) {
      return rejectUpload(res, 500, "server_error", "Could not process uploaded resume.");
    }
  });

  // 3. Candidates (pseudonymized)
  router.get("/candidates", (req, res) => {
    try {
      const cands = repo.listCandidates({ excludeErased: true });
      const list = cands.map((c) => {
        const resumes = repo.listResumesByCandidateId(c.id);
        const latest = resumes[0] || null;
        const prof = latest ? repo.getCandidateProfileByResumeId(latest.id) : null;
        const pj = prof && prof.profileJson ? prof.profileJson : {};
        const skills = repo.listCandidateSkills(c.id);
        return {
          id: c.id,
          pseudonym: makePseudonym(c),
          skillsCount: skills.length,
          experienceYears: c.experienceYears !== null && c.experienceYears !== undefined ? c.experienceYears : pj.experience ?? null,
          experienceSource: pj.experienceSource || (c.experienceYears !== null && c.experienceYears !== undefined ? "stated" : null),
          resumeStatus: latest ? latest.processingStatus : "Unknown",
          flag: resumeFlag(latest),
        };
      });
      res.json({ ok: true, candidates: list });
    } catch {
      res.status(500).json({ ok: false, error: "Could not list candidates." });
    }
  });

  router.get("/candidate/:id", (req, res) => {
    try {
      const cand = repo.getCandidateById(String(req.params.id));
      if (!cand || cand.erasedAt) {
        return res.status(404).json({ ok: false, error: "Candidate not found." });
      }
      const resumes = repo.listResumesByCandidateId(cand.id);
      const latest = resumes[0] || null;
      const prof = latest ? repo.getCandidateProfileByResumeId(latest.id) : null;
      const pj = prof && prof.profileJson ? prof.profileJson : {};
      const skills = repo.listCandidateSkills(cand.id);
      const matches = repo.listMatchResultsByCandidateId ? repo.listMatchResultsByCandidateId(cand.id) : [];
      const concerns = matches.length > 0 && Array.isArray(matches[0].concerns) ? matches[0].concerns : [];

      res.json({
        ok: true,
        candidate: {
          id: cand.id,
          pseudonym: makePseudonym(cand),
          skills: skills.map((s) => ({ skill: s.skill, levelOfEvidence: s.levelOfEvidence, sourceLocation: s.sourceLocation })),
          learningSkills: Array.isArray(pj.learningSkills) ? pj.learningSkills : [],
          experienceYears: cand.experienceYears !== null && cand.experienceYears !== undefined ? cand.experienceYears : pj.experience ?? null,
          experienceSource: pj.experienceSource || (cand.experienceYears !== null && cand.experienceYears !== undefined ? "stated" : null),
          concerns,
          resourcePoolVisible: !!cand.resourcePoolVisible,
          resumeStatus: latest ? latest.processingStatus : "Unknown",
          flag: resumeFlag(latest),
        },
      });
    } catch {
      res.status(500).json({ ok: false, error: "Could not load candidate." });
    }
  });

  // Names in the skill list, for the add-a-skill box.
  router.get("/skill-names", (req, res) => {
    res.json({ ok: true, skills: (defaultTaxonomyForJobs.skills || []).map((e) => e.name).sort((a, b) => a.localeCompare(b)) });
  });

  // Staff add a skill the list does not have. It is saved apart from the reviewed list and joins it at once.
  router.post("/skills", jsonBody, (req, res) => {
    try {
      const r = require("../taxonomy/customSkills").add(req.body && req.body.name);
      if (!r.ok) return res.status(400).json({ ok: false, error: r.error });
      res.json({ ok: true, name: r.name, alreadyThere: r.alreadyThere });
    } catch {
      res.status(500).json({ ok: false, error: "Could not add the skill." });
    }
  });

  // A recruiter adds a skill the resume reading missed. It is kept as verified by the recruiter, so re-reading never removes it.
  router.post("/candidate/:id/skills", jsonBody, (req, res) => {
    try {
      const cand = repo.getCandidateById(String(req.params.id));
      if (!cand || cand.erasedAt) return res.status(404).json({ ok: false, error: "Candidate not found." });
      const norm = careersJobs.normalizeSkills([String((req.body && req.body.skill) || "")]);
      if (!norm.skills.length) {
        return res.status(400).json({ ok: false, error: "That skill is not in the skill list. Pick a name from the list." });
      }
      const name = norm.skills[0];
      const existing = repo.listCandidateSkills(cand.id).find((x) => String(x.skill).toLowerCase() === name.toLowerCase());
      if (existing && existing.levelOfEvidence === "verified_by_recruiter") {
        return res.json({ ok: true, candidateId: cand.id, skill: name, alreadyThere: true });
      }
      if (existing) {
        repo.updateCandidateSkill(existing.id, { levelOfEvidence: "verified_by_recruiter", sourceLocation: "Added by recruiter" }, "talent-admin");
      } else {
        const latest = repo.listResumesByCandidateId(cand.id)[0] || null;
        repo.createCandidateSkill({ candidateId: cand.id, resumeId: latest ? latest.id : null, skill: name, levelOfEvidence: "verified_by_recruiter", sourceLocation: "Added by recruiter" }, "talent-admin");
      }
      repo.createAuditEntry({ entityType: "Candidate", entityId: cand.id, action: "skill_added", changes: { fields: ["skill"], skill: name }, actor: "talent-admin" });
      res.json({ ok: true, candidateId: cand.id, skill: name });
    } catch {
      res.status(500).json({ ok: false, error: "Could not add the skill." });
    }
  });

  // Only a skill a recruiter added can be taken off again.
  router.delete("/candidate/:id/skills", jsonBody, (req, res) => {
    try {
      const cand = repo.getCandidateById(String(req.params.id));
      if (!cand || cand.erasedAt) return res.status(404).json({ ok: false, error: "Candidate not found." });
      const want = String((req.query && req.query.skill) || "").toLowerCase();
      const row = repo.listCandidateSkills(cand.id).find((x) => String(x.skill).toLowerCase() === want && x.levelOfEvidence === "verified_by_recruiter");
      if (!row) return res.status(404).json({ ok: false, error: "No recruiter-added skill with that name." });
      repo.deleteCandidateSkill(row.id, "talent-admin");
      res.json({ ok: true, candidateId: cand.id, skill: row.skill });
    } catch {
      res.status(500).json({ ok: false, error: "Could not remove the skill." });
    }
  });

  // Re-read the skills of a stored resume with the current skill list. No new upload is needed.
  // Only the rules skills and years are refreshed. Skills a recruiter verified are never touched.
  router.post("/candidate/:id/reread", (req, res) => {
    try {
      const cand = repo.getCandidateById(String(req.params.id));
      if (!cand || cand.erasedAt) {
        return res.status(404).json({ ok: false, error: "Candidate not found." });
      }
      const resumes = repo.listResumesByCandidateId(cand.id);
      const latest = resumes[0] || null;
      if (!latest || !String(latest.extractedText || "").trim()) {
        return res.status(422).json({ ok: false, error: "No resume text is stored for this candidate." });
      }
      const before = repo.listCandidateSkills(cand.id).length;
      const profile = extractCandidateProfile(latest.extractedText);
      repo.saveCandidateProfile(
        {
          candidateId: cand.id,
          resumeId: latest.id,
          taxonomyVersion: require("../taxonomy/skills.json").version,
          extractorVersion: "rules-1",
          profileJson: profile,
          skillsFound: profile.skills.length,
        },
        "talent-admin"
      );
      repo.createAuditEntry({
        entityType: "Candidate",
        entityId: cand.id,
        action: "reread_skills",
        changes: { fields: ["profile", "skills"] },
        actor: "talent-admin",
      });
      const after = repo.listCandidateSkills(cand.id).length;
      res.json({ ok: true, candidateId: cand.id, skillsBefore: before, skillsAfter: after });
    } catch {
      res.status(500).json({ ok: false, error: "Could not re-read the resume." });
    }
  });

  // ---- Job requirements: what each job from the careers page is scored against ----
  const loadOpenings = () => (openingsLoader ? openingsLoader() : require("../../openings").load().openings);

  router.get("/jobs", (req, res) => {
    try {
      const jobs = loadOpenings()
        .filter((o) => o.status !== "closed")
        .map((o) => {
          const saved = repo.getJobById(o.id);
          const draft = careersJobs.deriveDraft(o);
          return {
            id: o.id,
            title: o.title,
            summary: o.summary || "",
            experience: o.experience || "",
            careersSkills: o.skills || [],
            state: careersJobs.stateFor(o, saved),
            confirmedAt: saved ? saved.lastUpdatedAt || null : null,
            saved: saved
              ? { mustHave: saved.mandatorySkills || [], niceToHave: saved.preferredSkills || [], minYears: saved.minimumExperience ?? null, experienceSkills: saved.experienceSkills || [], experienceSkillsSet: Boolean(saved.experienceSkillsSet) }
              : null,
            draft,
          };
        });
      res.json({ ok: true, jobs, skillOptions: (defaultTaxonomyForJobs.skills || []).map((x) => x.name).sort(), skillAliasMap: Object.fromEntries((defaultTaxonomyForJobs.skills || []).map((x) => [x.name, Array.isArray(x.aliases) ? x.aliases : []])) });
    } catch {
      res.status(500).json({ ok: false, error: "Could not load the jobs." });
    }
  });

  router.put("/jobs/:id", jsonBody, (req, res) => {
    try {
      const id = String(req.params.id);
      const opening = loadOpenings().find((o) => o.id === id && o.status !== "closed");
      if (!opening) return res.status(404).json({ ok: false, error: "That job is not open on the careers page." });
      const body = req.body || {};
      const must = careersJobs.normalizeSkills(body.mustHave);
      const nice = careersJobs.normalizeSkills(body.niceToHave);
      const unknown = [...must.unknown, ...nice.unknown];
      if (unknown.length) return res.status(400).json({ ok: false, error: "These skills are not in the skill list: " + unknown.slice(0, 5).join(", ") + "." });
      const niceOnly = nice.skills.filter((x) => !must.skills.includes(x));
      if (must.skills.length + niceOnly.length === 0) return res.status(400).json({ ok: false, error: "Choose at least one skill." });
      if (must.skills.length + niceOnly.length > 40) return res.status(400).json({ ok: false, error: "Too many skills. Keep it to 40 or fewer." });
      let minYears = null;
      if (body.minYears !== null && body.minYears !== undefined && body.minYears !== "") {
        minYears = Number(body.minYears);
        if (!Number.isFinite(minYears) || minYears < 0 || minYears > 40) return res.status(400).json({ ok: false, error: "Minimum years must be a number from 0 to 40." });
      }
      // Skills the years of experience are counted in. They must be skills of this job. Empty means total years only.
      const expArea = careersJobs.normalizeSkills(body.experienceSkills);
      if (expArea.unknown.length) return res.status(400).json({ ok: false, error: "These skills are not in the skill list: " + expArea.unknown.slice(0, 5).join(", ") + "." });
      const jobSkillSet = new Set([...must.skills, ...niceOnly]);
      if (expArea.skills.some((x) => !jobSkillSet.has(x))) return res.status(400).json({ ok: false, error: "Years can only be counted in skills that are on this job." });
      const existing = repo.getJobById(id);
      const fields = {
        title: opening.title,
        summary: opening.summary || "",
        category: opening.category || "",
        jobType: opening.type || "",
        workMode: opening.workMode || "",
        locations: opening.locations || [],
        experienceText: opening.experience || "",
        minimumExperience: minYears,
        maximumExperience: null,
        mandatorySkills: must.skills,
        preferredSkills: niceOnly,
        experienceSkills: expArea.skills,
        experienceSkillsSet: true,
        skills: Array.from(new Set([...must.skills, ...niceOnly])).sort(),
        status: "open",
        lastUpdatedAt: new Date().toISOString(),
      };
      if (existing) repo.updateJob(id, fields, "talent-admin");
      else repo.createJob({ id, ...fields }, "talent-admin");
      res.json({ ok: true, jobId: id, state: "confirmed", mustHave: must.skills, niceToHave: niceOnly, minYears, experienceSkills: expArea.skills });
    } catch {
      res.status(500).json({ ok: false, error: "Could not save the requirements." });
    }
  });

  // 4. Rule-based match
  router.post("/candidate/:id/match", (req, res) => {
    try {
      const jobId = String((req.query && req.query.job) || "").trim();
      if (!jobId) {
        return res.status(400).json({ ok: false, error: "Query parameter ?job=<id> is required." });
      }
      const cand = repo.getCandidateById(String(req.params.id));
      if (!cand || cand.erasedAt) {
        return res.status(404).json({ ok: false, error: "Candidate not found." });
      }
      const job = repo.getJobById(jobId);
      if (!job) {
        return res.status(404).json({ ok: false, error: "Job not found." });
      }

      // Same corpus as the CLI: every active candidate plus the job, so the score is the same in both places.
      let ranked;
      try {
        ranked = rankCandidatesForJob({ ...loadMatchInputs(repo), jobRequirement: job });
      } catch (e) {
        return res.status(400).json({ ok: false, error: "This job cannot be used for matching yet. It must be confirmed and open." });
      }
      const match = ranked.find((r) => r.candidateId === cand.id);
      if (!match) {
        return res.status(404).json({ ok: false, error: "Candidate not found." });
      }

      res.json({
        ok: true,
        match: {
          jobId: job.id,
          jobTitle: job.title,
          overallScore: match.overallScore,
          scoreBreakdown: match.scoreBreakdown,
          matchedMust: match.matchedMust,
          missingMust: match.missingMust,
          matchedNice: match.matchedNice,
          missingNice: match.missingNice,
          experience: match.experienceResult,
          textSimilarity: match.textSimilarity,
          concerns: match.concerns,
        },
      });
    } catch {
      res.status(500).json({ ok: false, error: "Could not score candidate." });
    }
  });

  // 5. Add-only AI analysis (never alters score or years)
  router.post("/candidate/:id/ai-analysis", async (req, res) => {
    let runtime;
    try {
      runtime = getRuntimeLlmConfig(repo, { masterKey });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err.message });
    }

    if (!runtime.aiEnabled) {
      return res.status(400).json({ ok: false, error: "AI analysis is disabled (aiEnabled is false)." });
    }
    if (!runtime.baseUrl || !runtime.apiKey || !runtime.model) {
      return res.status(400).json({ ok: false, error: "AI baseUrl, model, and apiKey must be configured." });
    }

    const urlCheck = await validateBaseUrl(runtime.baseUrl, { allowlist, dnsLookup: dnsLookup || undefined });
    if (!urlCheck.ok) {
      return res.status(400).json({ ok: false, error: urlCheck.error });
    }

    const cand = repo.getCandidateById(String(req.params.id));
    if (!cand || cand.erasedAt) {
      return res.status(404).json({ ok: false, error: "Candidate not found." });
    }
    const resumes = repo.listResumesByCandidateId(cand.id);
    const latest = resumes[0] || null;
    const rawText = latest ? latest.extractedText || latest.cleanedText || "" : "";
    if (!rawText.trim()) {
      return res.status(400).json({ ok: false, error: "No extracted resume text available for candidate." });
    }

    const redacted = redactResumeText(rawText, cand);
    const injCheck = detectPromptInjection(redacted);
    const rulesSkills = repo.listCandidateSkills(cand.id);

    try {
      const client = createLlmClient({
        baseUrl: urlCheck.normalizedUrl,
        apiKey: runtime.apiKey,
        timeoutMs: runtime.timeoutMs || 120000,
        maxRetries: 1,
        fetchImpl: fetchImpl || undefined,
      });

      const extraBody = runtime.thinkingEnabled ? null : { chat_template_kwargs: { enable_thinking: false } };
      const resp = await client.chatCompletions({
        model: runtime.model,
        messages: buildExtractionMessages(redacted),
        maxTokens: runtime.maxTokens || 4000,
        extraBody,
      });

      const parsed = validateAndFilterReply(resp.content, redacted);
      const added = applyAddOnlyMode({
        rulesSkills,
        rulesYears: cand.experienceYears,
        llmProfile: parsed.profile,
      });

      repo.createAuditEntry({
        entityType: "Candidate",
        entityId: cand.id,
        action: "ai_analysis",
        changes: { fields: ["suggestedSkills", "injectionFlagged", "model"] },
        actor: "talent-admin",
      });

      res.json({
        ok: true,
        candidateId: cand.id,
        model: runtime.model,
        injectionFlagged: injCheck.flagged,
        injectionConcern: injCheck.concern,
        suggestedSkills: added.suggestedSkills,
        unsupportedDroppedCount: parsed.unsupportedSkills.length,
        experienceYears: cand.experienceYears,
        note: "Add-only suggestions; rule-based score and years are unchanged.",
      });
    } catch (err) {
      res.status(502).json({ ok: false, error: scrubSecret(err.message, runtime.apiKey) });
    }
  });

  // Rules score for one candidate and one job, or null when the job cannot be ranked.
  function rulesScoreFor(job, candidateId) {
    try {
      const ranked = rankCandidatesForJob({ ...loadMatchInputs(repo), jobRequirement: job });
      const row = ranked.find((r) => r.candidateId === candidateId);
      return row ? row.overallScore : null;
    } catch {
      return null;
    }
  }

  // A stored AI opinion is only reused while the resume, the job and the prompt are the same as when it was made.
  function freshStoredFit(cand, job) {
    const stored = repo.getAiFit(cand.id, job.id);
    if (!stored) return null;
    const latest = repo.listResumesByCandidateId(cand.id)[0] || null;
    if (!latest || stored.resumeId !== latest.id) return null;
    if (stored.jobStamp !== String(job.lastUpdatedAt || "")) return null;
    if (stored.promptVersion !== FIT_PROMPT_VERSION) return null;
    return stored;
  }

  function opinionFromStored(stored, job, cand, primary) {
    const raw = stored.opinion;
    const ruleSkills = new Set(repo.listCandidateSkills(cand.id).map((x) => String(x.skill).toLowerCase()));
    const rulesScore = rulesScoreFor(job, cand.id);
    const opinion = guardFitOpinion(raw, job, ruleSkills, rulesScore, { primary });
    // A skill a recruiter added since is no longer missing or unverified.
    opinion.missingSkills = (raw.missingSkillsShown || []).filter((x) => !ruleSkills.has(String(x).toLowerCase()));
    opinion.unverifiedShown = (raw.unverifiedShownStored || []).filter((x) => !ruleSkills.has(String(x).toLowerCase()));
    return opinion;
  }

  // Stored AI scores for one job, with today's rules score, for the ranked list.
  router.get("/job/:id/ai-fits", (req, res) => {
    try {
      const job = repo.getJobById(String(req.params.id));
      if (!job) return res.status(404).json({ ok: false, error: "Job not found." });
      const primary = getPublicSettings(repo).aiPrimary;
      const out = [];
      for (const stored of repo.listAiFitsForJob(job.id)) {
        const cand = repo.getCandidateById(stored.candidateId);
        if (!cand || cand.erasedAt) continue;
        if (!freshStoredFit(cand, job)) continue;
        const op = opinionFromStored(stored, job, cand, primary);
        out.push({ candidateId: cand.id, aiScore: op.overall, rulesScore: op.rulesScore });
      }
      res.json({ ok: true, jobId: job.id, primary, fits: out });
    } catch {
      res.status(500).json({ ok: false, error: "Could not load AI scores." });
    }
  });

  // 5b. AI fit opinion for one candidate and one job. A second opinion with reasons; never changes the rules score.
  router.post("/candidate/:id/ai-fit", async (req, res) => {
    let runtime;
    try {
      runtime = getRuntimeLlmConfig(repo, { masterKey });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err.message });
    }
    if (!runtime.aiEnabled) {
      return res.status(400).json({ ok: false, error: "AI is switched off in Settings." });
    }
    if (!runtime.baseUrl || !runtime.apiKey || !runtime.model) {
      return res.status(400).json({ ok: false, error: "AI baseUrl, model, and apiKey must be configured." });
    }
    const urlCheck = await validateBaseUrl(runtime.baseUrl, { allowlist, dnsLookup: dnsLookup || undefined });
    if (!urlCheck.ok) {
      return res.status(400).json({ ok: false, error: urlCheck.error });
    }

    const jobId = String((req.query && req.query.job) || "").trim();
    if (!jobId) {
      return res.status(400).json({ ok: false, error: "Query parameter ?job=<id> is required." });
    }
    const cand = repo.getCandidateById(String(req.params.id));
    if (!cand || cand.erasedAt) {
      return res.status(404).json({ ok: false, error: "Candidate not found." });
    }
    const job = repo.getJobById(jobId);
    if (!job) {
      return res.status(404).json({ ok: false, error: "Job not found." });
    }
    const resumes = repo.listResumesByCandidateId(cand.id);
    const latest = resumes[0] || null;
    const rawText = latest ? latest.extractedText || latest.cleanedText || "" : "";
    if (!rawText.trim()) {
      return res.status(400).json({ ok: false, error: "No extracted resume text available for candidate." });
    }

    const redacted = redactResumeText(rawText, cand);
    const injCheck = detectPromptInjection(redacted);
    const primary = Boolean(runtime.aiPrimary);

    if (primary && !(req.query && req.query.refresh)) {
      const stored = freshStoredFit(cand, job);
      if (stored) {
        return res.json({
          ok: true, candidateId: cand.id, jobId: job.id, jobTitle: job.title, model: stored.model,
          injectionFlagged: injCheck.flagged, injectionConcern: injCheck.concern, cached: true, primary,
          opinion: opinionFromStored(stored, job, cand, primary),
          note: "AI score from the saved result. It is used as the main score, within 5 points of the rules and never above 93. Nobody is accepted or rejected by this.",
        });
      }
    }

    try {
      const client = createLlmClient({
        baseUrl: urlCheck.normalizedUrl,
        apiKey: runtime.apiKey,
        timeoutMs: runtime.timeoutMs || 120000,
        maxRetries: 1,
        fetchImpl: fetchImpl || undefined,
      });
      const extraBody = runtime.thinkingEnabled ? null : { chat_template_kwargs: { enable_thinking: false } };
      const resp = await client.chatCompletions({
        model: runtime.model,
        messages: buildFitMessages(redacted, job, aliasesForJob(job), experienceFactsFor(repo, cand, latest, job)),
        maxTokens: Math.min(runtime.maxTokens || 1500, 1500),
        extraBody,
      });
      const parsed = parseFitReply(resp.content);
      if (!parsed) {
        return res.status(502).json({ ok: false, error: "The AI answer could not be read. Try again." });
      }
      // Keep the AI's skill lists honest. Alternate names map to the job skill. Only skills that belong to this job stay.
      // A skill the rules already found in this resume is never reported as missing.
      const ruleSkills = new Set(repo.listCandidateSkills(cand.id).map((x) => String(x.skill).toLowerCase()));
      const mustSet = new Set((job.mandatorySkills || []).map((x) => x.toLowerCase()));
      const jobSet = new Set([...(job.mandatorySkills || []), ...(job.preferredSkills || [])].map((x) => x.toLowerCase()));
      const asJobSkills = (list, set) => careersJobs.normalizeSkills(list).skills.filter((x) => set.has(x.toLowerCase()));
      const aiMissing = asJobSkills(parsed.missingSkills, jobSet);
      const aiMissingLower = new Set(aiMissing.map((x) => x.toLowerCase()));
      // Must-have skills the AI says are shown, but the rules did not find in the resume. The recruiter should look at these.
      // A skill the AI also lists as missing is the AI contradicting itself, so it is not flagged here.
      // The AI's numbers are tied to the rules evidence: skills fit comes from the rules, and the overall score cannot sit
      // far above the rules score. The first numbers the AI gave stay visible as aiOverallRaw and aiSkillsFitRaw.
      const rulesScore = rulesScoreFor(job, cand.id);
      const missingShown = aiMissing.filter((x) => !ruleSkills.has(x.toLowerCase()));
      const unverified = asJobSkills(parsed.mustHaveShown, mustSet).filter((x) => !ruleSkills.has(x.toLowerCase()) && !aiMissingLower.has(x.toLowerCase()));
      repo.saveAiFit({
        candidateId: cand.id,
        jobId: job.id,
        resumeId: latest ? latest.id : "",
        jobStamp: String(job.lastUpdatedAt || ""),
        promptVersion: FIT_PROMPT_VERSION,
        model: runtime.model,
        opinion: Object.assign({}, parsed, { missingSkillsShown: missingShown, unverifiedShownStored: unverified }),
      });
      const opinion = guardFitOpinion(parsed, job, ruleSkills, rulesScore, { primary });
      opinion.missingSkills = missingShown;
      opinion.unverifiedShown = unverified;
      repo.createAuditEntry({
        entityType: "Candidate",
        entityId: cand.id,
        action: "ai_fit",
        changes: { fields: ["fitOpinion", "injectionFlagged", "model"] },
        actor: "talent-admin",
      });
      res.json({
        ok: true,
        candidateId: cand.id,
        jobId: job.id,
        jobTitle: job.title,
        model: runtime.model,
        injectionFlagged: injCheck.flagged,
        injectionConcern: injCheck.concern,
        cached: false,
        primary,
        opinion,
        note: primary ? "AI score is the main score, within 5 points of the rules and never above 93. Nobody is accepted or rejected by this." : "Second opinion only. The rules score, skills and years are unchanged, and nobody is accepted or rejected by this.",
      });
    } catch (err) {
      res.status(502).json({ ok: false, error: scrubSecret(err.message, runtime.apiKey) });
    }
  });

  // 6. Erase candidate
  router.delete("/candidate/:id", (req, res) => {
    try {
      const id = String(req.params.id);
      const cand = repo.getCandidateById(id);
      if (!cand) {
        return res.status(404).json({ ok: false, error: "Candidate not found." });
      }
      if (cand.erasedAt) {
        return res.json({ ok: true, candidateId: id, erased: true });
      }
      const result = repo.anonymiseCandidate(id, "talent-admin");
      for (const p of result.storagePathsToDelete || []) {
        if (p && fs.existsSync(p)) {
          try { fs.unlinkSync(p); } catch { /* ignore */ }
        }
      }
      res.json({ ok: true, candidateId: id, erased: true });
    } catch {
      res.status(500).json({ ok: false, error: "Could not erase candidate." });
    }
  });

  // 7. Audit log (field names and IDs only)

  // ---- Resource pool: an anonymized, cross-job view of people available to place. Combines the admin-maintained
  // bench (server/resources.js - no name field at all, public by design) with Talent candidates a recruiter has
  // explicitly marked visible here. Matching reuses the same scoring used for careers-page jobs; an ad-hoc JD
  // (one that is not a listed opening) is scored the same way, built from skills detected in the pasted text. ----
  router.patch("/candidate/:id/pool", jsonBody, (req, res) => {
    try {
      const cand = repo.getCandidateById(String(req.params.id));
      if (!cand || cand.erasedAt) return res.status(404).json({ ok: false, error: "Candidate not found." });
      const visible = (req.body || {}).visible === true;
      const updated = repo.updateCandidate(cand.id, { resourcePoolVisible: visible }, "talent-admin");
      res.json({ ok: true, candidateId: updated.id, resourcePoolVisible: !!updated.resourcePoolVisible });
    } catch (e) {
      res.status(500).json({ ok: false, error: "Could not save this." });
    }
  });

  function benchPoolEntry(o) {
    return { source: "bench", id: "bench-" + o.id, label: "Bench profile " + o.id, role: o.role, experience: o.experience, location: o.location, skills: o.skills || [], noticePeriod: o.noticePeriod || "" };
  }
  function candidatePoolEntry(cand) {
    const skills = (repo.listCandidateSkills(cand.id) || []).map((s) => s.skill).filter(Boolean);
    return { source: "talent", id: "talent-" + cand.id, label: makePseudonym(cand), role: cand.currentTitle || "", experience: cand.experienceYears != null ? cand.experienceYears + " years" : "", location: cand.location || "", skills, noticePeriod: "" };
  }
  function visiblePoolCandidates(repo) {
    return repo.listCandidates({ excludeErased: true }).filter((c) => !c.erasedAt && c.name !== "Erased" && c.resourcePoolVisible);
  }

  router.get("/pool", (req, res) => {
    try {
      const bench = resourcesBench.load().filter((o) => o.availability === "available").map(benchPoolEntry);
      const cands = visiblePoolCandidates(repo).map(candidatePoolEntry);
      res.json({ ok: true, pool: bench.concat(cands) });
    } catch (e) {
      res.status(500).json({ ok: false, error: "Could not load the resource pool." });
    }
  });

  router.post("/pool/match", jsonBody, (req, res) => {
    try {
      const body = req.body || {};
      let jobRequirement;
      let detectedSkills = [];
      if (body.jobId) {
        const job = repo.getJobById(String(body.jobId));
        if (!job) return res.status(404).json({ ok: false, error: "Job not found." });
        jobRequirement = job;
        detectedSkills = Array.from(new Set([...(job.mandatorySkills || []), ...(job.preferredSkills || [])]));
      } else {
        const text = String(body.jdText || "").slice(0, 8000);
        if (!text.trim()) return res.status(400).json({ ok: false, error: "Paste a job description, or pick an open role." });
        detectedSkills = careersJobs.skillsInText(text);
        if (!detectedSkills.length) return res.status(400).json({ ok: false, error: "No recognized skills were found in that text. Try naming specific skills (e.g. Apex, Python, SQL)." });
        const yrsMatch = text.match(/(\d+)\s*\+?\s*years?/i);
        jobRequirement = { id: "adhoc", title: "Ad-hoc requirement", status: "open", confirmed: true, summary: text, mandatorySkills: detectedSkills, preferredSkills: [], minimumExperience: yrsMatch ? Number(yrsMatch[1]) : null, experienceSkills: [] };
      }
      let ranked;
      try { ranked = rankCandidatesForJob({ ...loadMatchInputs(repo), jobRequirement }); }
      catch (e) { return res.status(400).json({ ok: false, error: "This job cannot be used for matching yet. It must be confirmed and open." }); }
      const visibleCandidates = new Map(visiblePoolCandidates(repo).map((c) => [c.id, c]));
      const talentResults = ranked
        .filter((r) => visibleCandidates.has(r.candidateId))
        .map((r) => ({ source: "talent", id: "talent-" + r.candidateId, label: makePseudonym(visibleCandidates.get(r.candidateId)), score: r.overallScore, matched: r.matchedMust, missing: r.missingMust }));
      const benchResults = resourcesBench.load().filter((o) => o.availability === "available").map((o) => {
        const skillSet = (o.skills || []).map((s) => String(s).toLowerCase());
        const matched = detectedSkills.filter((s) => skillSet.includes(String(s).toLowerCase()));
        const missing = detectedSkills.filter((s) => !skillSet.includes(String(s).toLowerCase()));
        const score = detectedSkills.length ? Math.round((matched.length / detectedSkills.length) * 100) : 0;
        return { source: "bench", id: "bench-" + o.id, label: "Bench profile " + o.id, role: o.role, experience: o.experience, score, matched, missing };
      });
      const results = talentResults.concat(benchResults).sort((a, b) => b.score - a.score);
      res.json({ ok: true, detectedSkills, jobTitle: jobRequirement.title, results });
    } catch (e) {
      res.status(500).json({ ok: false, error: "Could not run this match." });
    }
  });

  router.get("/audit", (req, res) => {
    try {
      const limit = Number((req.query && req.query.limit) || 100);
      const entries = repo.listAuditLogs({ limit });
      res.json({ ok: true, entries });
    } catch {
      res.status(500).json({ ok: false, error: "Could not load audit log." });
    }
  });

  return router;
}

module.exports = {
  createTalentAdminRouter,
};
