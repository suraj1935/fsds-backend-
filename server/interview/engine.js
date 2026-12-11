// Decides the next interview question from what has been answered so far.
// It keeps no state: the page sends the history each time. Core order is fixed, follow-ups are optional.
// Hard limits: 4 core questions, at most 2 follow-ups (one per topic), never more than 6 in all.
const { coreSteps } = require("./jobConfigs");

const clean = (s, n) => String(s == null ? "" : s).replace(/<[^>]*>/g, "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ").replace(/[ \t]+/g, " ").trim().slice(0, n);

// Questions about private things are never asked, whatever a model writes.
const BLOCKED = /\b(age|how old|date of birth|birthday|born|gender|male|female|marital|married|children|kids|pregnan\w*|religion|caste|nationality|ethnic\w*|race|photo|disabilit\w*|health|salary|ctc|pay|income|address|where (do|did) you (live|stay)|politic\w*)\b/i;

const GENERIC_PROJECT_PROBE = "Which parts of that did you build or decide yourself, and which parts did teammates handle?";

function validHistory(raw, cfg) {
  const core = new Set(coreSteps(cfg).map((s) => s.id));
  const out = [];
  const seen = new Set();
  for (const it of (Array.isArray(raw) ? raw : []).slice(0, 8)) {
    if (!it || typeof it !== "object") continue;
    const kind = it.kind === "followup" ? "followup" : "core";
    const id = String(it.id || "");
    const topic = kind === "followup" ? String(it.topic || "") : "";
    if (kind === "core" && !core.has(id)) continue;
    if (kind === "followup" && !["technical", "project"].includes(topic)) continue;
    const key = kind + ":" + (kind === "core" ? id : topic);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: kind === "core" ? id : "followup-" + topic, kind, topic, q: clean(it.q, 300), a: clean(it.a, 800), skipped: !!it.skipped });
  }
  return out;
}

const words = (s) => (String(s).match(/\S+/g) || []).length;

function isVague(a) {
  const text = String(a || "");
  const n = words(text);
  if (n < 15) return true;
  const we = (text.match(/\b(we|our|the team)\b/gi) || []).length;
  const i = (text.match(/\b(i|my|me)\b/gi) || []).length;
  return n < 40 && we >= 2 && i === 0;
}

function sanitizeFollowup(raw) {
  let q = clean(raw, 220).replace(/^\s*(?:\d+[.)]|[-*])\s*/, "");
  if (q.length < 15) return null;
  if (!/\?$/.test(q)) q += "?";
  if (BLOCKED.test(q) || /https?:\/\/|www\./i.test(q)) return null;
  return q;
}

function staticFollowup(cfg, topic, answer) {
  if (topic === "project") return isVague(answer) ? GENERIC_PROJECT_PROBE : null;
  if (!isVague(answer)) return null;
  const probes = cfg.probes || [];
  return probes.length ? probes[words(answer) % probes.length] : null;
}

function progressOf(history, done) {
  const followups = history.filter((h) => h.kind === "followup").length;
  const coreDone = history.filter((h) => h.kind === "core").length;
  return { answered: history.length, coreDone, coreTotal: 4, followups, max: 4 + Math.min(2, followups), done: !!done };
}

/**
 * @param {object} cfg    from jobConfigs.configFor
 * @param {Array} history answered items so far
 * @param {Function|null} aiFollowup async ({cfg, topic, last, history}) => string|null, optional
 */
async function nextStep(cfg, rawHistory, aiFollowup = null) {
  const history = validHistory(rawHistory, cfg);
  const steps = coreSteps(cfg);
  const lim = cfg.limits;

  // 1. A follow-up may only come straight after a technical or project answer.
  const last = history[history.length - 1];
  if (last && last.kind === "core" && (last.id === "technical" || last.id === "project")) {
    const topic = last.id;
    const used = history.filter((h) => h.kind === "followup");
    const topicUsed = used.some((h) => h.topic === topic);
    if (!last.skipped && last.a && !topicUsed && used.length < lim.followupsTotal && history.length < lim.maxQuestions) {
      let q = null;
      let source = "static";
      if (aiFollowup) {
        try { q = sanitizeFollowup(await aiFollowup({ cfg, topic, last, history })); if (q) source = "ai"; } catch (e) { console.error("interview follow-up: model not used:", e.message); }
        // The model said nothing to probe, or failed: fall back to the plain rule.
      }
      if (!q) q = staticFollowup(cfg, topic, last.a);
      if (q) {
        return { done: false, source, question: { id: "followup-" + topic, kind: "followup", stage: "follow-up", topic, text: q }, progress: progressOf(history, false) };
      }
    }
  }

  // 2. Otherwise the next core question nobody answered yet.
  const answered = new Set(history.filter((h) => h.kind === "core").map((h) => h.id));
  const next = steps.find((s) => !answered.has(s.id));
  if (!next || history.length >= lim.maxQuestions) return { done: true, question: null, progress: progressOf(history, true) };
  return { done: false, source: "core", question: { ...next, topic: "" }, progress: progressOf(history, false) };
}

module.exports = { nextStep, validHistory, isVague, sanitizeFollowup, staticFollowup, BLOCKED };
