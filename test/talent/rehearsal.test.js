"use strict";

const test = require("node:test");
const { snapshotFile, assertSameSnapshot } = require("../helpers/dbGuard");
// Taken before any rehearsal test runs: the owner may already have a real database on this machine.
const REAL_DB_PATH = require("node:path").join(__dirname, "..", "..", "data", "talent", "talent.sqlite");
const REAL_DB_BEFORE = snapshotFile(REAL_DB_PATH);
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");

const { buildSyntheticPack } = require("../../scripts/rehearsal-build-synthetic");
const { buildCsvPack } = require("../../scripts/rehearsal-build-csv-pack");
const { runRehearsal } = require("../../scripts/talent-rehearsal");
const { parseCsv } = require("../../server/talent/eval/labelLoader");
const taxonomy = require("../../server/talent/taxonomy/skills.json");

test("Rehearsal: both builders are deterministic for a fixed seed", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "rehearsal-det-test-"));
  const dirSynthA = path.join(tmpRoot, "synth-a");
  const dirSynthB = path.join(tmpRoot, "synth-b");

  try {
    const resA = await buildSyntheticPack({ outDir: dirSynthA, seed: 42 }, { logger: { log: () => {} } });
    const resB = await buildSyntheticPack({ outDir: dirSynthB, seed: 42 }, { logger: { log: () => {} } });

    assert.equal(resA.count, 30);
    assert.equal(resB.count, 30);

    const filesA = fs.readdirSync(dirSynthA).sort();
    const filesB = fs.readdirSync(dirSynthB).sort();
    assert.deepEqual(filesA, filesB);

    for (const f of filesA) {
      const bufA = fs.readFileSync(path.join(dirSynthA, f));
      const bufB = fs.readFileSync(path.join(dirSynthB, f));
      assert.equal(
        crypto.createHash("sha256").update(bufA).digest("hex"),
        crypto.createHash("sha256").update(bufB).digest("hex"),
        `File ${f} is not identical across runs with seed 42`
      );
    }

    const csvSource = path.join(__dirname, "..", "..", "local-samples", "Resume.csv");
    if (fs.existsSync(csvSource)) {
      const dirCsvA = path.join(tmpRoot, "csv-a");
      const dirCsvB = path.join(tmpRoot, "csv-b");
      const csvA = await buildCsvPack({ outDir: dirCsvA, seed: 42 }, { logger: { log: () => {} } });
      const csvB = await buildCsvPack({ outDir: dirCsvB, seed: 42 }, { logger: { log: () => {} } });

      assert.equal(csvA.totalResumes, 30);
      assert.equal(csvB.totalResumes, 30);

      const csvFilesA = fs.readdirSync(dirCsvA).sort();
      const csvFilesB = fs.readdirSync(dirCsvB).sort();
      assert.deepEqual(csvFilesA, csvFilesB);

      for (const f of csvFilesA) {
        const bufA = fs.readFileSync(path.join(dirCsvA, f));
        const bufB = fs.readFileSync(path.join(dirCsvB, f));
        assert.equal(
          crypto.createHash("sha256").update(bufA).digest("hex"),
          crypto.createHash("sha256").update(bufB).digest("hex"),
          `CSV pack file ${f} is not identical across runs with seed 42`
        );
      }
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Rehearsal: scrub leaves no email, phone or url in any generated file (only scrubbed placeholders or designed internal links)", () => {
  const checkFolder = (folderPath, allowedEmailPattern, allowedPhonePattern, allowedUrlPattern) => {
    if (!fs.existsSync(folderPath)) return;
    const files = fs.readdirSync(folderPath).filter((f) => f.endsWith(".pdf") || f.endsWith(".docx"));
    assert.ok(files.length > 0, `Expected files in ${folderPath}`);

    for (const fn of files) {
      const buf = fs.readFileSync(path.join(folderPath, fn));
      const rawText = buf.toString("latin1"); // scan binary buffer as string

      // Match emails
      const emails = rawText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
      for (const em of emails) {
        // XML schemas in docx contain schemas.openxmlformats.org etc., skip non-personal schema urls
        if (em.includes("openxmlformats") || em.includes("w3.org")) continue;
        assert.match(
          em,
          allowedEmailPattern,
          `File ${fn} contains unscrubbed email: ${em}`
        );
      }

      // Match phone-like digits
      const phones = rawText.match(/\+91\d{10}/g) || [];
      for (const ph of phones) {
        assert.match(
          ph,
          allowedPhonePattern,
          `File ${fn} contains unscrubbed phone: ${ph}`
        );
      }

      // Match URLs
      const urls = rawText.match(/https?:\/\/[a-zA-Z0-9./_-]+/g) || [];
      for (const u of urls) {
        if (u.includes("openxmlformats.org") || u.includes("w3.org") || u.includes("schemas.microsoft.com")) {
          continue;
        }
        assert.match(
          u,
          allowedUrlPattern,
          `File ${fn} contains unscrubbed URL: ${u}`
        );
      }
    }
  };

  // CSV pack: sampleNN@example.com, +9198765432NN, https://example.com/portfolio
  const csvPackDir = path.join(__dirname, "..", "..", "local-samples", "resume-csv-pack");
  checkFolder(
    csvPackDir,
    /^sample\d+@example\.com$/i,
    /^\+9198765432\d+$/,
    /^https:\/\/example\.com\/portfolio$/i
  );

  // Synthetic pack: synthNN@example.com, +9198765431NN, https://example.com/portfolioNN
  const synthPackDir = path.join(__dirname, "..", "..", "local-samples", "synthetic");
  checkFolder(
    synthPackDir,
    /^synth\d+@example\.com$/i,
    /^\+9198765431\d+$/,
    /^https:\/\/example\.com\/portfolio\d*$/i
  );
});

test("Rehearsal: answer key matches generated files and taxonomy", () => {
  const synthPackDir = path.join(__dirname, "..", "..", "local-samples", "synthetic");
  const answerKeyPath = path.join(synthPackDir, "answer-key.csv");
  assert.ok(fs.existsSync(answerKeyPath), "answer-key.csv must exist");

  const raw = fs.readFileSync(answerKeyPath, "utf8");
  const rows = parseCsv(raw);
  assert.ok(rows.length >= 31, "Header + 30 candidate rows expected in answer key");

  const header = rows[0].map((h) => h.toLowerCase().trim());
  assert.deepEqual(header, [
    "filename",
    "true_skills",
    "true_experience_years",
    "true_links_count",
    "archetype",
    "role_area",
  ]);

  const canonSkills = new Set(taxonomy.skills.map((s) => s.name));

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    const fn = row[0];
    assert.ok(
      fs.existsSync(path.join(synthPackDir, fn)),
      `File ${fn} referenced in answer key must exist on disk`
    );

    const skills = row[1] ? row[1].split("|").filter(Boolean) : [];
    for (const sk of skills) {
      assert.ok(
        canonSkills.has(sk),
        `Skill "${sk}" in answer key for ${fn} must be a canonical taxonomy skill`
      );
    }

    const yrs = row[2];
    if (yrs !== "") {
      assert.ok(!Number.isNaN(Number(yrs)), `Experience years in row ${i} must be a number or empty`);
    }

    const linksCount = Number(row[3]);
    assert.ok(Number.isInteger(linksCount) && linksCount >= 0, `Links count in row ${i} must be >= 0`);
  }
});

test("Rehearsal: runner works end-to-end against a temporary directory / temp db", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "rehearsal-runner-test-"));
  const tmpDbPath = path.join(tmpRoot, "talent-rehearsal.db");
  const tmpManagedDir = path.join(tmpRoot, "managed");

  const capturedLogs = [];
  const mockLogger = {
    log: (...args) => capturedLogs.push(args.join(" ")),
    error: (...args) => capturedLogs.push(args.join(" ")),
    table: () => {},
  };

  try {
    const res = await runRehearsal(
      {
        rehearsalDir: tmpRoot,
        dbPath: tmpDbPath,
        managedDir: tmpManagedDir,
        seed: 42,
      },
      { logger: mockLogger }
    );

    assert.equal(res.ok, true);
    assert.ok(fs.existsSync(tmpDbPath), "Temporary database must be created");
    assert.ok(fs.existsSync(path.join(tmpRoot, "features.csv")), "features.csv must exist");
    assert.ok(fs.existsSync(path.join(tmpRoot, "dataset.csv")), "dataset.csv must exist");
    assert.ok(fs.existsSync(path.join(tmpRoot, "labels.csv")), "labels.csv must exist");
    assert.ok(fs.existsSync(path.join(tmpRoot, "split.json")), "split.json must exist");
    assert.ok(fs.existsSync(path.join(tmpRoot, "label-template.csv")), "label-template.csv must exist");

    assert.ok(res.accuracy.totalEvaluatedCandidates > 0, "Evaluated candidates count must be > 0");
    assert.ok(res.accuracy.overallRecall >= 0.8, "Extraction recall should be >= 80%");
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Rehearsal: real database is never touched", () => {
  const realDbPath = path.join(__dirname, "..", "..", "data", "talent", "talent.sqlite");
  const realJobReqPath = path.join(__dirname, "..", "..", "data", "job-requirements.json");

  // The real database may already exist here; the rehearsal must not create or change it
  assertSameSnapshot(assert, REAL_DB_BEFORE, snapshotFile(realDbPath), "Production database");
  if (fs.existsSync(realJobReqPath)) {
    const content = fs.readFileSync(realJobReqPath, "utf8");
    assert.equal(
      content.includes("rehearsal"),
      false,
      `Production requirements file "${realJobReqPath}" must never be modified by rehearsal`
    );
  }
});

test("Rehearsal: nothing in the output contains names or contact details", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "rehearsal-leak-test-"));
  const tmpDbPath = path.join(tmpRoot, "talent-rehearsal.db");
  const tmpManagedDir = path.join(tmpRoot, "managed");

  const logs = [];
  const mockLogger = {
    log: (...args) => logs.push(args.join(" ")),
    error: (...args) => logs.push(args.join(" ")),
    table: () => {},
  };

  try {
    await runRehearsal(
      {
        rehearsalDir: tmpRoot,
        dbPath: tmpDbPath,
        managedDir: tmpManagedDir,
        seed: 42,
      },
      { logger: mockLogger }
    );

    const fullLogText = logs.join("\n");

    // Check for email addresses: no @ in output logs
    assert.doesNotMatch(fullLogText, /@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/, "Log output must not contain email addresses");

    // Check for phone numbers
    assert.doesNotMatch(fullLogText, /\+91\d{10}/, "Log output must not contain phone numbers");

    // Check for candidate names like Alex Vance, Cameron Diaz, Dana Scully
    assert.doesNotMatch(fullLogText, /\bAlex Vance\b/i, "Log output must not contain candidate names");
    assert.doesNotMatch(fullLogText, /\bDana Scully\b/i, "Log output must not contain candidate names");
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
