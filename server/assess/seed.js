// Loading question banks. Plain functions; the command-line wrapper is scripts/seed-questions.js.
//
// File format: a JSON list (or { "questions": [...] }) of
//   { "type": "concept|scenario|problem_solving", "level": "basic|intermediate|advanced",
//     "text": "...", "rubric": { "points": ["...", "..."] } }
// "domain" may be left out; it defaults to the domain being seeded. Only "data" is seeded for now.
const v = require("./validate");

const SEEDABLE_DOMAINS = ["data"];

// Parses and checks the file text. Returns { questions, errors }: every problem is listed,
// with the question number, so the whole file can be fixed in one go.
function parseQuestionFile(text, { domain = "data" } = {}) {
  if (!SEEDABLE_DOMAINS.includes(domain)) {
    return { questions: [], errors: [`Only these domains can be seeded for now: ${SEEDABLE_DOMAINS.join(", ")}.`] };
  }
  let data;
  try { data = JSON.parse(text); } catch (e) { return { questions: [], errors: [`Not valid JSON: ${e.message}`] }; }
  const list = Array.isArray(data) ? data : data && Array.isArray(data.questions) ? data.questions : null;
  if (!list) return { questions: [], errors: ["Expected a list of questions, or { \"questions\": [...] }."] };
  if (!list.length) return { questions: [], errors: ["The file has no questions."] };

  const questions = [];
  const errors = [];
  const seen = new Map();
  list.forEach((raw, i) => {
    const n = i + 1;
    if (!raw || typeof raw !== "object") { errors.push(`question ${n}: must be an object.`); return; }
    if (raw.domain !== undefined && raw.domain !== domain) {
      errors.push(`question ${n}: domain is "${raw.domain}", but this run seeds "${domain}".`);
      return;
    }
    try {
      const q = v.questionInput({ ...raw, domain });
      if (seen.has(q.text)) { errors.push(`question ${n}: same text as question ${seen.get(q.text)}.`); return; }
      seen.set(q.text, n);
      questions.push(q);
    } catch (e) {
      errors.push(`question ${n}: ${e.message}`);
    }
  });
  return { questions: errors.length ? [] : questions, errors };
}

// Writes checked questions through the store (upsert by domain + text, so re-running is safe).
async function seedQuestions(store, questions) {
  const saved = await store.upsertQuestions(questions);
  const counts = {};
  for (const q of saved) counts[`${q.type}/${q.level}`] = (counts[`${q.type}/${q.level}`] || 0) + 1;
  return { saved: saved.length, counts };
}

module.exports = { SEEDABLE_DOMAINS, parseQuestionFile, seedQuestions };
