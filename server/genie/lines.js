// The only sentences the genie may speak. The voice is a real person's, so /api/genie/tts must never
// read out arbitrary text: a request has to match one of these lines, with a short name and a real role title.
const fs = require("fs");
const path = require("path");

const LINES_FILE = path.join(__dirname, "..", "..", "site", "genie-profile-lines.json");
const norm = (s) => String(s || "").replace(/\s+/g, " ").trim();
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const NAME = "([\\p{L}\\p{M}][\\p{L}\\p{M}.'-]*(?: [\\p{L}\\p{M}.'-]+){0,2})";

const CONSENT_VERIFICATION_PATTERNS = [
  /\b(?:i|we)\s+(?:hereby\s+)?(?:consent|agree|authorize|authorise|confirm|attest|certify|permit|grant\s+permission)\b.*\b(?:voice|clone|cloning|synthesi[sz]e|recording|likeness)\b/i,
  /\b(?:consent|permission|authori[sz]ation)\s+to\s+(?:use|clone|copy|record|synthesi[sz]e|replicate)\s+(?:my|the|this)\s+voice\b/i,
  /\bthis\s+is\s+my\s+(?:real\s+|own\s+|actual\s+)?voice\b/i,
  /\bmy\s+voice\s+is\s+my\s+password\b/i,
  /\b(?:verify|verifying|verification|authenticate|authentication|confirm|confirming)\s+(?:my|the|speaker|caller)?\s*(?:voice|identity|voiceprint|biometric)\b/i,
  /\b(?:spoken\s+consent|voice\s+consent|voice\s+verification|identity\s+verification|consent\s+statement|verification\s+phrase)\b/i,
];

function isConsentOrVerificationText(text) {
  const t = norm(text);
  return Boolean(t) && CONSENT_VERIFICATION_PATTERNS.some((re) => re.test(t));
}

function createLineGuard({ roleTitles = () => [], file = LINES_FILE } = {}) {
  const lines = JSON.parse(fs.readFileSync(file, "utf8"));
  const patterns = Object.values(lines).map((t) => {
    const keys = [];
    const re = norm(t).split(/(\{name\}|\{role\})/).map((p) => {
      if (p === "{name}") { keys.push("name"); return NAME; }
      if (p === "{role}") { keys.push("role"); return "(.{1,140}?)"; }
      return escRe(p);
    }).join("");
    return { re: new RegExp("^" + re + "$", "u"), keys };
  });

  function allowed(text) {
    const t = norm(text);
    if (!t || isConsentOrVerificationText(t)) return false;
    return patterns.some(({ re, keys }) => {
      const m = re.exec(t);
      if (!m) return false;
      return keys.every((k, i) => (k === "name" ? m[i + 1].length <= 30 : roleTitles().includes(m[i + 1])));
    });
  }
  return { allowed, lines };
}

module.exports = { createLineGuard, isConsentOrVerificationText };
