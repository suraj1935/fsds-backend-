#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const { runImportCli } = require("./talent-jobs-import");
const { runImportLocal } = require("./talent-import-local");
const { runMatchCli } = require("./talent-match");
const { runLabelTemplate } = require("./talent-label-template");
const { runSplitCli } = require("./talent-split");
const { runEvalCli } = require("./talent-eval");
const { runExportFeatures } = require("./talent-export-features");
const { parseCsv } = require("../server/talent/eval/labelLoader");
const { SqliteTalentRepository } = require("../server/talent/repository/sqliteTalentRepository");

function mulberry32(a) {
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function parseArgs(args) {
  let reset = false;
  let dbPath = null;
  let seed = 42;
  let quiet = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--reset") {
      reset = true;
    } else if (a === "--quiet" || a === "-q") {
      quiet = true;
    } else if (a.startsWith("--db=")) {
      dbPath = a.split("=")[1];
    } else if (a === "--db" && i + 1 < args.length) {
      dbPath = args[++i];
    } else if (a.startsWith("--seed=")) {
      seed = parseInt(a.split("=")[1], 10);
    } else if (a === "--seed" && i + 1 < args.length) {
      seed = parseInt(args[++i], 10);
    }
  }

  return { reset, dbPath, seed, quiet };
}

/**
 * Rehearsal runner for talent pipeline:
 * 1. Banner
 * 2. Reset (if requested)
 * 3. Import rehearsal roles
 * 4. Import candidate packs (CSV pack + synthetic pack)
 * 5. Run matching for all 5 roles
 * 6. Generate label template
 * 7. Generate synthetic labels
 * 8. Run blind split
 * 9. Run dev evaluation
 * 10. Export features & dataset
 * 11. Calculate extraction accuracy against answer key
 */
async function runRehearsal(options = {}, { logger = console } = {}) {
  logger.log("================================================================================");
  logger.log("  REHEARSAL DATA, results do not measure real ranking quality.");
  logger.log("================================================================================\n");

  const rehearsalDir = path.resolve(options.rehearsalDir || path.join(__dirname, "..", "data", "rehearsal"));
  const dbPath = path.resolve(
    options.dbPath || process.env.TALENT_DB_PATH || path.join(rehearsalDir, "talent-rehearsal.db")
  );
  const managedDir = path.resolve(options.managedDir || path.join(rehearsalDir, "managed"));
  const seed = options.seed !== undefined ? options.seed : 42;

  if (options.reset) {
    if (fs.existsSync(rehearsalDir)) {
      fs.rmSync(rehearsalDir, { recursive: true, force: true });
      logger.log(`Reset complete: removed ${rehearsalDir}`);
    } else {
      logger.log(`Reset complete: ${rehearsalDir} does not exist.`);
    }
    return { ok: true, reset: true };
  }

  // Ensure isolation: set TALENT_DB_PATH to the rehearsal database
  process.env.TALENT_DB_PATH = dbPath;
  fs.mkdirSync(rehearsalDir, { recursive: true });
  fs.mkdirSync(managedDir, { recursive: true });

function getRehearsalRolesData() {
  return [
    {
      id: "r_sailpoint",
      title: "SailPoint Developer (REHEARSAL)",
      locations: [],
      mustHaveSkills: ["SailPoint"],
      niceToHaveSkills: ["SailPoint IdentityIQ", "SailPoint IdentityNow", "Java"],
      minExperienceYears: 5,
      experienceText: "5+ years",
      domain: "IAM",
      confirmed: true,
    },
    {
      id: "r_vlocity",
      title: "Salesforce Vlocity Developer (REHEARSAL)",
      locations: [],
      mustHaveSkills: ["Salesforce Vlocity", "Salesforce OmniStudio"],
      niceToHaveSkills: ["Salesforce", "DataRaptor"],
      minExperienceYears: 4,
      experienceText: "4+ years",
      domain: "Salesforce",
      confirmed: true,
    },
    {
      id: "r_pardot",
      title: "Salesforce Pardot Specialist (REHEARSAL)",
      locations: [],
      mustHaveSkills: ["Salesforce Pardot"],
      niceToHaveSkills: ["Salesforce", "Sales Cloud"],
      minExperienceYears: 3,
      experienceText: "3+ years",
      domain: "Marketing Automation",
      confirmed: true,
    },
    {
      id: "r_mktgcloud",
      title: "Salesforce Marketing Cloud Developer (REHEARSAL)",
      locations: [],
      mustHaveSkills: ["Salesforce Marketing Cloud"],
      niceToHaveSkills: ["Marketing Cloud Personalization", "Salesforce"],
      minExperienceYears: 4,
      experienceText: "4+ years",
      domain: "Marketing Cloud",
      confirmed: true,
    },
    {
      id: "r_datascientist",
      title: "Data Scientist (REHEARSAL)",
      locations: [],
      mustHaveSkills: ["Python", "Machine Learning"],
      niceToHaveSkills: ["Deep Learning", "Natural Language Processing", "SQL"],
      minExperienceYears: 3,
      experienceText: "3+ years",
      domain: "Data Science",
      confirmed: true,
    },
  ];
}

  const rolesFile = path.resolve(
    options.rolesFile || path.join(rehearsalDir, "job-requirements.rehearsal.json")
  );
  if (!fs.existsSync(rolesFile)) {
    fs.writeFileSync(rolesFile, JSON.stringify(getRehearsalRolesData(), null, 2), "utf8");
    logger.log(`Created rehearsal roles file: ${rolesFile}`);
  }

  // Step 3: Import rehearsal roles into rehearsal database
  logger.log("[Step 3/11] Importing rehearsal roles into rehearsal database...");
  const jobsImportRes = runImportCli({
    filePath: rolesFile,
    dbPath,
    createDb: true,
  });
  if (!jobsImportRes.ok) {
    throw new Error(`Jobs import failed: ${jobsImportRes.error}`);
  }

  // Step 4: Import candidate packs into rehearsal database
  logger.log("\n[Step 4/11] Importing candidate packs into rehearsal database...");
  const csvPackDir = path.resolve(
    options.csvPackDir || path.join(__dirname, "..", "local-samples", "resume-csv-pack")
  );
  const synthPackDir = path.resolve(
    options.synthPackDir || path.join(__dirname, "..", "local-samples", "synthetic")
  );

  let csvImportRes = { imported: 0, skipped: 0, failed: 0 };
  if (fs.existsSync(csvPackDir)) {
    logger.log(`  Importing CSV pack from ${csvPackDir}...`);
    csvImportRes = await runImportLocal({
      folder: csvPackDir,
      commit: true,
      dbPath,
      managedDir,
      showFilenames: true,
      logger,
    });
  } else {
    logger.log(`  Warning: CSV pack directory "${csvPackDir}" not found. Skipping.`);
  }

  let synthImportRes = { imported: 0, skipped: 0, failed: 0 };
  if (fs.existsSync(synthPackDir)) {
    logger.log(`  Importing synthetic pack from ${synthPackDir}...`);
    synthImportRes = await runImportLocal({
      folder: synthPackDir,
      commit: true,
      dbPath,
      managedDir,
      showFilenames: true,
      logger,
    });
  } else {
    throw new Error(`Synthetic pack directory "${synthPackDir}" not found.`);
  }

  logger.log(
    `Import summary: CSV pack (${csvImportRes.imported} imported, ${csvImportRes.skipped} skipped), ` +
      `Synthetic pack (${synthImportRes.imported} imported, ${synthImportRes.skipped} skipped)`
  );

  // Step 5: Run matching for all 5 roles and save match results
  logger.log("\n[Step 5/11] Running baseline matcher for all rehearsal roles...");
  const rehearsalRoleIds = [
    "r_sailpoint",
    "r_vlocity",
    "r_pardot",
    "r_mktgcloud",
    "r_datascientist",
  ];

  const matchResults = [];
  for (const rId of rehearsalRoleIds) {
    const mRes = await runMatchCli({
      jobId: rId,
      dbPath,
      reqPath: rolesFile,
      save: true,
      logger,
    });
    matchResults.push({ jobId: rId, ...mRes });
  }

  // Step 6: Generate label template into data/rehearsal/label-template.csv
  logger.log("\n[Step 6/11] Generating label template...");
  const templatePath = path.join(rehearsalDir, "label-template.csv");
  const templateRes = await runLabelTemplate({
    outPath: templatePath,
    dbPath,
    force: true,
    withFilenames: true,
    logger,
  });
  if (!templateRes.ok) {
    throw new Error(`Label template generation failed: ${templateRes.error}`);
  }

  // Step 7: Generate synthetic labels into data/rehearsal/labels.csv
  logger.log("\n[Step 7/11] Generating synthetic labels with seeded noise and dual raters...");
  const labelsPath = path.join(rehearsalDir, "labels.csv");
  const rng = mulberry32(seed);

  // Read answer key to map filenames to archetypes and role areas
  const answerKeyPath = path.join(synthPackDir, "answer-key.csv");
  const answerKeyMap = new Map();
  if (fs.existsSync(answerKeyPath)) {
    const rawAk = fs.readFileSync(answerKeyPath, "utf8");
    const akRows = parseCsv(rawAk);
    if (akRows.length > 1) {
      const h = akRows[0].map((x) => x.toLowerCase().trim());
      const fIdx = h.indexOf("filename");
      const aIdx = h.indexOf("archetype");
      const rIdx = h.indexOf("role_area");
      const sIdx = h.indexOf("true_skills");
      const yIdx = h.indexOf("true_experience_years");
      const lIdx = h.indexOf("true_links_count");
      for (let i = 1; i < akRows.length; i++) {
        const row = akRows[i];
        if (!row[fIdx]) continue;
        answerKeyMap.set(row[fIdx], {
          filename: row[fIdx],
          archetype: row[aIdx] || "",
          roleArea: row[rIdx] || "",
          trueSkills: row[sIdx] ? row[sIdx].split("|").filter(Boolean) : [],
          trueYears: row[yIdx] !== "" && row[yIdx] !== undefined ? Number(row[yIdx]) : null,
          trueLinksCount: row[lIdx] ? parseInt(row[lIdx], 10) : 0,
        });
      }
    }
  }

  // Query DB to map candidate_id to original_filename
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const repo = new SqliteTalentRepository(db);
  const candFileRows = db
    .prepare("SELECT c.id as candidate_id, r.original_filename FROM candidates c JOIN resumes r ON c.id = r.candidate_id")
    .all();
  const candToFileMap = new Map();
  for (const cfr of candFileRows) {
    candToFileMap.set(cfr.candidate_id, cfr.original_filename);
  }

  // Template rows
  const templateCsvText = fs.readFileSync(templatePath, "utf8");
  const templateRows = parseCsv(templateCsvText);
  const tHeader = templateRows[0].map((h) => h.toLowerCase().trim());
  const cIdIdx = tHeader.indexOf("candidate_id");
  const jIdIdx = tHeader.indexOf("job_id");
  const jTitleIdx = tHeader.indexOf("job_title");

  const labelCsvRows = [["candidate_id", "job_id", "job_title", "fit", "rater", "notes"].join(",")];

  const roleAreaMatch = {
    r_sailpoint: "SailPoint",
    r_vlocity: "Salesforce Vlocity",
    r_pardot: "Salesforce Pardot",
    r_mktgcloud: "Salesforce Marketing Cloud",
    r_datascientist: "Data Scientist",
  };

  let totalLabelPairs = 0;
  let multiRaterCount = 0;

  for (let i = 1; i < templateRows.length; i++) {
    const tRow = templateRows[i];
    const candId = tRow[cIdIdx];
    const jobId = tRow[jIdIdx];
    const jobTitle = tRow[jTitleIdx] || "";
    const origFilename = candToFileMap.get(candId) || "";

    let baseFit = 0;
    const akEntry = answerKeyMap.get(origFilename);

    if (akEntry) {
      const isRoleMatch = akEntry.roleArea === roleAreaMatch[jobId];
      const arch = akEntry.archetype;

      if (isRoleMatch) {
        if (arch.includes("strong")) {
          baseFit = 3;
        } else if (arch.includes("borderline")) {
          baseFit = rng() < 0.5 ? 2 : 1;
        } else if (arch.includes("weak")) {
          baseFit = 0;
        } else if (arch.includes("edge_unstated_experience")) {
          baseFit = 2;
        } else if (arch.includes("edge_internal_links")) {
          baseFit = 3;
        } else if (arch.includes("edge_spring_tech")) {
          baseFit = 2;
        } else if (arch.includes("edge_spring_prose")) {
          baseFit = 1;
        } else if (arch.includes("edge_combination")) {
          baseFit = 2;
        } else {
          baseFit = 1;
        }
      } else {
        if (arch.includes("cross_role_it")) {
          baseFit = rng() < 0.5 ? 1 : 0;
        } else {
          baseFit = 0;
        }
      }
    } else {
      // CSV Pack candidate
      baseFit = 0;
    }

    // Add 10% seeded noise of +/- 1 (clamped 0..3)
    let fitRater1 = baseFit;
    if (rng() < 0.1) {
      const delta = rng() < 0.5 ? 1 : -1;
      fitRater1 = Math.max(0, Math.min(3, fitRater1 + delta));
    }

    labelCsvRows.push(
      [candId, jobId, `"${jobTitle.replace(/"/g, '""')}"`, fitRater1, "rater_1", '""'].join(",")
    );
    totalLabelPairs++;

    // Add second simulated rater on 30% of pairs
    if (rng() < 0.3) {
      multiRaterCount++;
      let fitRater2 = fitRater1;
      if (rng() < 0.2) {
        const delta2 = rng() < 0.5 ? 1 : -1;
        fitRater2 = Math.max(0, Math.min(3, fitRater2 + delta2));
      }
      labelCsvRows.push(
        [candId, jobId, `"${jobTitle.replace(/"/g, '""')}"`, fitRater2, "rater_2", '""'].join(",")
      );
    }
  }

  fs.writeFileSync(labelsPath, labelCsvRows.join("\n") + "\n", "utf8");
  logger.log(
    `Labels generated: ${labelsPath} (${totalLabelPairs} pairs, ${multiRaterCount} pairs with second rater)`
  );

  // Step 8: Blind split
  logger.log("\n[Step 8/11] Performing blind candidate-level split (seed 42, 5 folds, 30% test)...");
  const splitPath = path.join(rehearsalDir, "split.json");
  const splitRes = await runSplitCli({
    testShare: 0.3,
    folds: 5,
    seed,
    labelsPath,
    outPath: splitPath,
    force: true,
    logger,
  });
  if (!splitRes.ok) {
    throw new Error(`Split failed: ${splitRes.error}`);
  }

  // Step 9: Dev evaluation
  logger.log("\n[Step 9/11] Running dev evaluation on matcher baselines...");
  const evalRes = await runEvalCli({
    labelsPath,
    splitPath,
    targetSet: "dev",
    dbPath,
    seed,
    logger,
  });

  // Step 10: Export features and dataset
  logger.log("\n[Step 10/11] Exporting pairwise features and dataset...");
  const featuresPath = path.join(rehearsalDir, "features.csv");
  const exportRes = await runExportFeatures({
    outPath: featuresPath,
    labelsPath,
    splitPath,
    idfFromSet: "dev",
    dbPath,
    logger,
  });

  // Step 11: Calculate extraction accuracy against answer-key.csv
  logger.log("\n[Step 11/11] Computing extraction accuracy against synthetic answer key...");
  let overallTp = 0;
  let overallFp = 0;
  let overallFn = 0;
  let yearsCorrectCount = 0;
  let totalEvaluatedCandidates = 0;
  let totalTrueLinks = 0;
  let totalDetectedLinks = 0;

  const perSkillStats = {};
  const falsePositivesList = [];
  const falseNegativesList = [];

  for (const [fn, ak] of answerKeyMap.entries()) {
    // Find candidate ID for this filename
    let foundCandId = null;
    for (const [cId, cFn] of candToFileMap.entries()) {
      if (cFn === fn) {
        foundCandId = cId;
        break;
      }
    }

    if (!foundCandId) {
      // Intentionally skipped file (e.g. no contact details or scanned PDF)
      continue;
    }

    totalEvaluatedCandidates++;
    const cand = repo.getCandidateById(foundCandId);
    const candSkills = repo.listCandidateSkills(foundCandId).map((s) => s.skill);
    const candLinks = repo.listCandidateLinks(foundCandId);

    const detectedSkillSet = new Set(candSkills);
    const trueSkillSet = new Set(ak.trueSkills);

    // Skills TP / FP / FN
    for (const sk of detectedSkillSet) {
      if (trueSkillSet.has(sk)) {
        overallTp++;
        perSkillStats[sk] = perSkillStats[sk] || { tp: 0, fp: 0, fn: 0 };
        perSkillStats[sk].tp++;
      } else {
        overallFp++;
        perSkillStats[sk] = perSkillStats[sk] || { tp: 0, fp: 0, fn: 0 };
        perSkillStats[sk].fp++;
        falsePositivesList.push({ file: fn, skill: sk });
      }
    }

    for (const sk of trueSkillSet) {
      if (!detectedSkillSet.has(sk)) {
        overallFn++;
        perSkillStats[sk] = perSkillStats[sk] || { tp: 0, fp: 0, fn: 0 };
        perSkillStats[sk].fn++;
        falseNegativesList.push({ file: fn, skill: sk });
      }
    }

    // Experience Years Accuracy
    const detectedYears = cand && cand.experienceYears !== null ? cand.experienceYears : null;
    if (detectedYears === ak.trueYears) {
      yearsCorrectCount++;
    }

    // Links Count
    totalTrueLinks += ak.trueLinksCount;
    totalDetectedLinks += candLinks.length;
  }

  const overallPrecision = overallTp + overallFp > 0 ? overallTp / (overallTp + overallFp) : 1.0;
  const overallRecall = overallTp + overallFn > 0 ? overallTp / (overallTp + overallFn) : 1.0;
  const overallF1 =
    overallPrecision + overallRecall > 0
      ? (2 * overallPrecision * overallRecall) / (overallPrecision + overallRecall)
      : 0.0;

  logger.log("\n================================================================================");
  logger.log("  SYNTHETIC EXTRACTION ACCURACY REPORT");
  logger.log("================================================================================");
  logger.log(`Candidates Evaluated: ${totalEvaluatedCandidates}`);
  logger.log(`Overall Skill Extraction:`);
  logger.log(`  True Positives (TP):  ${overallTp}`);
  logger.log(`  False Positives (FP): ${overallFp}`);
  logger.log(`  False Negatives (FN): ${overallFn}`);
  logger.log(`  Precision:            ${(overallPrecision * 100).toFixed(1)}%`);
  logger.log(`  Recall:               ${(overallRecall * 100).toFixed(1)}%`);
  logger.log(`  F1-Score:             ${(overallF1 * 100).toFixed(1)}%`);
  logger.log(`Experience Years Match: ${yearsCorrectCount}/${totalEvaluatedCandidates} (${((yearsCorrectCount / (totalEvaluatedCandidates || 1)) * 100).toFixed(1)}%)`);
  logger.log(`Links Extracted:        ${totalDetectedLinks}/${totalTrueLinks}`);

  logger.log("\nPer-Skill Extraction Performance:");
  const skillPerfTable = Object.keys(perSkillStats)
    .sort()
    .map((skill) => {
      const { tp, fp, fn } = perSkillStats[skill];
      const prec = tp + fp > 0 ? (tp / (tp + fp)).toFixed(2) : "1.00";
      const rec = tp + fn > 0 ? (tp / (tp + fn)).toFixed(2) : "1.00";
      return { Skill: skill, TP: tp, FP: fp, FN: fn, Precision: prec, Recall: rec };
    });
  logger.table(skillPerfTable);

  if (falsePositivesList.length > 0) {
    logger.log(`False Positives (${falsePositivesList.length}):`);
    for (const fp of falsePositivesList) {
      logger.log(`  - [${fp.file}] unexpected skill: "${fp.skill}"`);
    }
  } else {
    logger.log("False Positives: None (0)");
  }

  if (falseNegativesList.length > 0) {
    logger.log(`False Negatives (${falseNegativesList.length}):`);
    for (const fn of falseNegativesList) {
      logger.log(`  - [${fn.file}] missing skill: "${fn.skill}"`);
    }
  } else {
    logger.log("False Negatives: None (0)");
  }

  db.close();

  return {
    ok: true,
    dbPath,
    rehearsalDir,
    totalEvaluatedCandidates,
    accuracy: {
      overallTp,
      overallFp,
      overallFn,
      overallPrecision,
      overallRecall,
      overallF1,
      yearsCorrectCount,
      totalEvaluatedCandidates,
      totalTrueLinks,
      totalDetectedLinks,
      perSkillStats,
      falsePositivesList,
      falseNegativesList,
    },
    export: exportRes,
    eval: evalRes,
  };
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  runRehearsal(args).catch((err) => {
    console.error("Rehearsal failed with error:", err);
    process.exit(1);
  });
}

module.exports = {
  runRehearsal,
  parseArgs,
};
