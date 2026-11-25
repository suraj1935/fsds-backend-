"use strict";

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Redacts names, email addresses, phone numbers, and URLs from resume text
 * before sending to any external LLM endpoint.
 */
function redactResumeText(text, candidate = null) {
  if (!text || typeof text !== "string") return "";

  let out = text;

  // 1. Redact URLs (http/https, www., linkedin/github profiles) first
  out = out.replace(/https?:\/\/[^\s)>,\]"']+/gi, "[URL]");
  out = out.replace(/\bwww\.[^\s)>,\]"']+/gi, "[URL]");
  out = out.replace(/\b(?:linkedin\.com|github\.com)\/[^\s)>,\]"']+/gi, "[URL]");

  // 2. Redact emails before name tokens so name words inside emails don't break email matching
  out = out.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[EMAIL]");

  // 3. Redact phone numbers
  out = out.replace(/(?:\+\d{1,3}[\s.-]?)\(?\d{2,5}\)?[\s.-]?\d{3,5}[\s.-]?\d{3,6}/g, "[PHONE]");
  out = out.replace(/\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b/g, "[PHONE]");
  out = out.replace(/\(\d{3,5}\)\s*\d{3,5}[-.\s]\d{3,6}/g, "[PHONE]");

  // 4. Redact explicit candidate name tokens if known
  if (candidate && typeof candidate.name === "string") {
    const rawName = candidate.name.trim();
    if (rawName && !/^sample\b/i.test(rawName) && !/^resume[-_\s]?\d+/i.test(rawName)) {
      const fullPat = new RegExp(`\\b${escapeRegExp(rawName)}\\b`, "gi");
      out = out.replace(fullPat, "[NAME]");
      const parts = rawName.split(/\s+/).filter((p) => p.length >= 2);
      for (const part of parts) {
        const partPat = new RegExp(`\\b${escapeRegExp(part)}\\b`, "gi");
        out = out.replace(partPat, "[NAME]");
      }
    }
  }

  // 5. Redact standalone Name-like first line if it has 2-3 capitalized words and no digits/section headers
  const lines = out.split(/\r?\n/);
  if (lines.length > 0) {
    const first = lines[0].trim();
    if (
      /^[A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2}$/.test(first) &&
      !/^(?:Summary|Experience|Education|Skills|Projects|Certifications|Profile|Objective|Work Experience|Technical Skills)$/i.test(first)
    ) {
      lines[0] = "[NAME]";
      out = lines.join("\n");
    }
  }

  return out;
}

module.exports = {
  redactResumeText,
};
