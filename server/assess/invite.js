// Invite codes: the candidate gets a short code; only an HMAC of it is stored (candidates.invite_code_hash).
// The pepper (ASSESS_INVITE_PEPPER) comes from the environment and is passed in by the caller - never
// hard-coded. Without the pepper a leaked database cannot be used to check guesses offline.
const crypto = require("crypto");
const { AssessError } = require("./validate");

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L

// e.g. "K7PQ-M3XA-9RTW" (12 random characters, about 59 bits).
function newInviteCode() {
  let chars = "";
  for (let i = 0; i < 12; i++) chars += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return chars.match(/.{4}/g).join("-");
}

function normaliseInviteCode(code) {
  return String(code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function hashInviteCode(code, pepper) {
  if (typeof pepper !== "string" || pepper.length < 16) {
    throw new AssessError("config", "ASSESS_INVITE_PEPPER must be set (at least 16 characters).");
  }
  const c = normaliseInviteCode(code);
  if (c.length < 8) throw new AssessError("invalid", "Invite code is too short.");
  return crypto.createHmac("sha256", pepper).update(c).digest("hex");
}

module.exports = { newInviteCode, normaliseInviteCode, hashInviteCode };
