"use strict";

const fs = require("node:fs");
const { parseCsv } = require("./labelLoader");

/**
 * Loads and validates outside model prediction scores from CSV.
 * Columns: candidate_id, job_id, score
 * Validates unknown IDs, duplicate pairs, and missing required pairs.
 */
function loadAndValidateScores({
  csvPath,
  csvContent,
  expectedPairs = [],
  validCandidatesMap = null,
  validJobsMap = null,
}) {
  const text = csvContent !== undefined ? csvContent : fs.readFileSync(csvPath, "utf8");
  const rawRows = parseCsv(text);

  if (rawRows.length < 2) {
    throw new Error("Scores CSV is empty or missing header row.");
  }

  const header = rawRows[0].map((h) => h.toLowerCase().trim());
  const colCandId = header.indexOf("candidate_id");
  const colJobId = header.indexOf("job_id");
  const colScore = header.indexOf("score");

  if (colCandId === -1 || colJobId === -1 || colScore === -1) {
    throw new Error(
      `Scores CSV missing required columns (candidate_id, job_id, score). Found: ${header.join(", ")}`
    );
  }

  const scoresMap = new Map();
  const duplicatePairs = [];
  const unknownCandidates = [];
  const unknownJobs = [];

  for (let r = 1; r < rawRows.length; r++) {
    const row = rawRows[r];
    const candidateId = row[colCandId];
    const jobId = row[colJobId];
    const rawScore = row[colScore];

    if (!candidateId && !jobId && !rawScore) continue;

    const pairKey = `${candidateId}::${jobId}`;
    if (scoresMap.has(pairKey)) {
      duplicatePairs.push({ candidateId, jobId, row: r + 1 });
    }

    const score = Number(rawScore);
    if (!Number.isFinite(score)) {
      throw new Error(`Invalid score "${rawScore}" at row ${r + 1} for candidate "${candidateId}", job "${jobId}". Must be a number.`);
    }

    if (validCandidatesMap && !validCandidatesMap.has(candidateId)) {
      unknownCandidates.push(candidateId);
    }
    if (validJobsMap && !validJobsMap.has(jobId)) {
      unknownJobs.push(jobId);
    }

    scoresMap.set(pairKey, score);
  }

  if (duplicatePairs.length > 0) {
    const firstDup = duplicatePairs[0];
    throw new Error(
      `Duplicate score prediction for pair (${firstDup.candidateId}, ${firstDup.jobId}) at row ${firstDup.row}. Predictions must be unique per pair.`
    );
  }

  if (unknownCandidates.length > 0) {
    throw new Error(`Unknown candidate_id "${unknownCandidates[0]}" in scores CSV. Candidate does not exist.`);
  }

  if (unknownJobs.length > 0) {
    throw new Error(`Unknown job_id "${unknownJobs[0]}" in scores CSV. Job does not exist.`);
  }

  // Check for missing pairs if expected pairs are provided
  if (expectedPairs.length > 0) {
    const missingPairs = [];
    for (const p of expectedPairs) {
      const key = `${p.candidateId}::${p.jobId}`;
      if (!scoresMap.has(key)) {
        missingPairs.push(key);
      }
    }
    if (missingPairs.length > 0) {
      throw new Error(
        `Scores CSV is missing predictions for ${missingPairs.length} required pair(s): ${missingPairs.slice(0, 3).join(", ")}${missingPairs.length > 3 ? "..." : ""}`
      );
    }
  }

  return scoresMap;
}

module.exports = {
  loadAndValidateScores,
};
