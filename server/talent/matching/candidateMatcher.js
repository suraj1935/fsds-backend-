"use strict";

const {
  MATCHER_VERSION,
  WEIGHT_MUST_HAVE,
  WEIGHT_NICE_TO_HAVE,
  WEIGHT_EXPERIENCE,
  WEIGHT_TEXT_SIMILARITY,
  WEIGHT_NO_MUST_NICE_TO_HAVE,
  WEIGHT_NO_MUST_EXPERIENCE,
  WEIGHT_NO_MUST_TEXT_SIMILARITY,
} = require("./constants");

const { fieldExperience } = require("./fieldExperience");

const {
  tokenize,
  computeIdf,
  buildTfidfVector,
  cosineSimilarity,
  buildCandidateTextDocument,
  buildJobTextDocument,
} = require("./tfidf");

/**
 * Normalizes skill string for case-insensitive matching.
 */
function normSkill(s) {
  return typeof s === "string" ? s.trim().toLowerCase() : "";
}

/**
 * Scores a single candidate against a confirmed job requirement profile.
 * Pure function: deterministic, no DB access, no network.
 */
function scoreCandidateMatch({
  candidate,
  candidateSkills = [],
  candidateProfile = null,
  jobRequirement,
  textSimilarity = 0,
  idfDocCount = 1,
}) {
  const candidateId = candidate.id;
  const concerns = [];

  // Extract candidate skill canonical names
  const candidateSkillNames = candidateSkills.map((s) => (typeof s === "string" ? s : s.skill)).filter(Boolean);
  const candidateSkillSet = new Set(candidateSkillNames.map(normSkill));

  // Must-have skills matching
  const mustHaveReqs = Array.isArray(jobRequirement.mustHaveSkills)
    ? jobRequirement.mustHaveSkills
    : (Array.isArray(jobRequirement.mandatorySkills) ? jobRequirement.mandatorySkills : []);

  const matchedMust = [];
  const missingMust = [];

  if (mustHaveReqs.length > 0) {
    for (const req of mustHaveReqs) {
      if (candidateSkillSet.has(normSkill(req))) {
        matchedMust.push(req);
      } else {
        missingMust.push(req);
      }
    }
  }

  // Nice-to-have skills matching
  const niceToHaveReqs = Array.isArray(jobRequirement.niceToHaveSkills)
    ? jobRequirement.niceToHaveSkills
    : (Array.isArray(jobRequirement.preferredSkills) ? jobRequirement.preferredSkills : []);

  const matchedNice = [];
  const missingNice = [];

  if (niceToHaveReqs.length > 0) {
    for (const req of niceToHaveReqs) {
      if (candidateSkillSet.has(normSkill(req))) {
        matchedNice.push(req);
      } else {
        missingNice.push(req);
      }
    }
  }

  // Calculate skill sub-scores (0-100)
  let mustHaveScore = 0;
  if (mustHaveReqs.length > 0) {
    mustHaveScore = (matchedMust.length / mustHaveReqs.length) * 100;
  } else {
    concerns.push("Job has no must-have skills specified; scoring on nice-to-have skills and other components only");
  }

  let niceToHaveScore = 100;
  if (niceToHaveReqs.length > 0) {
    niceToHaveScore = (matchedNice.length / niceToHaveReqs.length) * 100;
  }

  // Experience evaluation
  // Candidate experience years strictly from candidate / profile
  const statedExp = candidate.experienceYears !== undefined && candidate.experienceYears !== null
    ? candidate.experienceYears
    : (candidateProfile && candidateProfile.experience !== undefined && candidateProfile.experience !== null
      ? candidateProfile.experience
      : null);

  const minExp = jobRequirement.minExperienceYears !== undefined && jobRequirement.minExperienceYears !== null
    ? jobRequirement.minExperienceYears
    : (jobRequirement.minimumExperience !== undefined && jobRequirement.minimumExperience !== null
      ? jobRequirement.minimumExperience
      : null);

  let experienceScore = 100;
  let experienceStatus = "not_required";

  if (minExp !== null && minExp > 0) {
    if (statedExp === null || statedExp === undefined) {
      experienceStatus = "not_stated";
      experienceScore = null; // Neutral: left out of scoring and weights rescaled
      concerns.push("Experience not stated");
    } else if (statedExp >= minExp) {
      experienceStatus = "met";
      experienceScore = 100;
    } else {
      experienceStatus = "below";
      // Partial credit that shrinks with the gap
      experienceScore = Math.max(0, Math.round((statedExp / minExp) * 100));
      const expSourceStr = (candidateProfile && (candidateProfile.experienceSource === "from dates" || candidateProfile.profileJson?.experienceSource === "from dates"))
        ? `${statedExp} from dates`
        : `stated ${statedExp}`;
      concerns.push(`Below minimum experience (${expSourceStr}, needs ${minExp})`);
    }
  }

  // Years in the job's field. The score is the average of total years and years in the field, so a long career in
  // another area does not pass a job on total years alone. When the field years cannot be measured from the resume,
  // total years are used on their own and the card says so.
  const fieldSkillList = Array.isArray(jobRequirement.experienceSkills) ? jobRequirement.experienceSkills.filter(Boolean) : [];
  const totalExperienceScore = experienceScore;
  let fieldYears = null;
  let fieldScore = null;
  let fieldMeasured = null;
  if (minExp !== null && minExp > 0 && fieldSkillList.length > 0) {
    const profileForField = candidateProfile && candidateProfile.profileJson ? candidateProfile.profileJson : candidateProfile;
    const fe = fieldExperience(profileForField, fieldSkillList);
    fieldMeasured = fe.years !== null;
    if (fieldMeasured) {
      fieldYears = fe.years;
      fieldScore = fieldYears >= minExp ? 100 : Math.max(0, Math.round((fieldYears / minExp) * 100));
      experienceScore = totalExperienceScore === null ? fieldScore : (totalExperienceScore + fieldScore) / 2;
      if (fieldScore < 100) {
        experienceStatus = "below";
        concerns.push(`Below minimum years in the field (${fieldYears} years in ${fieldSkillList.join(" / ")} roles, needs ${minExp})`);
      } else if (experienceStatus === "not_stated") {
        experienceStatus = "met";
      }
    } else {
      concerns.push("Years in the field could not be measured from the resume dates, total years used");
    }
  }

  // Experience discrepancy concern (> 2 years difference between stated and date ranges)
  const expDisc = candidateProfile && (candidateProfile.experienceDiscrepancy || candidateProfile.profileJson?.experienceDiscrepancy);
  if (expDisc) {
    concerns.push(`Experience discrepancy: stated ${expDisc.stated} years, but date ranges total ${expDisc.fromDates} years`);
  }

  // Text similarity score (scaled 0-100)
  const textSimScore = Math.round(textSimilarity * 100 * 10) / 10;

  // Additional concerns
  if (missingMust.length > 0) {
    concerns.push(`Missing must-have: ${missingMust.join(", ")}`);
  }

  // Check for learning-only skills
  const learningSkills = candidateProfile && (candidateProfile.learningSkills || candidateProfile.profileJson?.learningSkills);
  if (Array.isArray(learningSkills) && learningSkills.length > 0) {
    const lNames = learningSkills.map((s) => s.skill).join(", ");
    concerns.push(`Skills in learning/study sections only (not counted): ${lNames}`);
  }

  // High skill count concern (does not affect score)
  if (candidateSkillNames.length > 40) {
    concerns.push(`Unusually high skill count: ${candidateSkillNames.length} skills detected (>40 threshold), potential keyword stuffing`);
  } else if (candidateSkills.length >= 15) {
    const nonProjectCount = candidateSkills.filter((s) => s.levelOfEvidence !== "shown_in_project").length;
    const nonProjectRatio = nonProjectCount / candidateSkills.length;
    if (nonProjectRatio >= 0.8) {
      concerns.push(
        `High skill count with low evidence: ${nonProjectCount} of ${candidateSkills.length} skills (${Math.round(
          nonProjectRatio * 100
        )}%) appear only in skills list with no project evidence`
      );
    }
  }

  // Check for ambiguous skills like Spring Framework
  for (const sk of candidateSkillNames) {
    if (sk === "Spring Framework" || sk === "Spring") {
      concerns.push("Matched an ambiguous skill: Spring Framework, check context");
      break;
    }
  }

  if (candidateSkillNames.length === 0) {
    concerns.push("No skills detected in resume");
  }

  // Resume status checks
  if (candidate.resumeStatus === "Review Required") {
    concerns.push("Resume needs manual review");
  }

  // Compute final overall score
  let overallScore = 0;
  let weightsUsed = {};

  if (experienceScore !== null) {
    // Experience stated (or not required by the job)
    if (mustHaveReqs.length > 0) {
      weightsUsed = {
        mustHave: WEIGHT_MUST_HAVE,
        niceToHave: WEIGHT_NICE_TO_HAVE,
        experience: WEIGHT_EXPERIENCE,
        textSimilarity: WEIGHT_TEXT_SIMILARITY,
      };
      overallScore =
        (mustHaveScore * WEIGHT_MUST_HAVE) +
        (niceToHaveScore * WEIGHT_NICE_TO_HAVE) +
        (experienceScore * WEIGHT_EXPERIENCE) +
        (textSimScore * WEIGHT_TEXT_SIMILARITY);
    } else {
      weightsUsed = {
        mustHave: 0,
        niceToHave: WEIGHT_NO_MUST_NICE_TO_HAVE,
        experience: WEIGHT_NO_MUST_EXPERIENCE,
        textSimilarity: WEIGHT_NO_MUST_TEXT_SIMILARITY,
      };
      overallScore =
        (niceToHaveScore * WEIGHT_NO_MUST_NICE_TO_HAVE) +
        (experienceScore * WEIGHT_NO_MUST_EXPERIENCE) +
        (textSimScore * WEIGHT_NO_MUST_TEXT_SIMILARITY);
    }
  } else {
    // Experience not stated: leave experience component out and rescale remaining weights to sum to 1
    if (mustHaveReqs.length > 0) {
      const remSum = WEIGHT_MUST_HAVE + WEIGHT_NICE_TO_HAVE + WEIGHT_TEXT_SIMILARITY; // 0.85
      const wMust = WEIGHT_MUST_HAVE / remSum;
      const wNice = WEIGHT_NICE_TO_HAVE / remSum;
      const wSim = WEIGHT_TEXT_SIMILARITY / remSum;
      weightsUsed = {
        mustHave: wMust,
        niceToHave: wNice,
        experience: 0,
        textSimilarity: wSim,
      };
      overallScore =
        (mustHaveScore * wMust) +
        (niceToHaveScore * wNice) +
        (textSimScore * wSim);
    } else {
      const remSum = WEIGHT_NO_MUST_NICE_TO_HAVE + WEIGHT_NO_MUST_TEXT_SIMILARITY; // 0.80
      const wNice = WEIGHT_NO_MUST_NICE_TO_HAVE / remSum;
      const wSim = WEIGHT_NO_MUST_TEXT_SIMILARITY / remSum;
      weightsUsed = {
        mustHave: 0,
        niceToHave: wNice,
        experience: 0,
        textSimilarity: wSim,
      };
      overallScore =
        (niceToHaveScore * wNice) +
        (textSimScore * wSim);
    }
  }

  const roundedOverallScore = Math.min(100, Math.max(0, Math.round(overallScore * 10) / 10));

  // Stored evidence holds skill names, counts and numbers only (no PII, no resume text)
  const evidence = [
    {
      type: "skills_coverage",
      matchedMustCount: matchedMust.length,
      missingMustCount: missingMust.length,
      matchedNiceCount: matchedNice.length,
      missingNiceCount: missingNice.length,
      totalSkillsCount: candidateSkillNames.length,
    },
    {
      type: "experience",
      statedYears: statedExp,
      requiredYears: minExp,
      status: experienceStatus,
      fieldSkills: fieldSkillList,
      fieldYears,
      fieldMeasured,
    },
    {
      type: "text_similarity",
      cosineSimilarity: Math.round(textSimilarity * 1000) / 1000,
      idfDocCount,
    },
  ];

  const scoreBreakdown = {
    overallScore: roundedOverallScore,
    mustHaveScore: Math.round(mustHaveScore * 10) / 10,
    niceToHaveScore: Math.round(niceToHaveScore * 10) / 10,
    experienceScore: experienceScore !== null ? Math.round(experienceScore * 10) / 10 : null,
    textSimilarityScore: textSimScore,
    weights: weightsUsed,
  };

  return {
    candidateId,
    jobId: jobRequirement.id,
    overallScore: roundedOverallScore,
    matcherVersion: MATCHER_VERSION,
    scoreBreakdown,
    matchedMust,
    missingMust,
    matchedNice,
    missingNice,
    experienceResult: {
      statedYears: statedExp,
      requiredYears: minExp,
      status: experienceStatus,
      score: experienceScore !== null ? Math.round(experienceScore * 10) / 10 : null,
      totalScore: totalExperienceScore !== null ? Math.round(totalExperienceScore * 10) / 10 : null,
      fieldSkills: fieldSkillList,
      fieldYears,
      fieldScore,
      fieldMeasured,
    },
    textSimilarity: Math.round(textSimilarity * 1000) / 1000,
    evidence,
    concerns,
  };
}

/**
 * Validates that a job is open and confirmed for matching.
 * Refuses draft or unconfirmed jobs.
 */
function assertJobEligibleForMatching(job) {
  if (!job) {
    throw new Error("Job requirement profile is required for matching.");
  }
  const isConfirmed = job.confirmed === undefined || job.confirmed === true;
  const isOpen = job.status === "open";

  if (!isConfirmed || !isOpen) {
    throw new Error(
      `Job "${job.id || "unknown"}" ("${job.title || "Untitled"}") is not eligible for matching. Only open and confirmed jobs can be matched (status: "${job.status}", confirmed: ${job.confirmed}).`
    );
  }
}

/**
 * Ranks all eligible candidates against a confirmed job requirement profile.
 * Computes corpus-level TF-IDF across the set of active candidates and the job.
 * Deterministic ordering with candidate id as tie-breaker.
 */
function rankCandidatesForJob({
  candidates = [],
  candidateSkillsMap = new Map(),
  candidateProfilesMap = new Map(),
  resumeSectionsMap = new Map(),
  jobRequirement,
}) {
  assertJobEligibleForMatching(jobRequirement);

  // 1. Exclude erased candidates
  const eligibleCandidates = candidates.filter((c) => {
    if (!c) return false;
    if (c.erasedAt !== null && c.erasedAt !== undefined) return false;
    if (c.name === "Erased") return false;
    return true;
  });

  if (eligibleCandidates.length === 0) {
    return [];
  }

  // 2. Build non-PII text documents for corpus TF-IDF
  const jobText = buildJobTextDocument(jobRequirement);
  const jobTokens = tokenize(jobText);

  const candidateDocTokensList = [];
  const candidateTokenMap = new Map();

  for (const cand of eligibleCandidates) {
    const skills = candidateSkillsMap.get(cand.id) || [];
    const prof = candidateProfilesMap.get(cand.id) || null;
    const sections = resumeSectionsMap.get(cand.id) || null;

    const docText = buildCandidateTextDocument({ profile: prof, skills, sections });
    const tokens = tokenize(docText);

    candidateDocTokensList.push(tokens);
    candidateTokenMap.set(cand.id, tokens);
  }

  // Corpus = all candidate documents + the job document
  const corpus = [...candidateDocTokensList, jobTokens];
  const idfDocCount = corpus.length;
  const idf = computeIdf(corpus);

  const jobVector = buildTfidfVector(jobTokens, idf);

  // 3. Score each candidate
  const scoredResults = [];

  for (const cand of eligibleCandidates) {
    const candTokens = candidateTokenMap.get(cand.id) || [];
    const candVector = buildTfidfVector(candTokens, idf);
    const textSim = cosineSimilarity(jobVector, candVector);

    const skills = candidateSkillsMap.get(cand.id) || [];
    const prof = candidateProfilesMap.get(cand.id) || null;

    const matchResult = scoreCandidateMatch({
      candidate: cand,
      candidateSkills: skills,
      candidateProfile: prof,
      jobRequirement,
      textSimilarity: textSim,
      idfDocCount,
    });

    scoredResults.push({
      ...matchResult,
      candidateName: cand.name || "Anonymous Candidate",
    });
  }

  // 4. Stable deterministic sort: score descending, then candidateId ascending
  scoredResults.sort((a, b) => {
    if (b.overallScore !== a.overallScore) {
      return b.overallScore - a.overallScore;
    }
    return String(a.candidateId).localeCompare(String(b.candidateId));
  });

  return scoredResults;
}

module.exports = {
  scoreCandidateMatch,
  assertJobEligibleForMatching,
  rankCandidatesForJob,
  normSkill,
};
