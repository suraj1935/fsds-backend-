"use strict";

const {
  createPrng,
  computeNdcg,
  computePrecision,
  computeRecall,
  computeSpearman,
  computeBootstrapNdcg5Interval,
} = require("./metrics");

const { scoreCandidateMatch } = require("../matching/candidateMatcher");
const { tokenize, computeIdf, buildTfidfVector, cosineSimilarity, buildCandidateTextDocument, buildJobTextDocument } = require("../matching/tfidf");
const { normSkill } = require("../matching/candidateMatcher");

/**
 * Computes skill-only score (must-have and nice-to-have coverage only).
 */
function computeSkillOnlyScore({ candidateSkills = [], jobRequirement }) {
  const candidateSkillNames = candidateSkills.map((s) => (typeof s === "string" ? s : s.skill)).filter(Boolean);
  const candidateSkillSet = new Set(candidateSkillNames.map(normSkill));

  const mustHaveReqs = Array.isArray(jobRequirement.mustHaveSkills)
    ? jobRequirement.mustHaveSkills
    : (Array.isArray(jobRequirement.mandatorySkills) ? jobRequirement.mandatorySkills : []);

  const niceToHaveReqs = Array.isArray(jobRequirement.niceToHaveSkills)
    ? jobRequirement.niceToHaveSkills
    : (Array.isArray(jobRequirement.preferredSkills) ? jobRequirement.preferredSkills : []);

  let mustCoverage = 100;
  if (mustHaveReqs.length > 0) {
    const matchedMust = mustHaveReqs.filter((m) => candidateSkillSet.has(normSkill(m))).length;
    mustCoverage = (matchedMust / mustHaveReqs.length) * 100;
  }

  let niceCoverage = 100;
  if (niceToHaveReqs.length > 0) {
    const matchedNice = niceToHaveReqs.filter((n) => candidateSkillSet.has(normSkill(n))).length;
    niceCoverage = (matchedNice / niceToHaveReqs.length) * 100;
  }

  if (mustHaveReqs.length > 0) {
    return Math.round(((0.70 * mustCoverage) + (0.30 * niceCoverage)) * 10) / 10;
  }
  return Math.round(niceCoverage * 10) / 10;
}

/**
 * Runs evaluation on a set of labelled pairs.
 */
function evaluateRankings({
  labelledPairs, // [{ candidateId, jobId, fit }]
  candidatesMap,
  jobsMap,
  candidateSkillsMap = new Map(),
  candidateProfilesMap = new Map(),
  resumeSectionsMap = new Map(),
  outsideScoresMap = null,
  seed = 42,
  idfFromDevTokens = null, // optional pre-fitted IDF to avoid leakage
}) {
  const randomRng = createPrng(seed);

  // Group pairs by job
  const jobPairsMap = new Map();
  for (const pair of labelledPairs) {
    if (!jobPairsMap.has(pair.jobId)) {
      jobPairsMap.set(pair.jobId, []);
    }
    jobPairsMap.get(pair.jobId).push(pair);
  }

  // Pre-calculate TF-IDF if idfFromDevTokens not provided
  let idf = idfFromDevTokens;
  if (!idf) {
    // Build corpus across all candidates and jobs in this evaluation set
    const corpus = [];
    for (const pair of labelledPairs) {
      const prof = candidateProfilesMap.get(pair.candidateId) || null;
      const skills = candidateSkillsMap.get(pair.candidateId) || [];
      const sections = resumeSectionsMap.get(pair.candidateId) || null;
      corpus.push(tokenize(buildCandidateTextDocument({ profile: prof, skills, sections })));
    }
    for (const jobId of jobPairsMap.keys()) {
      const job = jobsMap.get(jobId);
      if (job) {
        corpus.push(tokenize(buildJobTextDocument(job)));
      }
    }
    idf = computeIdf(corpus);
  }

  // Define systems to evaluate
  const systems = ["random", "skill-only", "baseline-1"];
  if (outsideScoresMap) {
    systems.push("outside-model");
  }

  // Compute predictions for each (candidate, job) pair
  const predictions = new Map(); // system -> Map(candidateId::jobId -> score)
  for (const sys of systems) {
    predictions.set(sys, new Map());
  }

  for (const pair of labelledPairs) {
    const pairKey = `${pair.candidateId}::${pair.jobId}`;
    const candidate = candidatesMap.get(pair.candidateId) || { id: pair.candidateId };
    const job = jobsMap.get(pair.jobId) || { id: pair.jobId, title: "Unknown Role" };
    const skills = candidateSkillsMap.get(pair.candidateId) || [];
    const prof = candidateProfilesMap.get(pair.candidateId) || null;
    const sections = resumeSectionsMap.get(pair.candidateId) || null;

    // 1. Random system
    predictions.get("random").set(pairKey, randomRng() * 100);

    // 2. Skill-only system
    const skillScore = computeSkillOnlyScore({ candidateSkills: skills, jobRequirement: job });
    predictions.get("skill-only").set(pairKey, skillScore);

    // 3. Baseline-1 system
    const candDocTokens = tokenize(buildCandidateTextDocument({ profile: prof, skills, sections }));
    const jobDocTokens = tokenize(buildJobTextDocument(job));
    const candVec = buildTfidfVector(candDocTokens, idf);
    const jobVec = buildTfidfVector(jobDocTokens, idf);
    const sim = cosineSimilarity(jobVec, candVec);

    const baseResult = scoreCandidateMatch({
      candidate,
      candidateSkills: skills,
      candidateProfile: prof,
      jobRequirement: job,
      textSimilarity: sim,
    });
    predictions.get("baseline-1").set(pairKey, baseResult.overallScore);

    // 4. Outside model
    if (outsideScoresMap) {
      const score = outsideScoresMap.has(pairKey) ? outsideScoresMap.get(pairKey) : 0;
      predictions.get("outside-model").set(pairKey, score);
    }
  }

  // Evaluate metrics per job and overall
  const resultsBySystem = {};

  for (const sys of systems) {
    const sysPreds = predictions.get(sys);
    const jobMetrics = [];

    for (const [jobId, pairs] of jobPairsMap.entries()) {
      const job = jobsMap.get(jobId) || { id: jobId, title: "Untitled" };
      const uniqueResumes = new Set(pairs.map((p) => p.candidateId));

      // Sort pairs by system predicted score descending, stable tie-break by candidateId ascending
      const rankedPairs = [...pairs].sort((a, b) => {
        const scoreA = sysPreds.get(`${a.candidateId}::${a.jobId}`) || 0;
        const scoreB = sysPreds.get(`${b.candidateId}::${b.jobId}`) || 0;
        if (scoreB !== scoreA) {
          return scoreB - scoreA;
        }
        return String(a.candidateId).localeCompare(String(b.candidateId));
      });

      const rankedFits = rankedPairs.map((p) => p.fit);
      const allFits = pairs.map((p) => p.fit);
      const scores = pairs.map((p) => sysPreds.get(`${p.candidateId}::${p.jobId}`) || 0);

      const ndcg3 = computeNdcg(rankedFits, allFits, 3);
      const ndcg5 = computeNdcg(rankedFits, allFits, 5);
      const p3 = computePrecision(rankedFits, allFits, 3);
      const p5 = computePrecision(rankedFits, allFits, 5);
      const r5 = computeRecall(rankedFits, allFits, 5);
      const sp = computeSpearman(scores, allFits);

      jobMetrics.push({
        jobId,
        jobTitle: job.title || jobId,
        pairCount: pairs.length,
        resumeCount: uniqueResumes.size,
        ndcg3,
        ndcg5,
        p3,
        p5,
        r5,
        spearman: sp,
      });
    }

    // Compute overall means across valid jobs
    const validNdcg3 = jobMetrics.map((j) => j.ndcg3).filter((v) => v !== null);
    const validNdcg5 = jobMetrics.map((j) => j.ndcg5).filter((v) => v !== null);
    const validP3 = jobMetrics.map((j) => j.p3).filter((v) => v !== null);
    const validP5 = jobMetrics.map((j) => j.p5).filter((v) => v !== null);
    const validR5 = jobMetrics.map((j) => j.r5).filter((v) => v !== null);
    const validSp = jobMetrics.map((j) => j.spearman).filter((v) => v !== null && !isNaN(v));

    const mean = (arr) => (arr.length > 0 ? arr.reduce((a, b) => a + b, 0) / arr.length : null);

    const overall = {
      ndcg3: mean(validNdcg3),
      ndcg5: mean(validNdcg5),
      p3: mean(validP3),
      p5: mean(validP5),
      r5: mean(validR5),
      spearman: mean(validSp),
      totalPairs: labelledPairs.length,
      totalResumes: new Set(labelledPairs.map((p) => p.candidateId)).size,
    };

    // Bootstrap interval on overall NDCG@5 by resampling resumes
    const distinctResumes = Array.from(new Set(labelledPairs.map((p) => p.candidateId)));
    const bootstrapEvaluator = (sampledResumeIds) => {
      const sampledSet = new Set(sampledResumeIds);
      const sampledPairs = labelledPairs.filter((p) => sampledSet.has(p.candidateId));
      if (sampledPairs.length === 0) return null;

      // Group by job
      const grouped = new Map();
      for (const p of sampledPairs) {
        if (!grouped.has(p.jobId)) grouped.set(p.jobId, []);
        grouped.get(p.jobId).push(p);
      }

      const jobNdcg5Values = [];
      for (const pairs of grouped.values()) {
        const sorted = [...pairs].sort((a, b) => {
          const sA = sysPreds.get(`${a.candidateId}::${a.jobId}`) || 0;
          const sB = sysPreds.get(`${b.candidateId}::${b.jobId}`) || 0;
          if (sB !== sA) return sB - sA;
          return String(a.candidateId).localeCompare(String(b.candidateId));
        });
        const ranked = sorted.map((p) => p.fit);
        const all = pairs.map((p) => p.fit);
        const val = computeNdcg(ranked, all, 5);
        if (val !== null) jobNdcg5Values.push(val);
      }
      return jobNdcg5Values.length > 0 ? mean(jobNdcg5Values) : null;
    };

    const interval = computeBootstrapNdcg5Interval({
      evaluatorFn: bootstrapEvaluator,
      distinctResumeIds: distinctResumes,
      rounds: 1000,
      seed,
    });

    resultsBySystem[sys] = {
      jobs: jobMetrics,
      overall,
      ndcg5Interval: interval,
    };
  }

  return resultsBySystem;
}

module.exports = {
  computeSkillOnlyScore,
  evaluateRankings,
};
