"use strict";

const fs = require("node:fs");

/**
 * Standard RFC-4180 compliant CSV parser without external dependencies.
 */
function parseCsv(content) {
  const rows = [];
  let currentRow = [];
  let currentField = "";
  let insideQuotes = false;

  for (let i = 0; i < content.length; i++) {
    const char = content[i];
    const nextChar = content[i + 1];

    if (char === '"') {
      if (insideQuotes && nextChar === '"') {
        currentField += '"';
        i++;
      } else {
        insideQuotes = !insideQuotes;
      }
    } else if (char === "," && !insideQuotes) {
      currentRow.push(currentField.trim());
      currentField = "";
    } else if ((char === "\r" || char === "\n") && !insideQuotes) {
      if (char === "\r" && nextChar === "\n") {
        i++;
      }
      currentRow.push(currentField.trim());
      if (currentRow.length > 1 || (currentRow.length === 1 && currentRow[0] !== "")) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentField = "";
    } else {
      currentField += char;
    }
  }
  if (currentField !== "" || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    if (currentRow.length > 1 || (currentRow.length === 1 && currentRow[0] !== "")) {
      rows.push(currentRow);
    }
  }
  return rows;
}

/**
 * Validates and loads label CSV.
 * Rejects:
 * - fit outside 0 to 3
 * - duplicate rows for the same pair and rater
 * - unknown candidate or job IDs
 * - erased candidates
 * Skips empty fit rows with a count.
 * Calculates inter-rater agreement and aggregates multi-rater pairs with Math.floor(avg).
 */
function loadAndValidateLabels({
  csvPath,
  csvContent,
  repo,
  validCandidatesMap = null,
  validJobsMap = null,
}) {
  const text = csvContent !== undefined ? csvContent : fs.readFileSync(csvPath, "utf8");
  const rawRows = parseCsv(text);

  if (rawRows.length < 2) {
    throw new Error("Label CSV is empty or missing header row.");
  }

  const header = rawRows[0].map((h) => h.toLowerCase().trim());
  const colCandId = header.indexOf("candidate_id");
  const colJobId = header.indexOf("job_id");
  const colFit = header.indexOf("fit");
  const colRater = header.indexOf("rater");
  const colNotes = header.indexOf("notes");

  if (colCandId === -1 || colJobId === -1 || colFit === -1) {
    throw new Error(
      `Label CSV missing required columns (candidate_id, job_id, fit). Found: ${header.join(", ")}`
    );
  }

  // Pre-load candidates and jobs from repo if maps not provided
  let candidatesMap = validCandidatesMap;
  let jobsMap = validJobsMap;

  if (!candidatesMap && repo) {
    candidatesMap = new Map();
    const allCands = repo.listCandidates ? repo.listCandidates() : [];
    for (const c of allCands) {
      candidatesMap.set(c.id, c);
    }
  }

  if (!jobsMap && repo) {
    jobsMap = new Map();
    const allJobs = repo.listJobs ? repo.listJobs() : [];
    for (const j of allJobs) {
      jobsMap.set(j.id, j);
    }
  }

  let skippedEmptyCount = 0;
  const pairRaterSeen = new Set();
  const rawEntries = [];

  for (let r = 1; r < rawRows.length; r++) {
    const row = rawRows[r];
    const candidateId = row[colCandId];
    const jobId = row[colJobId];
    const rawFit = row[colFit];
    const rater = colRater !== -1 && row[colRater] ? row[colRater] : "default";
    const notes = colNotes !== -1 && row[colNotes] ? row[colNotes] : "";

    if (!candidateId && !jobId && !rawFit) {
      continue; // empty line
    }

    // Skip empty fit rows with a count
    if (rawFit === undefined || rawFit === null || rawFit === "") {
      skippedEmptyCount++;
      continue;
    }

    const fit = Number(rawFit);
    if (!Number.isInteger(fit) || fit < 0 || fit > 3) {
      throw new Error(
        `Invalid fit value "${rawFit}" at row ${r + 1} for candidate "${candidateId}", job "${jobId}". Fit must be an integer between 0 and 3.`
      );
    }

    // Duplicate check for same pair and rater
    const pairRaterKey = `${candidateId}::${jobId}::${rater.toLowerCase()}`;
    if (pairRaterSeen.has(pairRaterKey)) {
      throw new Error(
        `Duplicate label row found for candidate "${candidateId}", job "${jobId}", and rater "${rater}" at row ${r + 1}.`
      );
    }
    pairRaterSeen.add(pairRaterKey);

    // Validate candidate
    if (candidatesMap) {
      const candidate = candidatesMap.get(candidateId);
      if (!candidate) {
        throw new Error(
          `Unknown candidate_id "${candidateId}" at row ${r + 1}. Candidate does not exist.`
        );
      }
      if (candidate.erasedAt || candidate.name === "Erased") {
        throw new Error(
          `Erased candidate "${candidateId}" at row ${r + 1}. Erased candidates cannot be evaluated.`
        );
      }
    }

    // Validate job
    if (jobsMap) {
      const job = jobsMap.get(jobId);
      if (!job) {
        throw new Error(`Unknown job_id "${jobId}" at row ${r + 1}. Job does not exist.`);
      }
    }

    rawEntries.push({
      candidateId,
      jobId,
      fit,
      rater,
      notes,
    });
  }

  // Group by (candidateId, jobId) to analyze inter-rater agreement and aggregate
  const pairGroups = new Map();
  for (const entry of rawEntries) {
    const pairKey = `${entry.candidateId}::${entry.jobId}`;
    if (!pairGroups.has(pairKey)) {
      pairGroups.set(pairKey, []);
    }
    pairGroups.get(pairKey).push(entry);
  }

  let multiRaterCount = 0;
  let exactMatchCount = 0;
  let withinOneCount = 0;
  const aggregatedLabels = [];

  for (const [pairKey, entries] of pairGroups.entries()) {
    const [candidateId, jobId] = pairKey.split("::");

    if (entries.length >= 2) {
      multiRaterCount++;
      // Agreement between first two raters (or across raters)
      const f1 = entries[0].fit;
      const f2 = entries[1].fit;
      if (f1 === f2) {
        exactMatchCount++;
      }
      if (Math.abs(f1 - f2) <= 1) {
        withinOneCount++;
      }
    }

    // Average rounded down
    const sum = entries.reduce((acc, e) => acc + e.fit, 0);
    const agreedFit = Math.floor(sum / entries.length);

    aggregatedLabels.push({
      candidateId,
      jobId,
      fit: agreedFit,
      raterCount: entries.length,
      rawRatings: entries.map((e) => ({ rater: e.rater, fit: e.fit })),
    });
  }

  const interRaterAgreement = {
    multiRaterPairs: multiRaterCount,
    exactMatchCount,
    exactAgreementPercent:
      multiRaterCount > 0 ? Math.round((exactMatchCount / multiRaterCount) * 1000) / 10 : 100,
    withinOneCount,
    withinOnePercent:
      multiRaterCount > 0 ? Math.round((withinOneCount / multiRaterCount) * 1000) / 10 : 100,
  };

  return {
    labels: aggregatedLabels,
    rawEntryCount: rawEntries.length,
    skippedEmptyCount,
    interRaterAgreement,
  };
}

module.exports = {
  parseCsv,
  loadAndValidateLabels,
};
