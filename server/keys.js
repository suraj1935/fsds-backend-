"use strict";

// Access keys come from environment variables and from a text box. Both can carry stray whitespace, a trailing
// carriage return (Windows files) or one pair of quotes. Compare keys only after this clean-up, on both sides,
// so a key that "looks right" is never refused because of invisible characters. The key itself is never logged.
function normalizeKey(value) {
  let s = String(value == null ? "" : value).trim();
  if (s.length >= 2 && ((s[0] === '"' && s[s.length - 1] === '"') || (s[0] === "'" && s[s.length - 1] === "'"))) {
    s = s.slice(1, -1).trim();
  }
  return s;
}

const crypto = require("node:crypto");

// First 4 bytes of SHA-256, as hex. Lets two keys be compared by eye without ever printing either one.
function fingerprint(value) {
  const v = normalizeKey(value);
  return v ? crypto.createHash("sha256").update(v).digest("hex").slice(0, 8) : "(empty)";
}

// Lockout size. Fixed at 20 in production; ADMIN_FAIL_MAX only applies to local development.
function adminFailMax(env) {
  const n = Number((env || {}).ADMIN_FAIL_MAX);
  if ((env || {}).NODE_ENV === "production" || !Number.isFinite(n) || n < 1) return 20;
  return Math.floor(n);
}

// Development-only: say why an admin request was refused. Never prints a key, only its length and fingerprint.
const lastNote = {};
function devAuthNote(env, req, serverKey, kind) {
  if ((env || {}).NODE_ENV === "production") return;
  const t = Date.now();
  const k = kind + "|" + req.path;
  if (lastNote[k] && t - lastNote[k] < 5_000) return;
  lastNote[k] = t;
  const m = /^Bearer (.*)$/.exec(req.headers.authorization || "");
  const presented = m ? normalizeKey(m[1]) : null;
  console.log(JSON.stringify({
    evt: "admin_auth_debug", kind, method: req.method, route: (req.originalUrl || req.path || "").split("?")[0],
    ip: req.ip, bearer: Boolean(m), cookie: String(req.headers.cookie || "").includes("admin_session="),
    presentedLen: presented ? presented.length : 0, presentedFp: presented ? fingerprint(presented) : "-",
    serverLen: normalizeKey(serverKey).length, serverFp: fingerprint(serverKey),
  }));
}

module.exports = { normalizeKey, fingerprint, adminFailMax, devAuthNote };
