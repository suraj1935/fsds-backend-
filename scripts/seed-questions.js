#!/usr/bin/env node
// Loads Data questions into the questions table.
//
//   node scripts/seed-questions.js                       # reads data/private/data-questions.json
//   node scripts/seed-questions.js path/to/file.json
//   node scripts/seed-questions.js --dry-run             # check the file only, write nothing
//
// The question file is private (data/private/ is in .gitignore). See
// data/data-questions.example.json for the format.
// Writes go to Supabase, so SUPABASE_URL and SUPABASE_SERVICE_KEY must be set (in .env or the
// environment). Without them the script refuses to run, except with --dry-run.
const fs = require("fs");
const path = require("path");
const { createAssessStore } = require("../server/assess");
const { parseQuestionFile, seedQuestions } = require("../server/assess/seed");

const DEFAULT_FILE = path.join(__dirname, "..", "data", "private", "data-questions.json");

async function main(argv) {
  const dryRun = argv.includes("--dry-run");
  const fileArg = argv.find((a) => !a.startsWith("--"));
  const file = path.resolve(fileArg || DEFAULT_FILE);

  if (!fs.existsSync(file)) {
    console.error(`Question file not found: ${file}`);
    console.error("Copy data/data-questions.example.json to data/private/data-questions.json and fill it in.");
    return 1;
  }

  const { questions, errors } = parseQuestionFile(fs.readFileSync(file, "utf8"), { domain: "data" });
  if (errors.length) {
    console.error(`Nothing was written. Fix these in ${path.basename(file)}:`);
    for (const e of errors) console.error("  - " + e);
    return 1;
  }
  console.log(`${questions.length} questions checked.`);
  if (dryRun) { console.log("Dry run: nothing written."); return 0; }

  const store = createAssessStore();
  if (store.kind !== "supabase") {
    console.error("Supabase is not configured (SUPABASE_URL / SUPABASE_SERVICE_KEY), so there is nowhere to save.");
    console.error("Set them in .env, or use --dry-run to only check the file.");
    return 1;
  }
  const { saved, counts } = await seedQuestions(store, questions);
  console.log(`Saved ${saved} Data questions (new or updated).`);
  for (const [k, n] of Object.entries(counts).sort()) console.log(`  ${k}: ${n}`);
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => { process.exitCode = code; },
  (e) => { console.error("Seeding failed:", e.message); process.exitCode = 1; },
);
