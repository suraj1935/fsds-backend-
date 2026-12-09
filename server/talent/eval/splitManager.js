"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createPrng } = require("./metrics");

/**
 * Creates a deterministic blind split and fold assignment.
 * Grouped strictly by candidate/resume:
 * - A resume NEVER appears in both dev and test.
 * - A dev resume appears in exactly ONE fold.
 */
function createBlindSplit({
  resumeIds,
  testShare = 0.3,
  folds = 5,
  seed = 42,
}) {
  const distinct = Array.from(new Set(resumeIds)).sort();
  if (distinct.length === 0) {
    throw new Error("Cannot create split from empty resume list.");
  }

  const rng = createPrng(seed);

  // Deterministic Fisher-Yates shuffle
  const shuffled = [...distinct];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = shuffled[i];
    shuffled[i] = shuffled[j];
    shuffled[j] = tmp;
  }

  // Allocate test and dev sets
  const numTest = Math.max(1, Math.min(shuffled.length - 1, Math.round(shuffled.length * testShare)));
  const testResumes = shuffled.slice(0, numTest).sort();
  const devResumes = shuffled.slice(numTest).sort();

  // Assign dev resumes to folds (1 to folds)
  const foldAssignments = {};
  for (let i = 0; i < devResumes.length; i++) {
    const fold = (i % folds) + 1;
    foldAssignments[devResumes[i]] = fold;
  }

  const splitData = {
    seed,
    testShare,
    folds,
    createdAt: new Date().toISOString(),
    totalResumes: distinct.length,
    testCount: testResumes.length,
    devCount: devResumes.length,
    testResumes,
    devResumes,
    foldAssignments,
  };

  validateSplit(splitData);
  return splitData;
}

/**
 * Validates invariant properties of a split.
 */
function validateSplit(splitData) {
  if (!splitData || typeof splitData !== "object") {
    throw new Error("Invalid split data: must be an object.");
  }
  const testSet = new Set(splitData.testResumes || []);
  const devSet = new Set(splitData.devResumes || []);

  if (testSet.size === 0 || devSet.size === 0) {
    throw new Error("Split must have non-empty dev and test sets.");
  }

  // Disjointness check
  for (const id of testSet) {
    if (devSet.has(id)) {
      throw new Error(`Data leakage: resume "${id}" appears in both dev and test sets.`);
    }
  }

  const foldAssignments = splitData.foldAssignments || {};
  const numFolds = splitData.folds || 5;

  for (const id of devSet) {
    const fold = foldAssignments[id];
    if (fold === undefined || fold < 1 || fold > numFolds) {
      throw new Error(`Dev resume "${id}" must be assigned to exactly one fold between 1 and ${numFolds}.`);
    }
  }

  for (const id of testSet) {
    if (foldAssignments[id] !== undefined) {
      throw new Error(`Test resume "${id}" must not have a fold assignment.`);
    }
  }
}

/**
 * Logs test-set evaluation run to prevent undetected test-set snooping.
 */
function logTestRun({
  logPath = path.join(__dirname, "..", "..", "..", "data", "labels", "test-runs.log"),
  systemName = "baseline-1",
}) {
  const dir = path.dirname(logPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const entry = `${new Date().toISOString()} | system: ${systemName} | set: test | run recorded\n`;
  fs.appendFileSync(logPath, entry, "utf8");
}

module.exports = {
  createBlindSplit,
  validateSplit,
  logTestRun,
};
