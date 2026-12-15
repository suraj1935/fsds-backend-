const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const express = require("express");
const helmet = require("helmet");
const cors = require("cors");
const rateLimit = require("express-rate-limit");
const multer = require("multer");
const { createStore } = require("./storage");
const { loadContent } = require("./content");
const openings = require("./openings");

const resourcesBench = require("./resources");
const applicantScore = require("./scoring/applicantScore");
const { smtpErrorInfo, smtpHint } = require("./diagnostics");
const { normalizeKey, adminFailMax, devAuthNote } = require("./keys");
const { createTalentAdminRouter } = require("./talent/api/talentAdminRouter");
const { createGenieQuestions, cleanAnswers } = require("./genieQuestions");
const { createInterview } = require("./interview");
const { createGenieVoice } = require("./genieVoice");
const { cleanInterview, buildProfile } = require("./interview/profile");
const { genieSettings } = require("./genie/settings");
const { mountGenieRoutes } = require("./genie/routes");
const applications = require("./genie/applications");

const publicDir = path.join(__dirname, "..", "public");
const { check } = require(path.join(publicDir, "validate.js"));

const TOPICS = ["Jobs", "Resources", "Projects"];
const RESUME_EXT = [".pdf", ".doc", ".docx"];
const ALLOWED_EXT = [".pdf", ".doc", ".docx", ".txt", ".png", ".jpg", ".jpeg", ".xlsx", ".csv", ".pptx"];
const MAX_EMAIL_ATTEMPTS = 3;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clip = (s, n) => String(s ?? "").slice(0, n);
const extOf = (n) => path.extname(String(n || "")).toLowerCase();

// Keep only a safe display name for a file (used in the email and the lead record).
function safeName(n) {
  const base = path.basename(String(n || "file").replace(/\\/g, "/"));
  return base.replace(/[\u0000-\u001f<>:"|?*]/g, "").trim().slice(0, 100) || "file";
}

// Reject files whose content does not match their extension.
function fileLooksValid(f) {
  const ext = extOf(f.originalname);
  const h = f.buffer;
  if (!h || h.length < 4) return false;
  const pk = h[0] === 0x50 && h[1] === 0x4b;
  if (ext === ".pdf") return h.subarray(0, 4).toString("latin1") === "%PDF";
  if (ext === ".docx" || ext === ".xlsx" || ext === ".pptx") return pk;
  if (ext === ".doc") return pk || (h[0] === 0xd0 && h[1] === 0xcf) || h.subarray(0, 5).toString("latin1") === "{\\rtf";
  if (ext === ".png") return h[0] === 0x89 && h.subarray(1, 4).toString("latin1") === "PNG";
  if (ext === ".jpg" || ext === ".jpeg") return h[0] === 0xff && h[1] === 0xd8;
  if (ext === ".txt" || ext === ".csv") return !h.includes(0); // plain text has no NUL bytes
  return false;
}

/**
 * Build the Express app. Everything outside world-facing is injected so it can be tested:
 *   config, mailer ({ send(mailOptions) } or null), validateLead, leadsDir, retryDelaysMs
 */
function createApp({ config, mailer, validateLead, leadsDir, store: givenStore, content: givenContent, ask = null, retryDelaysMs = [30_000, 120_000, 600_000], talentIntake = null, talentAdmin = null, adminSessions = null, genie: givenGenie = null, interview: givenInterview = null, genieEnv = process.env, genieProviders = null }) {
  const genieConfig = genieSettings(genieEnv);
  const profileFlow = genieConfig.flow === "profile";
  const store = givenStore || createStore({ type: config.STORAGE || "file", dir: leadsDir });
  const content = givenContent || loadContent(path.join(__dirname, "..", "data"));
  const askEnabled = !!(ask && ask.enabled);
  const timers = new Set();
  const pendingIntakes = new Set();

  function trackIntake(promise) {
    pendingIntakes.add(promise);
    const safePromise = promise
      .then(() => ({ ok: true }))
      .catch(() => ({ ok: false }))
      .finally(() => {
        pendingIntakes.delete(promise);
      });
    return safePromise;
  }

  async function waitForIntakes() {
    while (pendingIntakes.size > 0) {
      await Promise.allSettled([...pendingIntakes]);
    }
  }

  let lastIntakePromise = Promise.resolve({ ok: true });

  const app = express();
  app.disable("x-powered-by");
  app.getLastIntakePromise = () => lastIntakePromise;
  app.waitForIntakes = waitForIntakes;
  app.getPendingIntakesCount = () => pendingIntakes.size;
  const tp = String(config.TRUST_PROXY ?? "1");
  app.set("trust proxy", /^\d+$/.test(tp) ? Number(tp) : tp === "true" ? true : tp === "false" ? false : tp);
  // The site (inline styles and scripts, Google Fonts, hosted logos, the map) needs a looser policy than a bare API.
  app.use(helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
        imgSrc: ["'self'", "data:", "https:"],
        connectSrc: ["'self'"],
        frameSrc: ["https://maps.google.com", "https://www.google.com"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        mediaSrc: ["'self'", "blob:"], // the genie's live voice arrives as a blob
      },
    },
  }));

  const origins = String(config.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const originAllowed = (o) => !o || origins.includes("*") || origins.includes(o);
  app.use(cors({ origin: (origin, cb) => cb(null, originAllowed(origin)), credentials: true }));

  app.get("/health", (req, res) => res.json({ ok: true }));

  // One script tag on the website is enough: the validator is served in front of the widget.
  // The menu and wording from /data travel in the same file, so the widget and the server always agree.
  const pageData = JSON.stringify({ conversation: content.conversation, resources: content.resources, ask: askEnabled })
    .replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  const bundle = "window.__CHATBOT_DATA=" + pageData + ";\n"
    + fs.readFileSync(path.join(publicDir, "validate.js"), "utf8") + "\n;\n" + fs.readFileSync(path.join(publicDir, "chatbot.js"), "utf8");
  app.get("/widget/chatbot.js", (req, res) => {
    res.type("application/javascript").set("Cache-Control", "public, max-age=300").send(bundle);
  });
  app.use("/widget", express.static(publicDir, { index: false, maxAge: "5m" }));

  // The website itself: the same server sends the pages, so the chatbot needs no extra address.
  app.get(["/leads", "/leads.html", "/admin"], (req, res) => res.set("X-Robots-Tag", "noindex, nofollow").sendFile(path.join(__dirname, "..", "site", "leads.html")));
  app.get("/admin/talent-escape.js", (req, res) => res.type("application/javascript").set("Cache-Control", "no-store").sendFile(path.join(publicDir, "talent-escape.js")));
  app.get("/admin/talent-ui.js", (req, res) => res.type("application/javascript").set("Cache-Control", "no-store").sendFile(path.join(publicDir, "talent-ui.js")));
  for (const f of ["admin-shell.js", "admin-settings.js"]) {
    app.get("/admin/" + f, (req, res) => res.type("application/javascript").set("Cache-Control", "no-store").sendFile(path.join(publicDir, f)));
  }
  app.get("/careers", (req, res) => res.set("Cache-Control", "no-store").sendFile(path.join(__dirname, "..", "site", "careers.html")));
  app.get("/resources", (req, res) => res.set("Cache-Control", "no-store").sendFile(path.join(__dirname, "..", "site", "resources.html")));
  app.get("/projects", (req, res) => res.set("Cache-Control", "no-store").sendFile(path.join(__dirname, "..", "site", "projects.html")));
  // An experiment: the same careers page with a switch on. Not linked anywhere and kept out of search.
  // /careers itself is not touched. It needs the profile flow and the genie chat.
  app.get("/careers/exp", (req, res, next) => {
    if (!profileFlow || !config.GENIE_QUESTIONS_ENABLED) return next();
    fs.readFile(path.join(__dirname, "..", "site", "careers.html"), "utf8", (err, html) => {
      if (err) return next(err);
      res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" }).type("html").send(html
        .replace("<head>", '<head>\n<meta name="robots" content="noindex, nofollow">')
        .replace('<script src="/genie-profile.js"></script>', '<script src="/genie-profile.js"></script>\n<script src="/genie-exp.js"></script>'));
    });
  });
  app.get("/privacy",(req, res) => res.sendFile(path.join(__dirname, "..", "site", "privacy.html")));
  app.use(express.static(path.join(__dirname, "..", "site"), { index: "index.html", maxAge: "5m", setHeaders: (res, f) => { if (/\.(html|css|js)$/i.test(f)) res.set("Cache-Control", "no-cache"); } }));

  // A browser form post does not need CORS permission to arrive, so refuse unknown sites here too.
  app.use("/api", (req, res, next) => {
    // A page served by this same server (the admin panel, the careers page) always counts as allowed.
    let sameSite = false;
    try { sameSite = !!req.headers.origin && new URL(req.headers.origin).host === req.headers.host; } catch (e) { /* bad Origin header */ }
    if (!sameSite && !originAllowed(req.headers.origin)) return res.status(403).json({ ok: false, success: false, error: "Origin not allowed", reason: "Origin not allowed" });
    next();
  });

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 3 * 1024 * 1024, files: 3, fields: 16, fieldSize: 16 * 1024, parts: 20 },
    fileFilter: (req, file, cb) => (ALLOWED_EXT.includes(extOf(file.originalname)) ? cb(null, true) : cb(new Error("File type not allowed"))),
  });

  const tooMany = { ok: false, success: false, error: "Too many messages from this connection. Please try again in a while.", reason: "Too many messages from this connection. Please try again in a while." };
  const hourly = rateLimit({ windowMs: 60 * 60_000, max: Number(config.RATE_HOURLY_MAX) || 20, message: tooMany, standardHeaders: true, legacyHeaders: false });
  const burst = rateLimit({ windowMs: 10 * 60_000, max: Number(config.RATE_BURST_MAX) || 3, message: tooMany, standardHeaders: true, legacyHeaders: false, skipFailedRequests: true });

  async function deliver(id) {
    const rec = await store.getLead(id);
    if (!rec || rec.emailStatus !== "pending" || !mailer) return;
    try {
      const attachments = await Promise.all((rec.files || []).map(async (f) => ({ filename: f.name, content: await store.readAttachment(rec, f) })));
      const row = (k, v) => `<tr><td style="padding:4px 12px 4px 0;color:#666;vertical-align:top">${k}</td><td style="padding:4px 0">${v}</td></tr>`;
      await mailer.send({
        from: `"Website Chatbot" <${config.SMTP_USER}>`,
        to: config.LEAD_TO,
        replyTo: rec.email || undefined,
        subject: `Website chatbot: ${rec.topic} - ${rec.name}`,
        html: `<h2>New website enquiry: ${esc(rec.topic)}</h2><table>`
          + row(rec.topic === "Jobs" ? "Looking for" : rec.topic === "Projects" ? "Project" : "Needs", esc(rec.query).replace(/\n/g, "<br>"))
          + row("Name", esc(rec.name)) + row("Contact", esc(rec.contact))
          + (rec.email ? row("Email", esc(rec.email)) : "") + (rec.experience ? row("Experience", esc(rec.experience)) : "") + (rec.message ? row("Message", esc(rec.message).replace(/\n/g, "<br>")) : "")
          + (rec.currentCtc ? row("Current CTC (LPA)", esc(rec.currentCtc)) : "") + (rec.expectedCtc ? row("Expected CTC (LPA)", esc(rec.expectedCtc)) : "")
          + (rec.genie && rec.genie.callMe ? row("Likes to be called", esc(rec.genie.callMe)) : "") + (rec.genie && rec.genie.roleExperience ? row("Years in this role", esc(rec.genie.roleExperience)) : "")
          + (rec.resubmittedAt ? row("Resubmitted", "Yes, submission " + esc(rec.attempts) + " from this candidate") : "")
          + (rec.screening && rec.screening.length ? row("Genie questions", rec.screening.map((x) => "<b>" + esc(x.q) + "</b><br>" + esc(x.a).replace(/\n/g, "<br>")).join("<br><br>")) : "")
          + (rec.score && rec.score.score != null ? row("Resume score", rec.score.score + "% (" + (rec.score.matched || []).length + " of " + ((rec.score.matched || []).length + (rec.score.missing || []).length) + " role skills found" + (rec.score.lowMatch ? ", low match" : "") + ")") : "")
          + (rec.interviewProfile ? row("Interview chat", (rec.interview.transcript || []).map((x) => "<b>" + esc(x.q) + "</b><br>" + esc(x.a || "(not worked on this)").replace(/\n/g, "<br>")).join("<br><br>")) : "")
          + row("Attachments", rec.files && rec.files.length ? rec.files.map((f) => esc(f.name)).join(", ") : "none")
          + row("Page", esc(rec.page))
          + `</table>`,
        attachments,
      });
      rec.emailStatus = "sent";
      rec.emailSentAt = new Date().toISOString();
      await store.updateLead(id, rec);
    } catch (e) {
      rec.emailAttempts = (rec.emailAttempts || 0) + 1;
      rec.emailError = clip(e && e.message, 200);
      if (rec.emailAttempts >= MAX_EMAIL_ATTEMPTS) {
        rec.emailStatus = "failed";
        const info = smtpErrorInfo(e);
        console.error(JSON.stringify({ evt: "email_failed", id, attempts: rec.emailAttempts, code: info.code, category: info.category, check: smtpHint(info.category) }));
      } else {
        const t = setTimeout(() => { timers.delete(t); deliver(id); }, retryDelaysMs[rec.emailAttempts - 1] ?? 600_000);
        if (t.unref) t.unref();
        timers.add(t);
      }
      try { await store.updateLead(id, rec); } catch (we) { console.error("could not update lead record:", we.message); }
    }
  }

  const handleLead = (req, res) => {
    upload.any()(req, res, async (err) => {
      const fail = (error, field, status = 400) => res.status(status).json({ ok: false, success: false, error, reason: error, field });
      if (err) {
        const msg = err.code === "LIMIT_FILE_SIZE" ? "That file is over 3 MB." : err.code === "LIMIT_FILE_COUNT" ? "Too many files attached." : err.message;
        return fail(msg, undefined);
      }
      try {
        const b = req.body || {};
        if (b.website) return res.json({ ok: true, success: true }); // honeypot

        const files = req.files || [];
        const topic = TOPICS.find((t) => t === b.topic);
        if (!topic) return fail("Please choose Jobs, Resources or Projects.", "topic");

        // The widget checks all of this too. Checking again here stops anyone posting to the API directly.
        const q = topic === "Resources"
          ? (content.resourceValues.has(String(b.query || "").trim())
              ? { ok: true, value: String(b.query).trim() }
              : { ok: false, error: "Please choose one of the options." })
          : check(topic === "Jobs" ? "role" : "query", b.query);
        if (!q.ok) return fail(q.error, "query");
        const nm = check("name", b.name);
        if (!nm.ok) return fail(nm.error, "name");
        const ct = check("contact", b.contact);
        if (!ct.ok) return fail(ct.error, "contact");

        if (topic === "Jobs") {
          const resume = files.filter((f) => RESUME_EXT.includes(extOf(f.originalname)));
          if (!resume.length) return fail("Please attach your resume as a PDF, DOC or DOCX file.", "resume");
          if (files.length !== resume.length) return fail("Only a resume (PDF, DOC or DOCX) can be attached for jobs.", "resume");
        }
        if (files.some((f) => !fileLooksValid(f))) {
          return fail("One of the files looks damaged or is not the type its name says. Please attach it again.", topic === "Jobs" ? "resume" : "files");
        }

        // Last and advisory: only name and query are ever sent to the AI check.
        const ai = (await validateLead({ topic, name: nm.value, query: q.value })) || { valid: true };
        if (ai.valid === false) {
          const reason = ai.reason || "Please provide valid information.";
          return fail(reason, ai.field === "name" ? "name" : "query");
        }

        const id = crypto.randomUUID();
        const record = {
          id, topic, query: q.value, name: nm.value, contact: ct.value, email: ct.email || "",
          files: [], page: clip(b.page, 300), message: clip(b.message, 1500).trim(), receivedAt: new Date().toISOString(),
          emailStatus: mailer ? "pending" : "not_configured", emailAttempts: 0,
        };
        const saved = await store.saveLead(record, files.map((f) => ({ name: safeName(f.originalname), ext: extOf(f.originalname), buffer: f.buffer })));
        console.log(JSON.stringify({ evt: "lead_saved", id, topic, files: saved.files.length }));

        res.json({ ok: true, success: true, agentReply: ai.agent_reply || null });
        deliver(id); // after the reply; a failure is retried and recorded, the visitor is not affected

        if (talentIntake && topic === "Jobs") {
          const resumeMulterFile = files.find((f) => RESUME_EXT.includes(extOf(f.originalname)));
          const storedFile = (saved.files || []).find((f) => resumeMulterFile && f.name === safeName(resumeMulterFile.originalname)) || (saved.files || [])[0];
          const resumePayload = resumeMulterFile ? {
            buffer: resumeMulterFile.buffer,
            size: resumeMulterFile.size || resumeMulterFile.buffer.length,
            mimetype: resumeMulterFile.mimetype,
            originalname: resumeMulterFile.originalname,
            safeName: safeName(resumeMulterFile.originalname),
            stored: storedFile ? storedFile.stored : `${id}_0${extOf(resumeMulterFile.originalname)}`,
          } : null;

          const p = Promise.resolve()
            .then(() => talentIntake.ingestJobsLead(saved, resumePayload))
            .catch((e) => console.error("Talent intake error:", e && e.message));
          lastIntakePromise = trackIntake(p);
        }
      } catch (e) {
        console.error("lead error:", e.message);
        res.status(500).json({ ok: false, success: false, error: "Could not send. Please try again.", reason: "Could not send. Please try again." });
      }
    });
  };

  // Questions answered from data/knowledge. Only active when that folder has content.
  if (askEnabled) {
    const askLimit = rateLimit({ windowMs: 10 * 60_000, max: Number(config.ASK_RATE_MAX) || 30, message: tooMany, standardHeaders: true, legacyHeaders: false });
    app.post("/api/ask", askLimit, express.json({ limit: "4kb" }), async (req, res) => {
      try {
        const r = await ask.answer(req.body && req.body.question);
        res.json({ ok: true, success: true, mode: r.mode, answer: r.answer, sources: r.sources });
      } catch (e) {
        console.error("ask error:", e.message);
        res.status(500).json({ ok: false, success: false, error: "Could not answer right now.", reason: "Could not answer right now." });
      }
    });
  }

  // ---- Career Genie: a few questions for the chosen role (off unless GENIE_QUESTIONS_ENABLED) ----
  const genie = givenGenie || createGenieQuestions({ enabled: !!config.GENIE_QUESTIONS_ENABLED, dailyLimit: Number(config.GENIE_DAILY_LIMIT) || 100 });
  const genieLimit = rateLimit({ windowMs: 10 * 60_000, max: 30, message: tooMany, standardHeaders: true, legacyHeaders: false });
  app.get("/api/careers/genie-questions", genieLimit, async (req, res) => {
    try {
      const r = await genie.forRole(String((req.query && req.query.role) || ""));
      res.set("Cache-Control", "no-store").json({ ok: true, enabled: r.enabled, source: r.source, questions: r.questions });
    } catch (e) {
      console.error("genie questions error:", e.message);
      res.json({ ok: true, enabled: false, source: "error", questions: [] });
    }
  });

  // ---- Genie voice (ElevenLabs): the key stays here, the page only gets audio. Off unless a key and voice ids are set. ----
  const genieVoice = createGenieVoice(process.env);
  const voiceLimit = rateLimit({ windowMs: 10 * 60_000, max: 60, message: tooMany, standardHeaders: true, legacyHeaders: false });
  app.get("/api/careers/voice/config", (req, res) => res.set("Cache-Control", "no-store").json({ ok: true, ...genieVoice.config() }));
  app.get("/api/careers/voice/speak", voiceLimit, async (req, res) => {
    try {
      const r = await genieVoice.speak(String(req.query.voice || ""), String(req.query.text || ""));
      if (r.status !== 200) return res.status(r.status).end();
      res.set({ "Content-Type": "audio/mpeg", "Content-Length": String(r.stat.size), "Cache-Control": "public, max-age=86400" });
      fs.createReadStream(r.file).pipe(res);
    } catch (e) {
      console.error("genie voice error:", e.message);
      res.status(502).end();
    }
  });

  // ---- Interview chat: next question from the answers so far (off unless GENIE_QUESTIONS_ENABLED) ----
  const interview = givenInterview || createInterview({ enabled: !!config.GENIE_QUESTIONS_ENABLED, aiEnabled: () => loadInterviewAgentSettings().aiFollowUpsEnabled, dailyLimit: Number(config.INTERVIEW_AI_DAILY_LIMIT) || 200 });
  const interviewLimit = rateLimit({ windowMs: 10 * 60_000, max: 60, message: tooMany, standardHeaders: true, legacyHeaders: false });
  app.post("/api/careers/interview/next", interviewLimit, express.json({ limit: "32kb" }), async (req, res) => {
    try {
      res.set("Cache-Control", "no-store").json(await interview.next(req.body));
    } catch (e) {
      console.error("interview error:", e.message);
      res.json({ ok: true, enabled: false, done: true, question: null });
    }
  });

  app.post("/api/submit-lead", hourly, burst, handleLead);
  app.post("/api/lead", hourly, burst, handleLead);


  // ---- Careers page: a job seeker's application is saved as a "Jobs" lead, like the chatbot's ----
  const handleApply = (req, res) => {
    upload.any()(req, res, async (err) => {
      const fail = (error, field, status = 400) => res.status(status).json({ ok: false, success: false, error, reason: error, field });
      if (err) {
        const msg = err.code === "LIMIT_FILE_SIZE" ? "That file is over 3 MB." : err.code === "LIMIT_FILE_COUNT" ? "Too many files attached." : err.message;
        return fail(msg);
      }
      try {
        const b = req.body || {};
        if (b.website) return res.json({ ok: true, success: true }); // honeypot
        const nm = check("name", b.name);
        if (!nm.ok) return fail(nm.error, "name");
        const email = String(b.email || "").trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 120) return fail("Please enter a valid email.", "email");
        const phone = clip(String(b.phone || "").replace(/[^\d+\-() ]/g, ""), 20);
        const files = req.files || [];
        if (files.length > 1) return fail("Please attach one resume.", "resume");
        if (files.length === 1) {
          if (!RESUME_EXT.includes(extOf(files[0].originalname))) return fail("Please attach your resume as a PDF, DOC or DOCX file.", "resume");
          if (!fileLooksValid(files[0])) return fail("That file looks damaged or is not the type its name says.", "resume");
        }
        const id = crypto.randomUUID();
        const record = {
          id, topic: "Jobs", source: "careers", query: clip(b.role, 160).trim() || "General profile",
          name: nm.value, contact: phone || email, email, phone,
          experience: clip(b.experience, 20).trim(), message: clip(b.message, 1500).trim(),
          screening: cleanAnswers(b.answers),
          interview: cleanInterview(b.interview),
          files: [], page: clip(b.page || "careers", 300), receivedAt: new Date().toISOString(),
          status: "new", emailStatus: mailer ? "pending" : "not_configured", emailAttempts: 0,
        };
        if (record.interview) record.interviewProfile = buildProfile(record.interview);
        // Optional CTC and chat details. Stored with the lead, never given to the scorer.
        const currentCtc = clip(b.currentCtc, 20).trim(), expectedCtc = clip(b.expectedCtc, 20).trim();
        if (currentCtc) record.currentCtc = currentCtc;
        if (expectedCtc) record.expectedCtc = expectedCtc;
        const genieDetails = applications.cleanGenie(b.genie);
        if (genieDetails) record.genie = genieDetails;
        // Local match score. A failure here must never stop the application.
        let shown = null;
        let op = null;
        let resumeText = "";
        try {
          op = openings.load().openings.find((o) => o.title === record.query) || null;
          resumeText = await applicantScore.readText(files[0]);
          const res0 = applicantScore.scoreApplication({
            resumeText, opening: op, roleTitle: record.query,
            experience: record.experience, interview: record.interview,
          });
          record.score = res0;
          shown = applicantScore.applicantView(res0);
        } catch (e) { console.error("score error:", e && e.message); }
        const attachments = files.map((f) => ({ name: safeName(f.originalname), ext: extOf(f.originalname), buffer: f.buffer }));
        const reply = { ok: true, success: true, score: shown, callMe: record.interview ? record.interview.callMe : "" };
        let replaced = false;
        if (!profileFlow) {
          await store.saveLead(record, attachments);
        } else {
          // One lead per candidate: a later application updates it, up to the attempt limit.
          const outcome = await applications.oneAtATime(email, async () => {
            const token = clip(b.applicationToken, 64);
            const previous = await applications.findPrevious(store, { token, email });
            if (previous && (previous.record.attempts || 1) >= genieConfig.maxAttempts) return { limit: true };
            const fresh = previous && previous.owner ? token : applications.newToken();
            const dropped = previous ? applications.mergeWithPrevious(record, previous) : [];
            record.attempts = record.attempts || 1;
            record.applyTokenHash = applications.sha(fresh);
            if (previous) await store.replaceLead(record, attachments, dropped);
            else await store.saveLead(record, attachments);
            return { token: fresh, replaced: !!previous };
          });
          if (outcome.limit) return res.json({ ok: true, success: true, limit: true, score: null });
          replaced = outcome.replaced;
          let judged = { opening: op, score: record.score };
          if (record.query === "General profile") {
            // The best role decides the ending only. It is not stored or named, and no match card is shown.
            reply.score = null;
            try {
              judged = applications.bestOpening(openings.load().openings, (o) => applicantScore.scoreApplication({
                resumeText, opening: o, roleTitle: o.title, experience: record.experience, interview: record.interview,
              })) || { opening: null, score: null };
            } catch (e) { console.error("score error:", e && e.message); judged = { opening: null, score: null }; }
          }
          reply.ending = applications.endingFor(judged.score, judged.opening, genieConfig);
          reply.token = outcome.token;
        }
        console.log(JSON.stringify({ evt: replaced ? "lead_updated" : "lead_saved", id: record.id, topic: "Jobs", source: "careers", files: files.length }));
        res.json(reply);
        deliver(record.id);

        if (talentIntake) {
          const resumeMulterFile = files[0] || null;
          const storedFile = (record.files || [])[0] || null;
          const resumePayload = resumeMulterFile ? {
            buffer: resumeMulterFile.buffer,
            size: resumeMulterFile.size || resumeMulterFile.buffer.length,
            mimetype: resumeMulterFile.mimetype,
            originalname: resumeMulterFile.originalname,
            safeName: safeName(resumeMulterFile.originalname),
            stored: storedFile ? storedFile.stored : `${record.id}_0${extOf(resumeMulterFile.originalname)}`,
          } : null;

          const p = Promise.resolve()
            .then(() => talentIntake.ingestJobsLead(record, resumePayload, { replace: replaced }))
            .catch((e) => console.error("Talent intake error:", e && e.message));
          lastIntakePromise = trackIntake(p);
        }
      } catch (e) {
        console.error("apply error:", e.message);
        res.status(500).json({ ok: false, success: false, error: "Could not send. Please try again.", reason: "Could not send. Please try again." });
      }
    });
  };
  app.post("/api/apply", hourly, burst, handleApply);

  // ---- Genie profile flow: which flow is on, speech to text and the owner's voice ----
  mountGenieRoutes(app, { settings: genieConfig, ...(genieProviders ? { providers: genieProviders } : {}) });

  // ---- Owner's lead dashboard (site/leads.html). Off unless ADMIN_KEY is set. ----
  const adminKey = normalizeKey(config.ADMIN_KEY);
  const sha = (v) => crypto.createHash("sha256").update(String(v)).digest();
  // Requests that carry no key and no session cookie guess nothing, so they never count toward the lockout.
  // A wrong key or a stale session still counts (20 in 10 minutes), exactly as before.
  const carriesCredentials = (req) => /^Bearer /.test(req.headers.authorization || "") || String(req.headers.cookie || "").includes("admin_session=");
  const adminFails = rateLimit({ windowMs: 10 * 60_000, max: adminFailMax(process.env), message: { ok: false, error: "Too many attempts. Try again later." }, standardHeaders: true, legacyHeaders: false, skipSuccessfulRequests: true, skip: (req) => !carriesCredentials(req), handler: (req, res, next, options) => { devAuthNote(process.env, req, adminKey, "locked_429"); res.status(options.statusCode).json(options.message); } });
  const adminKeyMatches = (v) => Boolean(adminKey) && crypto.timingSafeEqual(sha(normalizeKey(v)), sha(adminKey));
  // The emergency key is the existing Bearer ADMIN_KEY. It counts as owner and every use is logged (at most once a minute).
  let lastEmergencyLog = 0;
  function noteEmergencyUse(req) {
    const t = Date.now();
    if (t - lastEmergencyLog < 60_000) return;
    lastEmergencyLog = t;
    try { if (adminSessions) adminSessions.store.audit("emergency-key", "emergency_key_use", req.method, ""); } catch { /* audit must not block */ }
    console.log(JSON.stringify({ evt: "admin_emergency_key", method: req.method }));
  }
  // A guard accepts the emergency key (owner) or a signed-in session whose role is in `roles`.
  const makeGuard = (roles) => async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    const m = /^Bearer (.+)$/.exec(req.headers.authorization || "");
    if (m && adminKeyMatches(m[1])) {
      req.admin = { type: "emergency", role: "owner" };
      noteEmergencyUse(req);
      return next();
    }
    if (adminSessions && !m) {
      try {
        const r = await adminSessions.check(req, roles);
        if (r.ok) { req.admin = r.admin; return next(); }
        return res.status(r.status).json({ ok: false, error: r.error });
      } catch (e) {
        console.error("admin guard error:", e.message);
        return res.status(500).json({ ok: false, error: "Server error." });
      }
    }
    if (!adminKey && !adminSessions) return res.status(404).json({ ok: false, error: "Not found" });
    devAuthNote(process.env, req, adminKey, "wrong_key_401");
    return res.status(401).json({ ok: false, error: "Wrong access key." });
  };
  const ALL_ROLES = ["owner", "recruiter", "viewer"];
  const adminAuth = makeGuard(ALL_ROLES); // read access: Leads and Careers
  const adminWrite = makeGuard(["owner", "recruiter"]); // change leads and job openings
  const adminOwner = makeGuard(["owner"]);
  if (adminSessions) adminSessions.mount(app, { guards: { any: adminAuth, owner: adminOwner }, limiter: adminFails, authLimiter: rateLimit({ windowMs: 10 * 60_000, max: 60, standardHeaders: true, legacyHeaders: false, message: "Too many attempts. Try again later." }), adminKeyMatches });
  app.get("/api/admin/system-status", adminFails, adminOwner, (req, res) => {
    res.json({ ok: true, mail: Boolean(mailer), retentionDays: Number(config.LEADS_RETENTION_DAYS) || 36500, talent: Boolean(config.TALENT_ADMIN_ENABLED), googleSignIn: Boolean(adminSessions) });
  });
  const STATUSES = ["new", "contacted", "qualified", "closed"];
  const publicLead = (r) => ({
    id: r.id, topic: r.topic, source: r.source || "chatbot", query: r.query, name: r.name, contact: r.contact, email: r.email || "",
    phone: r.phone || "", experience: r.experience || "", currentCtc: r.currentCtc || "", expectedCtc: r.expectedCtc || "", genie: r.genie || null, attempts: r.attempts || 1, resubmittedAt: r.resubmittedAt || "", message: r.message || "", screening: Array.isArray(r.screening) ? r.screening : [], interview: r.interview || null, interviewProfile: r.interviewProfile || null, score: r.score || null, review: r.review || null, page: r.page || "", receivedAt: r.receivedAt,
    status: STATUSES.includes(r.status) ? r.status : "new", note: r.note || "", emailStatus: r.emailStatus || "",
    files: (r.files || []).map((f) => ({ name: f.name })),
  });
  app.get("/api/admin/leads", adminFails, adminAuth, async (req, res) => {
    try {
      const out = [];
      for (const id of await store.listLeadIds()) { const r = await store.getLead(id); if (r) out.push(publicLead(r)); }
      out.sort((a, b) => String(b.receivedAt).localeCompare(String(a.receivedAt)));
      res.json({ ok: true, leads: out });
    } catch (e) { console.error("admin list error:", e.message); res.status(500).json({ ok: false, error: "Could not load leads." }); }
  });
  app.get("/api/admin/leads/:id/files/:n", adminFails, adminAuth, async (req, res) => {
    try {
      const r = await store.getLead(req.params.id); const f = r && (r.files || [])[Number(req.params.n)];
      if (!f) return res.status(404).json({ ok: false, error: "Not found" });
      const buf = await store.readAttachment(r, f);
      res.set({ "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename="${encodeURIComponent(safeName(f.name))}"`, "X-Content-Type-Options": "nosniff" }).send(buf);
    } catch (e) { res.status(500).json({ ok: false, error: "Could not read the file." }); }
  });
  // Read the resume text on screen. Nothing is sent anywhere. The original file is still available through Download.
  app.get("/api/admin/leads/:id/files/:n/text", adminFails, adminAuth, async (req, res) => {
    try {
      const r = await store.getLead(req.params.id); const f = r && (r.files || [])[Number(req.params.n)];
      if (!f) return res.status(404).json({ ok: false, error: "Not found" });
      const buf = await store.readAttachment(r, f);
      const text = await applicantScore.readText({ buffer: buf, name: f.name });
      res.json({ ok: true, name: f.name, text: text || "" });
    } catch (e) { res.status(500).json({ ok: false, error: "Could not read the file." }); }
  });
  app.patch("/api/admin/leads/:id", adminFails, adminWrite, express.json({ limit: "4kb" }), async (req, res) => {
    try {
      const r = await store.getLead(req.params.id);
      if (!r) return res.status(404).json({ ok: false, error: "Not found" });
      const b = req.body || {};
      if (b.status !== undefined) { if (!STATUSES.includes(b.status)) return res.status(400).json({ ok: false, error: "Bad status." }); r.status = b.status; }
      if (b.note !== undefined) r.note = clip(b.note, 500);
      if (b.review !== undefined) {
        const v = b.review || {}, DEC = ["", "accepted", "rejected"];
        if (typeof v !== "object" || (v.decision !== undefined && !DEC.includes(v.decision)) || (v.state !== undefined && !["", "reviewed"].includes(v.state))) return res.status(400).json({ ok: false, error: "Bad review." });
        r.review = { state: v.state === "reviewed" || DEC.indexOf(v.decision) > 0 ? "reviewed" : "", decision: v.decision || "", removed: v.removed === true, at: new Date().toISOString() };
      }
      if (b.moveToJob !== undefined) {
        if (r.topic !== "Jobs") return res.status(400).json({ ok: false, error: "Only job applications can be moved." });
        const title = clip(b.moveToJob, 160).trim();
        const target = openings.load().openings.find((o) => o.status !== "closed" && String(o.title).trim().toLowerCase() === title.toLowerCase());
        if (!title || !target) return res.status(400).json({ ok: false, error: "Choose an open role to move this candidate to." });
        r.query = target.title;
        r.review = { state: "", decision: "", removed: false, at: new Date().toISOString() };
      }
      await store.updateLead(r.id, r);
      res.json({ ok: true, lead: publicLead(r) });
    } catch (e) { res.status(500).json({ ok: false, error: "Could not save." }); }
  });

  // Move a Hiring candidate into the Talent resource pool: finds the Talent candidate this lead's
  // resume was already ingested as (via the Jobs intake pipeline) and flips resourcePoolVisible on
  // that record. Uses the ordinary Leads admin key (adminWrite), not the separate Talent key, since
  // this is triggered from the Hiring tab. If no Talent candidate exists yet for this lead (no resume
  // was processed), it says so rather than silently doing nothing.
  app.patch("/api/admin/leads/:id/talent-pool", adminFails, adminWrite, async (req, res) => {
    try {
      const r = await store.getLead(req.params.id);
      if (!r) return res.status(404).json({ ok: false, error: "Not found" });
      const repo = (talentAdmin && talentAdmin.repo) || (talentIntake && talentIntake.repo) || null;
      if (!repo) return res.status(400).json({ ok: false, error: "Talent is not set up on this server yet." });
      const app1 = repo.findApplicationByLeadId(r.id);
      if (!app1 || !app1.candidateId) {
        return res.status(404).json({ ok: false, error: "No Talent profile for this candidate yet. Their resume has not been processed into Talent." });
      }
      const cand = repo.getCandidateById(app1.candidateId);
      if (!cand || cand.erasedAt) {
        return res.status(404).json({ ok: false, error: "Their Talent profile was erased, so they cannot be added to the pool." });
      }
      const updated = repo.updateCandidate(cand.id, { resourcePoolVisible: true }, "admin-leads");
      res.json({ ok: true, resourcePoolVisible: !!updated.resourcePoolVisible });
    } catch (e) { console.error("move to talent pool:", e.message); res.status(500).json({ ok: false, error: "Could not add this candidate to the pool." }); }
  });


  // ---- Job openings: public list for the careers page, full control for the owner ----
  app.get("/api/openings", (req, res) => {
    res.set("Cache-Control", "no-cache");
    res.json({ ok: true, openings: openings.load().openings.filter((o) => o.status !== "closed").map(openings.publicView) });
  });
  app.get("/api/admin/openings", adminFails, adminAuth, (req, res) => {
    try { res.json({ ok: true, openings: openings.load().openings, options: { types: openings.TYPES, modes: openings.MODES, categories: openings.CATEGORIES } }); }
    catch (e) { res.status(500).json({ ok: false, error: "Could not load roles." }); }
  });
  const openingJson = express.json({ limit: "16kb" });
  const reply = (res, r, okStatus = 200) => r.ok ? res.status(okStatus).json({ ok: true, opening: r.opening }) : res.status(r.status || 400).json({ ok: false, error: r.error });
  app.post("/api/admin/openings", adminFails, adminWrite, openingJson, async (req, res) => {
    try { reply(res, await openings.create(req.body || {}), 201); } catch (e) { console.error("opening create:", e.message); res.status(500).json({ ok: false, error: "Could not save the role." }); }
  });
  app.put("/api/admin/openings/:id", adminFails, adminWrite, openingJson, async (req, res) => {
    try { reply(res, await openings.update(String(req.params.id), req.body || {})); } catch (e) { console.error("opening update:", e.message); res.status(500).json({ ok: false, error: "Could not save the role." }); }
  });
  app.delete("/api/admin/openings/:id", adminFails, adminWrite, async (req, res) => {
    try { const r = await openings.remove(String(req.params.id)); r.ok ? res.json({ ok: true }) : res.status(r.status || 400).json({ ok: false, error: r.error }); }
    catch (e) { console.error("opening delete:", e.message); res.status(500).json({ ok: false, error: "Could not delete the role." }); }
  });

  // ---- Available resources bench: public catalog for the Resources page, full control for the owner ----
  app.get("/api/resources", (req, res) => {
    res.set("Cache-Control", "no-cache");
    res.json({ ok: true, resources: resourcesBench.load().filter((o) => o.availability === "available").map(resourcesBench.publicView) });
  });
  app.get("/api/admin/resources", adminFails, adminAuth, (req, res) => {
    try { res.json({ ok: true, resources: resourcesBench.load(), options: { availability: resourcesBench.AVAILABILITY, categories: resourcesBench.CATEGORIES } }); }
    catch (e) { res.status(500).json({ ok: false, error: "Could not load the resources bench." }); }
  });
  const resourceJson = express.json({ limit: "16kb" });
  const replyResource = (res, r, okStatus = 200) => r.ok ? res.status(okStatus).json({ ok: true, resource: r.resource }) : res.status(r.status || 400).json({ ok: false, error: r.error });
  app.post("/api/admin/resources", adminFails, adminWrite, resourceJson, async (req, res) => {
    try { replyResource(res, await resourcesBench.create(req.body || {}), 201); } catch (e) { console.error("resource create:", e.message); res.status(500).json({ ok: false, error: "Could not save this profile." }); }
  });
  app.put("/api/admin/resources/:id", adminFails, adminWrite, resourceJson, async (req, res) => {
    try { replyResource(res, await resourcesBench.update(String(req.params.id), req.body || {})); } catch (e) { console.error("resource update:", e.message); res.status(500).json({ ok: false, error: "Could not save this profile." }); }
  });
  app.delete("/api/admin/resources/:id", adminFails, adminWrite, async (req, res) => {
    try { const r = await resourcesBench.remove(String(req.params.id)); r.ok ? res.json({ ok: true }) : res.status(r.status || 400).json({ ok: false, error: r.error }); }
    catch (e) { console.error("resource delete:", e.message); res.status(500).json({ ok: false, error: "Could not delete this profile." }); }
  });

  // ---- Job description to text: the admin reads a JD file into the Add new job form. Nothing is stored or logged. ----
  app.post("/api/admin/jd-text", adminFails, adminWrite, (req, res) => {
    upload.single("jd")(req, res, async (err) => {
      if (err) return res.status(400).json({ ok: false, error: err.code === "LIMIT_FILE_SIZE" ? "That file is over 3 MB." : "Could not read that file." });
      const f = req.file;
      if (!f || !RESUME_EXT.includes(extOf(f.originalname)) || !fileLooksValid(f)) return res.status(400).json({ ok: false, error: "Please attach a PDF, DOC or DOCX file." });
      try {
        const text = await applicantScore.readText({ buffer: f.buffer, name: f.originalname, originalname: f.originalname });
        res.json({ ok: true, text: clip(text || "", 20000) });
      } catch (e) { res.status(500).json({ ok: false, error: "Could not read that file." }); }
    });
  });

  // ---- Voice settings: the owner sets them, the careers pages read them. No secrets in here. ----
  const voiceFile = process.env.VOICE_SETTINGS_FILE || path.join(__dirname, "..", "data", "voice-settings.json");
  const VOICE_KINDS = ["browser-default", "browser", "chatterbox"];
  const VOICE_MODES = ["type", "typeHear", "talk", "talkRead"];
  const cleanVoice = (v) => {
    v = v && typeof v === "object" ? v : {};
    const m = v.modes && typeof v.modes === "object" ? v.modes : {};
    const vo = v.voice && typeof v.voice === "object" ? v.voice : {};
    const flag = (x, d) => (typeof x === "boolean" ? x : d);
    return {
      enabled: flag(v.enabled, true),
      modes: { talk: flag(m.talk, true), talkRead: flag(m.talkRead, true), typeHear: flag(m.typeHear, true) },
      expQuestion: flag(v.expQuestion, true),
      defaultMode: VOICE_MODES.includes(v.defaultMode) ? v.defaultMode : "type",
      voice: { kind: VOICE_KINDS.includes(vo.kind) ? vo.kind : "browser-default", name: clip(vo.name, 120).replace(/[\u0000-\u001f<>]/g, "") },
    };
  };
  const loadVoiceSettings = () => { try { return cleanVoice(JSON.parse(fs.readFileSync(voiceFile, "utf8"))); } catch (e) { return cleanVoice({}); } };
  app.get("/api/careers/voice-settings", (req, res) => res.set("Cache-Control", "no-store").json({ ok: true, settings: loadVoiceSettings() }));
  app.get("/api/admin/voice-settings", adminFails, adminOwner, (req, res) => res.json({ ok: true, settings: loadVoiceSettings() }));
  app.put("/api/admin/voice-settings", adminFails, adminOwner, express.json({ limit: "2kb" }), (req, res) => {
    try {
      const next = cleanVoice(req.body);
      fs.mkdirSync(path.dirname(voiceFile), { recursive: true });
      const tmp = voiceFile + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(next, null, 2));
      fs.renameSync(tmp, voiceFile);
      try { if (adminSessions) adminSessions.store.audit(req.admin && req.admin.type === "emergency" ? "emergency-key" : "user", "voice_settings_saved", "PUT", ""); } catch { /* audit must not block */ }
      res.json({ ok: true, settings: next });
    } catch (e) { console.error("voice settings save:", e.message); res.status(500).json({ ok: false, error: "Could not save the voice settings." }); }
  });

  // ---- Interview agent settings: owner-only switch for AI follow-up questions in the careers chat. ----
  const interviewAgentFile = process.env.INTERVIEW_AGENT_SETTINGS_FILE || path.join(__dirname, "..", "data", "interview-agent-settings.json");
  const cleanInterviewAgent = (v) => ({ aiFollowUpsEnabled: (v && typeof v === "object" && v.aiFollowUpsEnabled === true) });
  const loadInterviewAgentSettings = () => { try { return cleanInterviewAgent(JSON.parse(fs.readFileSync(interviewAgentFile, "utf8"))); } catch (e) { return cleanInterviewAgent({}); } };
  app.get("/api/admin/interview-agent-settings", adminFails, adminOwner, (req, res) => res.json({ ok: true, settings: loadInterviewAgentSettings() }));
  app.put("/api/admin/interview-agent-settings", adminFails, adminOwner, express.json({ limit: "1kb" }), (req, res) => {
    try {
      const next = cleanInterviewAgent(req.body);
      fs.mkdirSync(path.dirname(interviewAgentFile), { recursive: true });
      const tmp = interviewAgentFile + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(next, null, 2));
      fs.renameSync(tmp, interviewAgentFile);
      try { if (adminSessions) adminSessions.store.audit(req.admin && req.admin.type === "emergency" ? "emergency-key" : "user", "interview_agent_settings_saved", "PUT", ""); } catch { /* audit must not block */ }
      res.json({ ok: true, settings: next });
    } catch (e) { console.error("interview agent settings save:", e.message); res.status(500).json({ ok: false, error: "Could not save this setting." }); }
  });

  // ---- Talent Admin API (Step 10b). Off (404) unless TALENT_ADMIN_ENABLED=true and TALENT_ADMIN_KEY (>=24 chars) is set. ----
  app.use(
    "/api/admin/talent",
    createTalentAdminRouter({
      config,
      repo: (talentAdmin && talentAdmin.repo) || (talentIntake && talentIntake.repo) || null,
      managedDir: (talentAdmin && talentAdmin.managedDir) || null,
      extractorQueue: (talentAdmin && talentAdmin.extractorQueue) || null,
      fetchImpl: (talentAdmin && talentAdmin.fetchImpl) || null,
      dnsLookup: (talentAdmin && talentAdmin.dnsLookup) || null,
      openingsLoader: (talentAdmin && talentAdmin.openingsLoader) || null,
      sessionAuth: adminSessions ? { check: adminSessions.check } : null,
    })
  );

  app.use("/api", (req, res) => res.status(404).json({ ok: false, success: false, error: "Not found", reason: "Not found" }));
  // Last: never show stack traces or paths to the visitor.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error("request error:", err && err.message);
    if (res.headersSent) return;
    res.status(err && err.status && err.status < 500 ? err.status : 500).json({ ok: false, success: false, error: "Request failed", reason: "Request failed" });
  });

  // Retry leads that were saved but not emailed before a restart.
  async function resumePending() {
    for (const id of await store.listLeadIds()) deliver(id);
  }

  // Delete leads and attachments older than the retention period.
  async function cleanup() {
    const removed = await store.cleanup(Number(config.LEADS_RETENTION_DAYS) || 36500);
    if (removed) console.log(JSON.stringify({ evt: "retention_cleanup", removed }));
    return removed;
  }

  function stop() { timers.forEach(clearTimeout); timers.clear(); }

  return { app, deliver, resumePending, cleanup, stop, store, getLastIntakePromise: () => lastIntakePromise, waitForIntakes, getPendingIntakesCount: () => pendingIntakes.size };
}

module.exports = { createApp, fileLooksValid, safeName };
