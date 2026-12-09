// Settings for the careers genie profile flow and its voice. Everything comes from the environment.
const path = require("path");

const root = path.join(__dirname, "..", "..");
const int = (v, d) => (Number.isFinite(Number(v)) && String(v).trim() !== "" ? Number(v) : d);
const pick = (v, allowed, d) => { const s = String(v || "").trim().toLowerCase(); return allowed.includes(s) ? s : d; };
const abs = (v, d) => path.resolve(root, String(v || "").trim() || d);

const STT_PROVIDERS = ["mock", "nvidia-nemotron", "whisper-local", "nvidia-parakeet"];
const TTS_PROVIDERS = ["mock", "nvidia-magpie", "chatterbox"];

function genieSettings(env = process.env) {
  const fitMin = int(env.GENIE_SCORE_FIT_MIN, 50);
  return {
    flow: pick(env.GENIE_FLOW, ["legacy", "profile"], "profile"),
    fitMin,
    excellentMin: Math.max(fitMin, int(env.GENIE_SCORE_EXCELLENT_MIN, 80)),
    maxAttempts: Math.max(1, int(env.GENIE_MAX_APPLY_ATTEMPTS, 5)),
    production: env.NODE_ENV === "production",
    sttProvider: pick(env.GENIE_STT_PROVIDER, STT_PROVIDERS, "mock"),
    sttUrl: String(env.GENIE_STT_URL || "").trim(),
    sttApiKey: String(env.GENIE_STT_API_KEY || "").trim(),
    sttModel: String(env.GENIE_STT_MODEL || "").trim(),
    sttMockText: env.GENIE_STT_MOCK_TEXT || "",
    sttMaxSeconds: Math.min(60, Math.max(3, int(env.GENIE_STT_MAX_SECONDS, 20))),
    sttMaxBytes: Math.max(100_000, int(env.GENIE_STT_MAX_BYTES, 2_000_000)),
    sttRateMax: int(env.GENIE_STT_RATE_MAX, 30),
    ttsProvider: pick(env.GENIE_TTS_PROVIDER, TTS_PROVIDERS, "chatterbox"),
    ttsUrl: String(env.GENIE_TTS_URL || "").trim(),
    ttsApiKey: String(env.GENIE_TTS_API_KEY || "").trim(),
    ttsVoiceRef: abs(env.GENIE_TTS_VOICE_REF, "private/voice/_reference.wav"),
    ttsMaxChars: Math.min(1000, Math.max(50, int(env.GENIE_TTS_MAX_CHARS, 500))),
    ttsRateMax: int(env.GENIE_TTS_RATE_MAX, 80),
    ttsCacheDir: abs(env.GENIE_TTS_CACHE_DIR, "data/voice-cache/genie"),
    ttsCacheDays: Math.max(0, int(env.GENIE_TTS_CACHE_DAYS, 7)),
    localVoicePort: int(env.GENIE_LOCAL_VOICE_PORT, 8765),
  };
}

module.exports = { genieSettings, STT_PROVIDERS, TTS_PROVIDERS };
