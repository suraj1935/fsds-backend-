// Speech to text (always English) and text to speech in the owner's voice. Providers are chosen in .env.
// Recordings live in memory only. Nothing said, typed or spoken is ever written to a log.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const TIMEOUT_MS = 30_000;

// 16 bit PCM WAV details, or null. The page always sends and receives this format.
function wavInfo(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 44 || buf.toString("latin1", 0, 4) !== "RIFF" || buf.toString("latin1", 8, 12) !== "WAVE") return null;
  let off = 12, fmt = null;
  while (off + 8 <= buf.length) {
    const id = buf.toString("latin1", off, off + 4), size = buf.readUInt32LE(off + 4);
    if (id === "fmt " && off + 24 <= buf.length) fmt = { format: buf.readUInt16LE(off + 8), channels: buf.readUInt16LE(off + 10), rate: buf.readUInt32LE(off + 12), byteRate: buf.readUInt32LE(off + 16), bits: buf.readUInt16LE(off + 22) };
    if (id === "data" && fmt && fmt.byteRate) return { ...fmt, seconds: Math.min(size, buf.length - off - 8) / fmt.byteRate };
    off += 8 + size + (size % 2);
  }
  return null;
}

function silentWav(seconds, rate = 24000) {
  const data = Math.round(seconds * rate) * 2, b = Buffer.alloc(44 + data);
  b.write("RIFF", 0); b.writeUInt32LE(36 + data, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(data, 40);
  return b;
}

class VoiceError extends Error {
  constructor(code) { super(code); this.code = code; }
}

function createGenieVoiceProviders(settings, { fetchImpl = globalThis.fetch } = {}) {
  const local = `http://127.0.0.1:${settings.localVoicePort}`;
  const auth = (key) => (key ? { Authorization: "Bearer " + key } : {});
  async function call(url, init) {
    let res;
    try { res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) }); } catch { throw new VoiceError("unreachable"); }
    if (!res.ok) throw new VoiceError("provider_http_" + res.status);
    return res;
  }

  /* ---------- speech to text ---------- */
  const sttConfigured = () => {
    const p = settings.sttProvider;
    if (p === "mock") return !settings.production; // a fake transcript must never reach a real candidate
    if (p === "whisper-local") return true;
    return Boolean(settings.sttUrl && settings.sttApiKey);
  };

  async function stt(buffer) {
    if (!sttConfigured()) throw new VoiceError("not_configured");
    const p = settings.sttProvider;
    if (p === "mock") return settings.sttMockText || "mock transcript";
    const form = new FormData();
    form.append("file", new Blob([buffer], { type: "audio/wav" }), "speech.wav");
    if (settings.sttModel) form.append("model", settings.sttModel);
    // Parakeet understands English only, so it is never asked to translate.
    form.append("task", p === "nvidia-parakeet" ? "transcribe" : "translate");
    form.append("language", p === "nvidia-parakeet" ? "en" : "auto");
    const url = p === "whisper-local" ? settings.sttUrl || local + "/stt" : settings.sttUrl;
    const res = await call(url, { method: "POST", headers: auth(settings.sttApiKey), body: form });
    const json = await res.json().catch(() => null);
    if (!json || typeof json.text !== "string") throw new VoiceError("bad_response");
    return json.text.replace(/\s+/g, " ").trim().slice(0, 600);
  }

  /* ---------- text to speech ---------- */
  function referenceStamp() {
    try { const st = fs.statSync(settings.ttsVoiceRef); return `${st.size}:${Math.round(st.mtimeMs)}`; } catch { return null; }
  }
  // NVIDIA trial rules for the reference recording: 3 to 10 seconds, 16 bit mono, 22.05 kHz or higher.
  function referenceOkForMagpie() {
    try {
      const w = wavInfo(fs.readFileSync(settings.ttsVoiceRef));
      return Boolean(w && w.format === 1 && w.channels === 1 && w.bits === 16 && w.rate >= 22050 && w.seconds >= 3 && w.seconds <= 10);
    } catch { return false; }
  }
  const ttsConfigured = () => {
    const p = settings.ttsProvider;
    if (p === "mock") return !settings.production;
    if (!referenceStamp()) return false;
    if (p === "chatterbox") return true;
    return Boolean(settings.ttsUrl && settings.ttsApiKey) && referenceOkForMagpie();
  };

  const cacheFile = (text) => path.join(settings.ttsCacheDir,
    crypto.createHash("sha256").update([settings.ttsProvider, referenceStamp() || "", text].join("\n")).digest("hex") + ".wav");

  async function synthesise(text) {
    const p = settings.ttsProvider;
    if (p === "mock") return silentWav(0.4);
    if (p === "chatterbox") {
      const res = await call(settings.ttsUrl || local + "/tts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
      return Buffer.from(await res.arrayBuffer());
    }
    const form = new FormData();
    form.append("text", text);
    form.append("language", "en-US");
    form.append("encoding", "LINEAR_PCM");
    form.append("sample_rate_hz", "24000");
    form.append("audio_prompt", new Blob([fs.readFileSync(settings.ttsVoiceRef)], { type: "audio/wav" }), "reference.wav");
    const res = await call(settings.ttsUrl, { method: "POST", headers: auth(settings.ttsApiKey), body: form });
    return Buffer.from(await res.arrayBuffer());
  }

  const pending = new Map();
  async function tts(text) {
    if (!ttsConfigured()) throw new VoiceError("not_configured");
    const file = cacheFile(text);
    try { return fs.readFileSync(file); } catch { /* not cached yet */ }
    if (!pending.has(file)) {
      pending.set(file, (async () => {
        const audio = await synthesise(text);
        if (!wavInfo(audio)) throw new VoiceError("bad_response");
        fs.mkdirSync(settings.ttsCacheDir, { recursive: true });
        fs.writeFileSync(file + ".tmp", audio);
        fs.renameSync(file + ".tmp", file);
        return audio;
      })().finally(() => pending.delete(file)));
    }
    return pending.get(file);
  }

  // Cached lines can contain a candidate's name, so they are not kept for ever.
  function purgeCache(now = Date.now()) {
    let removed = 0;
    try {
      for (const f of fs.readdirSync(settings.ttsCacheDir)) {
        const p = path.join(settings.ttsCacheDir, f);
        if (now - fs.statSync(p).mtimeMs > settings.ttsCacheDays * 86_400_000) { fs.unlinkSync(p); removed++; }
      }
    } catch { /* no cache folder yet */ }
    return removed;
  }

  return { stt, tts, sttConfigured, ttsConfigured, purgeCache, cacheFile };
}

module.exports = { createGenieVoiceProviders, wavInfo, silentWav, VoiceError };
