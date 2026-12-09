"use strict";
// Genie voice: turns a short line of text into speech with ElevenLabs, so the Genie can use a chosen
// South Indian voice. The API key stays on the server (.env). Audio is cached on disk by text, so a line
// the Genie says often is paid for once. Off unless ELEVENLABS_API_KEY and at least one voice id are set.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const MAX_TEXT = 320;

function createGenieVoice(env, opts) {
  env = env || process.env;
  opts = opts || {};
  const key = String(env.ELEVENLABS_API_KEY || "").trim();
  const base = String(env.ELEVENLABS_API_BASE || "https://api.elevenlabs.io").replace(/\/+$/, "");
  const model = String(env.ELEVENLABS_MODEL || "eleven_multilingual_v2").trim();
  const dir = opts.cacheDir || path.join(__dirname, "..", "data", "voice-cache");
  const all = [
    { id: "veer", label: "Veer", voiceId: String(env.GENIE_VOICE_VEER_ID || "").trim() },
    { id: "benne", label: "Benne", voiceId: String(env.GENIE_VOICE_BENNE_ID || "").trim() },
  ];
  const voices = key ? all.filter((v) => v.voiceId) : [];
  const dailyLimit = Number(env.GENIE_VOICE_DAILY_CHARS) || 60000; // characters sent to ElevenLabs per day, a spending cap
  let day = "", used = 0;

  function config() {
    return { enabled: voices.length > 0, voices: voices.map((v) => ({ id: v.id, label: v.label })) };
  }

  async function speak(voiceKey, text) {
    const v = voices.find((x) => x.id === voiceKey);
    if (!v) return { status: 404 };
    text = String(text || "").replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);
    if (!text) return { status: 400 };
    const hash = crypto.createHash("sha1").update(v.voiceId + "|" + model + "|" + text).digest("hex");
    const file = path.join(dir, hash + ".mp3");
    try { return { status: 200, file, cached: true, stat: fs.statSync(file) }; } catch (e) { /* not cached yet */ }
    const today = new Date().toISOString().slice(0, 10);
    if (day !== today) { day = today; used = 0; }
    if (used + text.length > dailyLimit) return { status: 429 };
    used += text.length;
    const r = await fetch(base + "/v1/text-to-speech/" + encodeURIComponent(v.voiceId) + "?output_format=mp3_44100_96", {
      method: "POST",
      headers: { "xi-api-key": key, "Content-Type": "application/json", Accept: "audio/mpeg" },
      body: JSON.stringify({ text, model_id: model, voice_settings: { stability: 0.5, similarity_boost: 0.8, style: 0.2, use_speaker_boost: true } }),
      signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) {
      used -= text.length;
      let why = "";
      try { why = (await r.text()).replace(/\s+/g, " ").slice(0, 300); } catch (e) { /* ignore */ }
      console.error("genie voice: ElevenLabs answered " + r.status + " for voice " + voiceKey + ". " + why);
      return { status: 502 };
    }
    const buf = Buffer.from(await r.arrayBuffer());
    if (!buf.length) { used -= text.length; return { status: 502 }; }
    fs.mkdirSync(dir, { recursive: true });
    const tmp = file + "." + process.pid + ".tmp";
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, file);
    return { status: 200, file, cached: false, stat: fs.statSync(file) };
  }

  return { config, speak };
}

module.exports = { createGenieVoice, MAX_TEXT };
