"use strict";

const { STOP_WORDS } = require("./constants");

/**
 * Tokenizes text into lowercase word tokens, dropping stopwords and single punctuation.
 */
function tokenize(text) {
  if (!text || typeof text !== "string") return [];
  const rawTokens = text.toLowerCase().match(/[a-z0-9_#+.]+/g) || [];
  const tokens = [];

  for (const raw of rawTokens) {
    const trimmed = raw.replace(/^\.+|\.+$/g, "");
    if (trimmed.length > 1 && !STOP_WORDS.has(trimmed)) {
      tokens.push(trimmed);
    }
  }

  return tokens;
}

/**
 * Builds term frequency map with sublinear scaling: 1 + ln(count) for count > 0.
 */
function computeSublinearTf(tokens) {
  const counts = new Map();
  for (const t of tokens) {
    counts.set(t, (counts.get(t) || 0) + 1);
  }

  const tf = new Map();
  for (const [term, count] of counts.entries()) {
    tf.set(term, 1 + Math.log(count));
  }

  return tf;
}

/**
 * Computes IDF across a collection of documents (where each document is an array of tokens or term map).
 * Smooth IDF: ln((1 + N) / (1 + df)) + 1
 */
function computeIdf(corpusTokenLists) {
  const N = corpusTokenLists.length;
  const df = new Map();

  for (const tokens of corpusTokenLists) {
    const uniqueTerms = new Set(tokens);
    for (const term of uniqueTerms) {
      df.set(term, (df.get(term) || 0) + 1);
    }
  }

  const idf = new Map();
  for (const [term, freq] of df.entries()) {
    idf.set(term, Math.log((1 + N) / (1 + freq)) + 1);
  }

  return idf;
}

/**
 * Builds a normalized TF-IDF vector for a document.
 */
function buildTfidfVector(tokens, idf) {
  const tf = computeSublinearTf(tokens);
  const vector = new Map();

  for (const [term, tfVal] of tf.entries()) {
    const idfVal = idf.get(term) || 1.0;
    vector.set(term, tfVal * idfVal);
  }

  return vector;
}

/**
 * Computes cosine similarity between two sparse term vectors.
 * Returns a number between 0 and 1.
 */
function cosineSimilarity(vecA, vecB) {
  if (!vecA || !vecB || vecA.size === 0 || vecB.size === 0) return 0;

  let dotProduct = 0;
  let normASq = 0;
  let normBSq = 0;

  for (const val of vecA.values()) {
    normASq += val * val;
  }
  for (const val of vecB.values()) {
    normBSq += val * val;
  }

  if (normASq === 0 || normBSq === 0) return 0;

  // Dot product over the smaller vector
  const [smaller, larger] = vecA.size < vecB.size ? [vecA, vecB] : [vecB, vecA];
  for (const [term, valA] of smaller.entries()) {
    const valB = larger.get(term);
    if (valB !== undefined) {
      dotProduct += valA * valB;
    }
  }

  const denominator = Math.sqrt(normASq) * Math.sqrt(normBSq);
  if (denominator === 0) return 0;

  const sim = dotProduct / denominator;
  return Math.min(1.0, Math.max(0.0, sim));
}

/**
 * Constructs a candidate document string from non-PII profile parts and isolated section text.
 * Strictly excludes candidate names, emails, phone numbers, and profile links.
 */
function buildCandidateTextDocument({ profile = null, skills = [], sections = null }) {
  const parts = [];

  // 1. Skill names and categories
  if (Array.isArray(skills)) {
    for (const sk of skills) {
      const name = typeof sk === "string" ? sk : (sk && sk.skill ? sk.skill : "");
      const cat = sk && sk.category ? sk.category : "";
      if (name) parts.push(name);
      if (cat) parts.push(cat);
    }
  }

  // 2. Profile JSON components (education degrees, certifications, summary)
  if (profile) {
    if (Array.isArray(profile.certifications)) {
      parts.push(profile.certifications.join(" "));
    }
    if (Array.isArray(profile.education)) {
      parts.push(profile.education.join(" "));
    }
    if (profile.summary && typeof profile.summary === "string") {
      parts.push(profile.summary);
    }
  }

  // 3. Isolated section text from resume (skills, experience, projects, summary)
  // Strictly excluding Contact / Header sections
  if (sections && typeof sections === "object") {
    if (sections.Skills) parts.push(sections.Skills);
    if (sections.Experience) parts.push(sections.Experience);
    if (sections.Projects) parts.push(sections.Projects);
    if (sections.Summary) parts.push(sections.Summary);
  }

  return parts.join("\n");
}

/**
 * Constructs a job requirement document string from job fields.
 */
function buildJobTextDocument(job) {
  const parts = [
    job.title || "",
    job.summary || "",
    job.domain || job.category || "",
    job.experienceText || "",
    (job.mustHaveSkills || job.mandatorySkills || []).join(" "),
    (job.niceToHaveSkills || job.preferredSkills || []).join(" "),
    (job.roleResponsibilities || []).join(" "),
    (job.educationRequirements || []).join(" "),
  ];
  return parts.filter(Boolean).join("\n");
}

module.exports = {
  tokenize,
  computeSublinearTf,
  computeIdf,
  buildTfidfVector,
  cosineSimilarity,
  buildCandidateTextDocument,
  buildJobTextDocument,
};
