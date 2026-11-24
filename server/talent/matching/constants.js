"use strict";

const MATCHER_VERSION = "baseline-1";

// Default weights when must-have skills are defined
const WEIGHT_MUST_HAVE = 0.50;       // 50%
const WEIGHT_NICE_TO_HAVE = 0.20;    // 20%
const WEIGHT_EXPERIENCE = 0.15;      // 15%
const WEIGHT_TEXT_SIMILARITY = 0.15; // 15%

// Fallback weights when a job has no must-have skills
const WEIGHT_NO_MUST_NICE_TO_HAVE = 0.60;   // 60%
const WEIGHT_NO_MUST_EXPERIENCE = 0.20;     // 20%
const WEIGHT_NO_MUST_TEXT_SIMILARITY = 0.20;// 20%

const STOP_WORDS = new Set([
  "a", "about", "above", "after", "again", "against", "all", "am", "an", "and", "any", "are",
  "as", "at", "be", "because", "been", "before", "being", "below", "between", "both", "but",
  "by", "can", "could", "did", "do", "does", "doing", "down", "during", "each", "few", "for",
  "from", "further", "had", "has", "have", "having", "he", "her", "here", "hers", "herself",
  "him", "himself", "his", "how", "i", "if", "in", "into", "is", "it", "its", "itself", "just",
  "me", "more", "most", "my", "myself", "no", "nor", "not", "now", "of", "off", "on", "once",
  "only", "or", "other", "our", "ours", "ourselves", "out", "over", "own", "same", "she",
  "should", "so", "some", "such", "than", "that", "the", "their", "theirs", "them",
  "themselves", "then", "there", "these", "they", "this", "those", "through", "to", "too",
  "under", "until", "up", "very", "was", "we", "were", "what", "when", "where", "which",
  "while", "who", "whom", "why", "will", "with", "would", "you", "your", "yours", "yourself"
]);

module.exports = {
  MATCHER_VERSION,
  WEIGHT_MUST_HAVE,
  WEIGHT_NICE_TO_HAVE,
  WEIGHT_EXPERIENCE,
  WEIGHT_TEXT_SIMILARITY,
  WEIGHT_NO_MUST_NICE_TO_HAVE,
  WEIGHT_NO_MUST_EXPERIENCE,
  WEIGHT_NO_MUST_TEXT_SIMILARITY,
  STOP_WORDS,
};
