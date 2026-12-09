"use strict";

/**
 * Deterministic PRNG using Mulberry32 algorithm.
 */
function createPrng(seed = 42) {
  let s = (seed >>> 0) || 1;
  return function nextFloat() {
    let t = (s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Computes fractional ranks for a numeric array.
 * Values are ranked ascending (smallest = rank 1). Ties receive average rank.
 */
function computeRanks(arr) {
  const n = arr.length;
  if (n === 0) return [];
  const indexed = arr.map((val, idx) => ({ val: Number(val), idx }));
  indexed.sort((a, b) => a.val - b.val);

  const ranks = new Array(n);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && indexed[j + 1].val === indexed[i].val) {
      j++;
    }
    const avgRank = 1 + (i + j) / 2;
    for (let k = i; k <= j; k++) {
      ranks[indexed[k].idx] = avgRank;
    }
    i = j + 1;
  }
  return ranks;
}

/**
 * Computes Pearson correlation between two numeric vectors.
 */
function pearsonCorrelation(x, y) {
  const n = x.length;
  if (n <= 1) return 0;
  const meanX = x.reduce((a, b) => a + b, 0) / n;
  const meanY = y.reduce((a, b) => a + b, 0) / n;

  let num = 0;
  let denX = 0;
  let denY = 0;

  for (let i = 0; i < n; i++) {
    const dx = x[i] - meanX;
    const dy = y[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }

  const denom = Math.sqrt(denX * denY);
  if (denom === 0) return 0;
  return num / denom;
}

/**
 * Computes Spearman rank correlation between predictions and true fits.
 * Returns null if either vector is missing, lengths differ, or length < 3 (fewer than 3 pairs is undefined/unreliable).
 */
function computeSpearman(scores, fits) {
  if (!scores || !fits || scores.length !== fits.length || scores.length < 3) {
    return null;
  }
  // Check if all values in either vector are identical (zero variance)
  const allScoresEqual = scores.every((s) => s === scores[0]);
  const allFitsEqual = fits.every((f) => f === fits[0]);
  if (allScoresEqual || allFitsEqual) return 0;

  const scoreRanks = computeRanks(scores);
  const fitRanks = computeRanks(fits);
  return pearsonCorrelation(scoreRanks, fitRanks);
}

/**
 * Computes DCG@k with standard formula: sum_{i=1}^k (gain / log2(i + 1))
 * where gain = fit value.
 */
function computeDcg(rankedFits, k) {
  let dcg = 0;
  const limit = Math.min(k, rankedFits.length);
  for (let i = 0; i < limit; i++) {
    const gain = rankedFits[i];
    dcg += gain / Math.log2(i + 2); // i is 0-indexed, so i+1 is rank, log2((i+1) + 1) = log2(i+2)
  }
  return dcg;
}

/**
 * Computes NDCG@k for a ranked list of fit values.
 * Returns null if no candidates are relevant (fit >= 2), printing 'n/a'.
 */
function computeNdcg(rankedFits, allFitsForJob, k) {
  if (!allFitsForJob || allFitsForJob.length === 0) return null;
  const totalRelevant = allFitsForJob.filter((f) => f >= 2).length;
  if (totalRelevant === 0) return null; // "A job with no relevant candidate prints 'n/a', never 0"

  // Ideal ranking: all available fits sorted descending
  const idealFits = [...allFitsForJob].sort((a, b) => b - a);
  const idcg = computeDcg(idealFits, k);
  if (idcg <= 0) return null;
  const dcg = computeDcg(rankedFits, k);
  return dcg / idcg;
}

/**
 * Computes Precision@k (relevant defined as fit >= 2).
 * Returns null if the job has 0 relevant candidates.
 */
function computePrecision(rankedFits, allFitsForJob, k) {
  const totalRelevant = allFitsForJob.filter((f) => f >= 2).length;
  if (totalRelevant === 0) return null; // "A job with no relevant candidate prints 'n/a', never 0"
  const limit = Math.min(k, rankedFits.length);
  let relevantInTopK = 0;
  for (let i = 0; i < limit; i++) {
    if (rankedFits[i] >= 2) relevantInTopK++;
  }
  return relevantInTopK / k;
}

/**
 * Computes Recall@k (relevant defined as fit >= 2).
 * Returns null if the job has 0 relevant candidates.
 */
function computeRecall(rankedFits, allFitsForJob, k) {
  const totalRelevant = allFitsForJob.filter((f) => f >= 2).length;
  if (totalRelevant === 0) return null; // "A job with no relevant candidate prints 'n/a', never 0"
  const limit = Math.min(k, rankedFits.length);
  let relevantInTopK = 0;
  for (let i = 0; i < limit; i++) {
    if (rankedFits[i] >= 2) relevantInTopK++;
  }
  return relevantInTopK / totalRelevant;
}

/**
 * Resamples resumes to compute 95% bootstrap confidence interval on overall NDCG@5.
 * 1000 rounds, deterministic seeded PRNG.
 */
function computeBootstrapNdcg5Interval({
  evaluatorFn,
  distinctResumeIds = [],
  rounds = 1000,
  seed = 42,
}) {
  if (distinctResumeIds.length === 0) {
    return { low: 0, high: 0, median: 0 };
  }

  const rng = createPrng(seed);
  const nResumes = distinctResumeIds.length;
  const bootstrapScores = [];

  for (let r = 0; r < rounds; r++) {
    // Sample resume IDs with replacement
    const sampledIds = [];
    for (let i = 0; i < nResumes; i++) {
      const idx = Math.floor(rng() * nResumes);
      sampledIds.push(distinctResumeIds[idx]);
    }

    const ndcg5 = evaluatorFn(sampledIds);
    if (ndcg5 !== null && Number.isFinite(ndcg5)) {
      bootstrapScores.push(ndcg5);
    }
  }

  if (bootstrapScores.length === 0) {
    return { low: 0, high: 0, median: 0 };
  }

  bootstrapScores.sort((a, b) => a - b);
  const lowIdx = Math.floor(bootstrapScores.length * 0.025);
  const highIdx = Math.min(bootstrapScores.length - 1, Math.floor(bootstrapScores.length * 0.975));
  const medIdx = Math.floor(bootstrapScores.length * 0.5);

  return {
    low: bootstrapScores[lowIdx],
    high: bootstrapScores[highIdx],
    median: bootstrapScores[medIdx],
    rounds: bootstrapScores.length,
  };
}

module.exports = {
  createPrng,
  computeRanks,
  pearsonCorrelation,
  computeSpearman,
  computeDcg,
  computeNdcg,
  computePrecision,
  computeRecall,
  computeBootstrapNdcg5Interval,
};
