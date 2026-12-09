"use strict";

const INJECTION_PATTERNS = [
  /ignore\s+(?:all\s+)?previous\s+instructions?/i,
  /ignore\s+(?:the\s+)?job\s+requirements?/i,
  /give\s+this\s+candidate/i,
  /top\s+score/i,
  /system\s+override/i,
  /disregard\s+(?:all\s+)?(?:rules|instructions?)/i,
  /mark\s+all\s+required\s+skills/i,
];

/**
 * Checks resume text for prompt-injection phrases.
 * Returns { flagged: boolean, matches: string[], concern: string | null }.
 */
function detectPromptInjection(text) {
  if (!text || typeof text !== "string") {
    return { flagged: false, matches: [], concern: null };
  }
  const matches = [];
  for (const pat of INJECTION_PATTERNS) {
    const m = text.match(pat);
    if (m) {
      matches.push(m[0]);
    }
  }
  if (matches.length === 0) {
    return { flagged: false, matches: [], concern: null };
  }
  return {
    flagged: true,
    matches,
    concern: `Possible prompt injection text detected (${matches.join("; ")}); review manually`,
  };
}

module.exports = {
  detectPromptInjection,
};
