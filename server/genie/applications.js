// "Apply again" for the profile flow: which ending to show, and keeping one lead per candidate.
const crypto = require("crypto");

const sha = (v) => crypto.createHash("sha256").update(String(v)).digest("hex");
const clean = (v, n) => String(v == null ? "" : v).replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim().slice(0, n);
const sameEmail = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

// The same rules score as before, read against two cut-offs. Without a chosen role (or a readable resume)
// there is nothing to compare with, so no judgement is shown.
function endingFor(score, opening, settings) {
  if (!opening || !score || score.score == null) return "none";
  if (score.score < settings.fitMin) return "low";
  return score.score >= settings.excellentMin ? "excellent" : "good";
}

// General profile has no opening of its own, and without one the score only measures how complete the
// resume is. So it is scored against every open role with the same scorer, and the best one counts.
function bestOpening(openingList, scoreFor) {
  let best = null;
  for (const opening of openingList) {
    if (opening.status === "closed") continue;
    const score = scoreFor(opening);
    if (score && score.score != null && (!best || score.score > best.score.score)) best = { opening, score };
  }
  return best;
}

function cleanGenie(raw) {
  let v = null;
  try { v = typeof raw === "string" && raw ? JSON.parse(raw) : null; } catch { v = null; }
  if (!v || typeof v !== "object") return null;
  const out = { callMe: clean(v.callMe, 40), roleExperience: clean(v.roleExperience, 10) };
  return out.callMe || out.roleExperience ? out : null;
}

const newToken = () => crypto.randomBytes(24).toString("base64url");

// The candidate's earlier careers application: by their private token first, otherwise by email.
async function findPrevious(store, { token, email }) {
  let byEmail = null;
  const tokenHash = token ? sha(token) : "";
  for (const id of await store.listLeadIds()) {
    const r = await store.getLead(id);
    if (!r || r.source !== "careers" || r.topic !== "Jobs") continue;
    if (tokenHash && r.applyTokenHash === tokenHash) return { record: r, owner: true };
    if (sameEmail(r.email, email) && (!byEmail || String(r.receivedAt) > String(byEmail.receivedAt))) byEmail = r;
  }
  return byEmail ? { record: byEmail, owner: false } : null;
}

// One at a time per email address, so a double click cannot create two leads.
const queues = new Map();
function oneAtATime(key, work) {
  const k = String(key).toLowerCase();
  const run = (queues.get(k) || Promise.resolve()).catch(() => {}).then(work);
  queues.set(k, run);
  run.catch(() => {}).finally(() => { if (queues.get(k) === run) queues.delete(k); });
  return run;
}

/**
 * Turns a new record into the update of an earlier one.
 * With the token (the same candidate, same visit) the old files are removed.
 * With only a matching email, one earlier copy is kept, because anyone can type an email address.
 */
function mergeWithPrevious(record, previous) {
  const old = previous.record;
  record.id = old.id;
  record.attempts = (old.attempts || 1) + 1;
  record.firstReceivedAt = old.firstReceivedAt || old.receivedAt;
  record.status = old.status || record.status;
  if (old.note) record.note = old.note;
  if (old.review) record.review = old.review;
  record.resubmittedAt = record.receivedAt;
  const dropped = [];
  let history = old.history || [];
  if (previous.owner) dropped.push(...(old.files || []));
  else {
    dropped.push(...history.flatMap((h) => h.files || []));
    history = [{ receivedAt: old.receivedAt, query: old.query, name: old.name, score: old.score ? old.score.score : null, files: old.files || [] }];
  }
  if (history.length) record.history = history;
  return dropped;
}

module.exports = { endingFor, bestOpening, cleanGenie, newToken, findPrevious, oneAtATime, mergeWithPrevious, sha };
