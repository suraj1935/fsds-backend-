#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { SqliteTalentRepository } = require("../server/talent/repository/sqliteTalentRepository");
const { scoreCandidateMatch, normSkill } = require("../server/talent/matching/candidateMatcher");
const { computeSkillOnlyScore } = require("../server/talent/eval/evaluator");
const { tokenize, computeIdf, buildTfidfVector, cosineSimilarity, buildCandidateTextDocument, buildJobTextDocument } = require("../server/talent/matching/tfidf");
const { loadAndValidateLabels } = require("../server/talent/eval/labelLoader");

function parseArgs(args) {
  let outPath = path.join(__dirname, "..", "ml", "data", "features.csv");
  let labelsPath = null;
  let splitPath = path.join(__dirname, "..", "data", "labels", "split.json");
  let idfFromSet = null; // e.g. "dev"
  let dbPath = process.env.TALENT_DB_PATH || path.join(__dirname, "..", "data", "talent", "talent.sqlite");

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith("--out=")) {
      outPath = a.split("=")[1];
    } else if (a === "--out" && i + 1 < args.length) {
      outPath = args[++i];
    } else if (a.startsWith("--with-labels=")) {
      labelsPath = a.split("=")[1];
    } else if (a === "--with-labels" && i + 1 < args.length) {
      labelsPath = args[++i];
    } else if (a.startsWith("--split=")) {
      splitPath = a.split("=")[1];
    } else if (a === "--split" && i + 1 < args.length) {
      splitPath = args[++i];
    } else if (a.startsWith("--idf-from-set=")) {
      idfFromSet = a.split("=")[1].toLowerCase();
    } else if (a === "--idf-from-set" && i + 1 < args.length) {
      idfFromSet = args[++i].toLowerCase();
    } else if (a.startsWith("--db=")) {
      dbPath = a.split("=")[1];
    } else if (a === "--db" && i + 1 < args.length) {
      dbPath = args[++i];
    }
  }

  return { outPath, labelsPath, splitPath, idfFromSet, dbPath };
}

function parseEducationLevel(text) {
  if (!text || typeof text !== "string") return 0;
  const t = text.toLowerCase();
  if (t.includes("phd") || t.includes("doctorate") || t.includes("doctoral")) return 5;
  if (t.includes("master") || t.includes("ms") || t.includes("m.tech") || t.includes("mba") || t.includes("graduate")) return 4;
  if (t.includes("bachelor") || t.includes("bs") || t.includes("b.tech") || t.includes("b.e.") || t.includes("undergraduate")) return 3;
  if (t.includes("associate")) return 2;
  if (t.includes("high school") || t.includes("secondary")) return 1;
  return 0;
}

function getHighestCandidateEduLevel(profile) {
  if (!profile || !Array.isArray(profile.education)) return 0;
  let highest = 0;
  for (const edu of profile.education) {
    const degree = typeof edu === "string" ? edu : (edu.degree || "");
    const level = parseEducationLevel(degree);
    if (level > highest) highest = level;
  }
  return highest;
}

function getRequiredJobEduLevel(job) {
  const reqs = Array.isArray(job.educationRequirements) ? job.educationRequirements : [];
  if (reqs.length === 0) return 0;
  let required = 0;
  for (const r of reqs) {
    const level = parseEducationLevel(r);
    if (level > required) required = level;
  }
  return required;
}

function countMatchingCerts(candidateProfile, job) {
  const jobCerts = Array.isArray(job.certifications) ? job.certifications : [];
  if (jobCerts.length === 0) return 0;
  const candCerts = candidateProfile && Array.isArray(candidateProfile.certifications)
    ? candidateProfile.certifications.map((c) => (typeof c === "string" ? c.toLowerCase() : ""))
    : [];

  let count = 0;
  for (const jc of jobCerts) {
    const target = jc.toLowerCase();
    if (candCerts.some((cc) => cc.includes(target) || target.includes(cc))) {
      count++;
    }
  }
  return count;
}

function countAmbiguousSkills(skillNames) {
  const ambiguousSet = new Set(["c", "r", "go", "java", "spring", "spring framework", "express", "swift", "excel", "scala", "rust", "ruby"]);
  let count = 0;
  for (const s of skillNames) {
    if (ambiguousSet.has(String(s).trim().toLowerCase())) {
      count++;
    }
  }
  return count;
}

async function runExportFeatures(options = {}) {
  const { outPath, labelsPath, splitPath, idfFromSet, dbPath } = options;
  const logger = options.logger || console;

  if (!fs.existsSync(dbPath)) {
    logger.error(`Error: Database not found at: ${dbPath}`);
    return { ok: false, error: "database not found" };
  }

  const db = new DatabaseSync(dbPath, { readOnly: true });
  db.exec("PRAGMA query_only = ON;");
  const repo = new SqliteTalentRepository(db);

  try {
    const candidates = repo.listCandidates({ excludeErased: true });
    const allJobs = repo.listJobs({ status: "open" });
    const confirmedJobs = allJobs.filter((j) => j.confirmed === undefined || j.confirmed === true);

    if (confirmedJobs.length === 0) {
      logger.error("Error: No confirmed open jobs found.");
      return { ok: false, error: "no confirmed jobs" };
    }

    // Load split data if idfFromSet or dataset export requested
    let splitData = null;
    if (splitPath && fs.existsSync(splitPath)) {
      splitData = JSON.parse(fs.readFileSync(splitPath, "utf8"));
    }

    // Preload candidate data
    const candidateSkillsMap = new Map();
    const candidateProfilesMap = new Map();
    const resumeSectionsMap = new Map();
    const candidateDocTokensMap = new Map();

    for (const cand of candidates) {
      const skills = repo.listCandidateSkills(cand.id);
      candidateSkillsMap.set(cand.id, skills);

      const resumes = repo.listResumesByCandidateId(cand.id);
      let prof = null;
      let sections = null;
      if (resumes.length > 0) {
        prof = repo.getCandidateProfileByResumeId(resumes[0].id);
        candidateProfilesMap.set(cand.id, prof);
      }

      const docText = buildCandidateTextDocument({ profile: prof, skills, sections });
      candidateDocTokensMap.set(cand.id, tokenize(docText));
    }

    // Build TF-IDF IDF weights
    let idfCorpus = [];
    if (idfFromSet && splitData) {
      const allowedResumes = new Set(idfFromSet === "dev" ? splitData.devResumes : splitData.testResumes);
      for (const cand of candidates) {
        if (allowedResumes.has(cand.id)) {
          idfCorpus.push(candidateDocTokensMap.get(cand.id));
        }
      }
      for (const job of confirmedJobs) {
        idfCorpus.push(tokenize(buildJobTextDocument(job)));
      }
      logger.log(`Fitting TF-IDF on ${idfFromSet} resumes only (${allowedResumes.size} resumes, ${idfCorpus.length} total docs).`);
    } else {
      for (const cand of candidates) {
        idfCorpus.push(candidateDocTokensMap.get(cand.id));
      }
      for (const job of confirmedJobs) {
        idfCorpus.push(tokenize(buildJobTextDocument(job)));
      }
    }
    const idf = computeIdf(idfCorpus);

    // Build features rows
    const featureHeaders = [
      "candidate_id",
      "job_id",
      "must_coverage",
      "must_missing_count",
      "nice_coverage",
      "nice_missing_count",
      "ambiguous_skill_count",
      "experience_status",
      "candidate_years",
      "job_min_years",
      "experience_gap_years",
      "text_similarity",
      "skills_detected_count",
      "certification_match_count",
      "education_level_match",
      "baseline_score",
      "skill_only_score",
    ];

    const featureRows = [];

    for (const job of confirmedJobs) {
      const jobTokens = tokenize(buildJobTextDocument(job));
      const jobVec = buildTfidfVector(jobTokens, idf);

      const mustHaveReqs = Array.isArray(job.mustHaveSkills)
        ? job.mustHaveSkills
        : (Array.isArray(job.mandatorySkills) ? job.mandatorySkills : []);

      const niceToHaveReqs = Array.isArray(job.niceToHaveSkills)
        ? job.niceToHaveSkills
        : (Array.isArray(job.preferredSkills) ? job.preferredSkills : []);

      const jobMinYears = job.minExperienceYears !== undefined && job.minExperienceYears !== null
        ? job.minExperienceYears
        : (job.minimumExperience !== undefined && job.minimumExperience !== null ? job.minimumExperience : null);

      const requiredEduLevel = getRequiredJobEduLevel(job);

      for (const cand of candidates) {
        if (cand.erasedAt || cand.name === "Erased") continue;

        const skills = candidateSkillsMap.get(cand.id) || [];
        const prof = candidateProfilesMap.get(cand.id) || null;
        const candSkillNames = skills.map((s) => (typeof s === "string" ? s : s.skill)).filter(Boolean);
        const candSkillSet = new Set(candSkillNames.map(normSkill));

        // Must coverage
        let mustCoverage = 1.0;
        let mustMissingCount = 0;
        if (mustHaveReqs.length > 0) {
          const matched = mustHaveReqs.filter((m) => candSkillSet.has(normSkill(m))).length;
          mustCoverage = Math.round((matched / mustHaveReqs.length) * 10000) / 10000;
          mustMissingCount = mustHaveReqs.length - matched;
        }

        // Nice coverage
        let niceCoverage = 1.0;
        let niceMissingCount = 0;
        if (niceToHaveReqs.length > 0) {
          const matched = niceToHaveReqs.filter((n) => candSkillSet.has(normSkill(n))).length;
          niceCoverage = Math.round((matched / niceToHaveReqs.length) * 10000) / 10000;
          niceMissingCount = niceToHaveReqs.length - matched;
        }

        const ambiguousCount = countAmbiguousSkills(candSkillNames);

        // Experience
        const candYears = cand.experienceYears !== undefined && cand.experienceYears !== null
          ? cand.experienceYears
          : (prof && prof.experience !== undefined && prof.experience !== null ? prof.experience : null);

        let expStatus = "not_required";
        let expGap = "";
        if (jobMinYears !== null && jobMinYears > 0) {
          if (candYears === null || candYears === undefined) {
            expStatus = "not_stated";
          } else if (candYears >= jobMinYears) {
            expStatus = "met";
            expGap = (jobMinYears - candYears).toString();
          } else {
            expStatus = "below";
            expGap = (jobMinYears - candYears).toString();
          }
        }

        // Text similarity
        const candTokens = candidateDocTokensMap.get(cand.id) || [];
        const candVec = buildTfidfVector(candTokens, idf);
        const textSim = Math.round(cosineSimilarity(jobVec, candVec) * 10000) / 10000;

        // Certifications and education
        const certMatch = countMatchingCerts(prof, job);
        let eduMatch = "";
        if (requiredEduLevel > 0) {
          const candEduLevel = getHighestCandidateEduLevel(prof);
          eduMatch = candEduLevel >= requiredEduLevel ? "1" : "0";
        }

        // Scores
        const baseResult = scoreCandidateMatch({
          candidate: cand,
          candidateSkills: skills,
          candidateProfile: prof,
          jobRequirement: job,
          textSimilarity: textSim,
        });

        const skillScore = computeSkillOnlyScore({ candidateSkills: skills, jobRequirement: job });

        featureRows.push({
          candidate_id: cand.id,
          job_id: job.id,
          must_coverage: mustCoverage,
          must_missing_count: mustMissingCount,
          nice_coverage: niceCoverage,
          nice_missing_count: niceMissingCount,
          ambiguous_skill_count: ambiguousCount,
          experience_status: expStatus,
          candidate_years: candYears !== null && candYears !== undefined ? candYears : "",
          job_min_years: jobMinYears !== null && jobMinYears !== undefined ? jobMinYears : "",
          experience_gap_years: expGap,
          text_similarity: textSim,
          skills_detected_count: candSkillNames.length,
          certification_match_count: certMatch,
          education_level_match: eduMatch,
          baseline_score: baseResult.overallScore,
          skill_only_score: skillScore,
        });
      }
    }

    // Write features.csv
    const dir = path.dirname(outPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const featureCsvLines = [featureHeaders.join(",")];
    for (const r of featureRows) {
      featureCsvLines.push(featureHeaders.map((h) => r[h]).join(","));
    }
    fs.writeFileSync(outPath, featureCsvLines.join("\n") + "\n", "utf8");
    logger.log(`Features exported to: ${outPath} (${featureRows.length} rows, ${featureHeaders.length} columns)`);

    // Dataset export if --with-labels is passed
    let datasetRowCount = 0;
    if (labelsPath && fs.existsSync(labelsPath)) {
      const { labels } = loadAndValidateLabels({ csvPath: labelsPath, repo });
      const labelMap = new Map();
      for (const l of labels) {
        labelMap.set(`${l.candidateId}::${l.jobId}`, l);
      }

      const datasetHeaders = [
        ...featureHeaders,
        "fit",
        "rater_count",
        "split",
        "fold",
      ];

      const datasetRows = [];
      for (const fRow of featureRows) {
        const key = `${fRow.candidate_id}::${fRow.job_id}`;
        const lbl = labelMap.get(key);
        if (!lbl) continue; // Unlabelled pairs are left out

        let splitName = "dev";
        let foldVal = "";
        if (splitData) {
          const testSet = new Set(splitData.testResumes || []);
          if (testSet.has(fRow.candidate_id)) {
            splitName = "test";
            foldVal = "";
          } else {
            splitName = "dev";
            foldVal = splitData.foldAssignments && splitData.foldAssignments[fRow.candidate_id]
              ? String(splitData.foldAssignments[fRow.candidate_id])
              : "1";
          }
        }

        datasetRows.push({
          ...fRow,
          fit: lbl.fit,
          rater_count: lbl.raterCount,
          split: splitName,
          fold: foldVal,
        });
      }

      const datasetOutPath = path.join(path.dirname(outPath), "dataset.csv");
      const datasetCsvLines = [datasetHeaders.join(",")];
      for (const r of datasetRows) {
        datasetCsvLines.push(datasetHeaders.map((h) => r[h]).join(","));
      }
      fs.writeFileSync(datasetOutPath, datasetCsvLines.join("\n") + "\n", "utf8");
      datasetRowCount = datasetRows.length;
      logger.log(`Dataset exported to: ${datasetOutPath} (${datasetRows.length} rows, ${datasetHeaders.length} columns)`);
    }

    return {
      ok: true,
      featureRowCount: featureRows.length,
      datasetRowCount,
      outPath,
    };
  } finally {
    db.close();
  }
}

if (require.main === module) {
  const opts = parseArgs(process.argv.slice(2));
  runExportFeatures(opts).catch((err) => {
    console.error("Feature export error:", err);
    process.exit(1);
  });
}

module.exports = {
  runExportFeatures,
  parseArgs,
  parseEducationLevel,
};
