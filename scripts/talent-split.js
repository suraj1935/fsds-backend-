#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createBlindSplit } = require("../server/talent/eval/splitManager");
const { parseCsv } = require("../server/talent/eval/labelLoader");

function parseArgs(args) {
  let testShare = 0.3;
  let folds = 5;
  let seed = 42;
  let labelsPath = path.join(__dirname, "..", "data", "labels", "labels.csv");
  let outPath = path.join(__dirname, "..", "data", "labels", "split.json");
  let force = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--force") {
      force = true;
    } else if (a.startsWith("--test-share=")) {
      testShare = parseFloat(a.split("=")[1]);
    } else if (a === "--test-share" && i + 1 < args.length) {
      testShare = parseFloat(args[++i]);
    } else if (a.startsWith("--folds=")) {
      folds = parseInt(a.split("=")[1], 10);
    } else if (a === "--folds" && i + 1 < args.length) {
      folds = parseInt(args[++i], 10);
    } else if (a.startsWith("--seed=")) {
      seed = parseInt(a.split("=")[1], 10);
    } else if (a === "--seed" && i + 1 < args.length) {
      seed = parseInt(args[++i], 10);
    } else if (a.startsWith("--labels=")) {
      labelsPath = a.split("=")[1];
    } else if (a === "--labels" && i + 1 < args.length) {
      labelsPath = args[++i];
    } else if (a.startsWith("--out=")) {
      outPath = a.split("=")[1];
    } else if (a === "--out" && i + 1 < args.length) {
      outPath = args[++i];
    }
  }

  return { testShare, folds, seed, labelsPath, outPath, force };
}

async function runSplitCli(options = {}) {
  const { testShare, folds, seed, labelsPath, outPath, force } = options;
  const logger = options.logger || console;

  if (fs.existsSync(outPath) && !force) {
    logger.error(`Error: Split file "${outPath}" already exists. Pass --force to overwrite.`);
    return { ok: false, error: "split file exists" };
  }

  if (!fs.existsSync(labelsPath)) {
    logger.error(`Error: Labels file not found at "${labelsPath}".`);
    return { ok: false, error: "labels file not found" };
  }

  const rawRows = parseCsv(fs.readFileSync(labelsPath, "utf8"));
  if (rawRows.length < 2) {
    logger.error("Error: Labels CSV is empty or missing data.");
    return { ok: false, error: "empty labels" };
  }

  const header = rawRows[0].map((h) => h.toLowerCase().trim());
  const colCandId = header.indexOf("candidate_id");
  const colFit = header.indexOf("fit");

  if (colCandId === -1) {
    logger.error("Error: Labels CSV missing candidate_id column.");
    return { ok: false, error: "missing candidate_id" };
  }

  const labelledResumeIds = new Set();
  for (let r = 1; r < rawRows.length; r++) {
    const row = rawRows[r];
    const candId = row[colCandId];
    const fitVal = colFit !== -1 ? row[colFit] : "";

    // If fit column exists, only include rows that have been labelled
    if (colFit !== -1 && (fitVal === "" || fitVal === undefined || fitVal === null)) {
      continue;
    }
    if (candId) {
      labelledResumeIds.add(candId);
    }
  }

  if (labelledResumeIds.size === 0) {
    logger.error("Error: No labelled resumes found in labels CSV.");
    return { ok: false, error: "no labelled resumes" };
  }

  const splitData = createBlindSplit({
    resumeIds: Array.from(labelledResumeIds),
    testShare,
    folds,
    seed,
  });

  const dir = path.dirname(outPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  fs.writeFileSync(outPath, JSON.stringify(splitData, null, 2) + "\n", "utf8");
  logger.log(
    `Split written to: ${outPath} (Total: ${splitData.totalResumes}, Dev: ${splitData.devCount}, Test: ${splitData.testCount}, Folds: ${splitData.folds}, Seed: ${splitData.seed})`
  );

  return { ok: true, splitData, outPath };
}

if (require.main === module) {
  const opts = parseArgs(process.argv.slice(2));
  runSplitCli(opts).catch((err) => {
    console.error("Split CLI error:", err);
    process.exit(1);
  });
}

module.exports = {
  runSplitCli,
  parseArgs,
};
