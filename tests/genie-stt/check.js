#!/usr/bin/env node
/*
  Checks speech to text on your own recordings.
      node tests/genie-stt/check.js <folder>          uses GENIE_STT_PROVIDER from .env
      node tests/genie-stt/check.js <folder> --csv expected.csv

  <folder> holds the recordings and a CSV (default expected.csv) with a header row:
      file,expected_text,names,numbers
  expected_text is the English text the provider should return. names is optional (separate several with ;).
  numbers is optional: when empty, the digits in expected_text are used. Non-WAV files need ffmpeg.

  The report has scores only. Transcripts, expected text, names, numbers and file names are never printed or saved.
*/
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..", "..");
require(path.join(ROOT, "config.js")); // loads .env
const { genieSettings } = require(path.join(ROOT, "server", "genie", "settings"));
const { createGenieVoiceProviders } = require(path.join(ROOT, "server", "genie", "voice"));
const P = require(path.join(ROOT, "site", "genie-parse"));

function parseCsv(src) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  const s = src.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && s[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}

// Spoken and written numbers count as the same: "twelve lakhs" and "12 lakh" must not be errors.
const NUMBER_WORDS = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50 };
const words = (t) => String(t).toLowerCase().replace(/[^\p{L}\p{N}.' ]+/gu, " ").split(/\s+/)
  .map((w) => w.replace(/^[.']+|[.']+$/g, "")).filter(Boolean)
  .map((w) => (w in NUMBER_WORDS ? String(NUMBER_WORDS[w]) : w.replace(/^(lakh|lac|year)s?$/, "$1")));

function distance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const now = [i];
    for (let j = 1; j <= b.length; j++) now[j] = Math.min(prev[j] + 1, now[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = now;
  }
  return prev[b.length];
}

const digits = (t) => (String(t).match(/\d+(?:\.\d+)?/g) || []).map(Number);
function numbersHeard(text) {
  const found = digits(text);
  const c = P.ctc(text), y = P.years(text);
  if (c && !c.declined) found.push(Number(c.value));
  if (y !== null) found.push(y);
  return found;
}

function toWav(file) {
  if (/\.wav$/i.test(file)) return fs.readFileSync(file);
  // read from ffmpeg's output, so no converted copy is written to disk
  return execFileSync("ffmpeg", ["-loglevel", "error", "-i", file, "-ac", "1", "-ar", "16000", "-f", "wav", "pipe:1"], { maxBuffer: 50_000_000 });
}

(async () => {
  const args = process.argv.slice(2);
  const folder = args[0] && !args[0].startsWith("--") ? path.resolve(args[0]) : null;
  if (!folder || !fs.existsSync(folder)) { console.error("Usage: node tests/genie-stt/check.js <folder with recordings and expected.csv>"); process.exit(2); }
  const csvAt = args.indexOf("--csv");
  const csv = path.resolve(folder, csvAt > -1 ? args[csvAt + 1] : "expected.csv");
  if (!fs.existsSync(csv)) { console.error("CSV not found in that folder (expected.csv, or use --csv)."); process.exit(2); }

  const [head, ...rows] = parseCsv(fs.readFileSync(csv, "utf8"));
  const col = (n) => head.findIndex((h) => h.trim().toLowerCase() === n);
  const at = { file: col("file"), text: col("expected_text"), names: col("names"), numbers: col("numbers") };
  if (at.file < 0 || at.text < 0) { console.error("The CSV needs the columns: file,expected_text (and optionally names,numbers)."); process.exit(2); }

  const settings = genieSettings(process.env);
  const providers = createGenieVoiceProviders({ ...settings, production: false });
  if (!providers.sttConfigured()) { console.error(`Provider "${settings.sttProvider}" is not configured (GENIE_STT_URL / GENIE_STT_API_KEY).`); process.exit(2); }
  if (settings.sttProvider === "mock") console.log("Note: the provider is mock, so these scores say nothing about real speech.");

  const lines = [];
  let errors = 0, total = 0, namesWrong = 0, names = 0, numsWrong = 0, nums = 0, failed = 0;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const expected = r[at.text] || "";
    let heard;
    try { heard = await providers.stt(toWav(path.join(folder, r[at.file]))); }
    catch (e) { failed++; lines.push(`| ${i + 1} | failed (${e.code || "could not read the file"}) | - | - |`); continue; }
    const want = words(expected), got = words(heard);
    const d = distance(want, got);
    errors += d; total += want.length;
    const nameList = String((at.names > -1 && r[at.names]) || "").split(";").map((x) => x.trim()).filter(Boolean);
    const badNames = nameList.map((n, k) => (words(n).every((w) => got.includes(w)) ? 0 : k + 1)).filter(Boolean);
    const numList = at.numbers > -1 && (r[at.numbers] || "").trim() ? r[at.numbers].split(";").map(Number) : digits(expected);
    const heardNums = numbersHeard(heard);
    const badNums = numList.map((n, k) => (heardNums.includes(n) ? 0 : k + 1)).filter(Boolean);
    names += nameList.length; namesWrong += badNames.length; nums += numList.length; numsWrong += badNums.length;
    const mark = (bad, all) => (!all ? "-" : bad.length ? `wrong: #${bad.join(", #")} of ${all}` : "all right");
    lines.push(`| ${i + 1} | ${want.length ? Math.round((d / want.length) * 100) : 0}% | ${mark(badNames, nameList.length)} | ${mark(badNums, numList.length)} |`);
  }

  const report = `# Speech to text check

- Provider: ${settings.sttProvider}
- Recordings: ${rows.length} (${failed} failed)
- Word error rate (all): ${total ? ((errors / total) * 100).toFixed(1) : "n/a"}%
- Names wrong: ${namesWrong} of ${names}
- Numbers wrong: ${numsWrong} of ${nums}

Row = data row number in the CSV. "#2" = the second name or number of that row.

| Row | Word error rate | Names | Numbers |
|---|---|---|---|
${lines.join("\n")}
`;
  const out = path.join(ROOT, "test-results", "genie-stt");
  fs.mkdirSync(out, { recursive: true });
  const file = path.join(out, new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19) + ".md");
  fs.writeFileSync(file, report);
  console.log(report + "\nSaved to " + path.relative(ROOT, file));
  process.exit(failed ? 1 : 0);
})();
