// /api/genie/config, /api/genie/stt and /api/genie/tts.
const express = require("express");
const rateLimit = require("express-rate-limit");
const multer = require("multer");
const openings = require("../openings");
const { createGenieVoiceProviders, wavInfo } = require("./voice");
const { createLineGuard } = require("./lines");

function mountGenieRoutes(app, { settings, providers = createGenieVoiceProviders(settings), guard = null } = {}) {
  const lineGuard = guard || createLineGuard({
    roleTitles: () => { try { return openings.load().openings.map((o) => o.title).concat("selected"); } catch { return ["selected"]; } },
  });
  const limit = (max) => rateLimit({ windowMs: 10 * 60_000, max, standardHeaders: true, legacyHeaders: false, message: { ok: false, error: "Too many requests." } });
  const fail = (res, status, error) => res.status(status).json({ ok: false, error });

  app.get("/api/genie/config", (req, res) => res.set("Cache-Control", "no-store").json({
    ok: true,
    flow: settings.flow,
    stt: settings.flow === "profile" && providers.sttConfigured(),
    tts: settings.flow === "profile" && providers.ttsConfigured(),
    maxSeconds: settings.sttMaxSeconds,
    maxAttempts: settings.maxAttempts,
  }));
  if (settings.flow !== "profile") return providers;

  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: settings.sttMaxBytes, files: 1, fields: 2, parts: 3 } }).single("audio");
  app.post("/api/genie/stt", limit(settings.sttRateMax), (req, res) => {
    upload(req, res, async (err) => {
      let audio = req.file && req.file.buffer;
      try {
        if (err) return fail(res, err.code === "LIMIT_FILE_SIZE" ? 413 : 400, "Recording not accepted.");
        const info = audio && wavInfo(audio);
        if (!info) return fail(res, 400, "Recording not accepted.");
        if (info.seconds > settings.sttMaxSeconds + 1) return fail(res, 413, "Recording is too long.");
        if (!providers.sttConfigured()) return fail(res, 503, "Speech to text is not available.");
        const text = await providers.stt(audio);
        res.set("Cache-Control", "no-store").json({ ok: true, text });
      } catch (e) {
        console.error("genie stt error:", e.code || "unknown");
        fail(res, 502, "Speech to text is not available.");
      } finally {
        if (audio) audio.fill(0); // the recording is gone as soon as it has been read
        audio = null;
        if (req.file) req.file.buffer = null;
      }
    });
  });

  app.post("/api/genie/tts", limit(settings.ttsRateMax), express.json({ limit: "4kb" }), async (req, res) => {
    try {
      const text = String((req.body && req.body.text) || "").replace(/\s+/g, " ").trim();
      if (!text || text.length > settings.ttsMaxChars) return fail(res, 400, "Text not accepted.");
      if (!lineGuard.allowed(text)) return fail(res, 400, "Text not accepted.");
      if (!providers.ttsConfigured()) return fail(res, 503, "Voice is not available.");
      const audio = await providers.tts(text);
      res.set({ "Content-Type": "audio/wav", "Cache-Control": "no-store" }).send(audio);
    } catch (e) {
      console.error("genie tts error:", e.code || "unknown");
      fail(res, 502, "Voice is not available.");
    }
  });

  providers.purgeCache();
  return providers;
}

module.exports = { mountGenieRoutes };
