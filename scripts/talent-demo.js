#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { SqliteTalentRepository } = require("../server/talent/repository/sqliteTalentRepository");
const { loadAndValidateLabels } = require("../server/talent/eval/labelLoader");
const { evaluateRankings } = require("../server/talent/eval/evaluator");

const REPO_ROOT = path.resolve(__dirname, "..");
const REHEARSAL_ROOT = path.resolve(REPO_ROOT, "data", "rehearsal");
const REAL_ROOT = path.resolve(REPO_ROOT, "data", "real");
const PROD_DB_PATH = path.resolve(REPO_ROOT, "data", "talent", "talent.sqlite");

function isInsideDir(targetPath, rootDir) {
  if (!targetPath || typeof targetPath !== "string") return false;
  const resolved = path.resolve(targetPath);
  const rel = path.relative(rootDir, resolved);
  return Boolean(rel) && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function isInsideRehearsalDir(dbPath) {
  return isInsideDir(dbPath, REHEARSAL_ROOT);
}

function isInsideRealDir(targetPath) {
  return isInsideDir(targetPath, REAL_ROOT);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function makePseudonym(originalFilename, index) {
  if (typeof originalFilename === "string") {
    const m = originalFilename.match(/resume-(\d+)/i);
    if (m) {
      return `Resume ${m[1].padStart(2, "0")}`;
    }
  }
  return `Resume ${String(index + 1).padStart(2, "0")}`;
}

function stripPiiText(text) {
  if (!text || typeof text !== "string") return "";
  return text
    .replace(/\u2014/g, "-")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(/(?:\+?\d{1,3}[\s.-]?)?\(?\d{2,5}\)?[\s.-]?\d{3,5}[\s.-]?\d{3,6}/g, "[phone]");
}

function computeDevEvalMetrics({ repo, labelsPath, splitPath, seed = 42 }) {
  if (!fs.existsSync(labelsPath) || !fs.existsSync(splitPath)) {
    return null;
  }

  const { labels } = loadAndValidateLabels({ csvPath: labelsPath, repo });
  const splitData = JSON.parse(fs.readFileSync(splitPath, "utf8"));
  const devSet = new Set(Array.isArray(splitData.devResumes) ? splitData.devResumes : []);
  const devPairs = labels.filter((p) => devSet.has(p.candidateId));
  if (devPairs.length === 0) return null;

  const candidatesMap = new Map();
  for (const c of repo.listCandidates({ excludeErased: true })) {
    candidatesMap.set(c.id, c);
  }

  const jobsMap = new Map();
  for (const j of repo.listJobs()) {
    jobsMap.set(j.id, j);
  }

  const candidateSkillsMap = new Map();
  const candidateProfilesMap = new Map();
  const resumeSectionsMap = new Map();

  for (const candId of new Set(devPairs.map((p) => p.candidateId))) {
    candidateSkillsMap.set(candId, repo.listCandidateSkills(candId));
    const resumes = repo.listResumesByCandidateId(candId);
    if (resumes.length > 0) {
      const prof = repo.getCandidateProfileByResumeId(resumes[0].id);
      if (prof) candidateProfilesMap.set(candId, prof);
    }
  }

  const evalResults = evaluateRankings({
    labelledPairs: devPairs,
    candidatesMap,
    jobsMap,
    candidateSkillsMap,
    candidateProfilesMap,
    resumeSectionsMap,
    seed,
  });

  const fmt = (v) => (typeof v === "number" ? (Math.round(v * 1000) / 1000).toFixed(3) : "n/a");
  const systems = ["random", "skill-only", "baseline-1"];
  return systems
    .filter((name) => evalResults[name] && evalResults[name].overall)
    .map((name) => ({
      name,
      ndcg5: fmt(evalResults[name].overall.ndcg5),
      p5: fmt(evalResults[name].overall.p5),
    }));
}

function buildDemoPayload({ dbPath, labelsPath, splitPath }) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  db.exec("PRAGMA query_only = ON;");
  const repo = new SqliteTalentRepository(db);

  try {
    const jobs = repo.listJobs();
    const candidates = repo.listCandidates({ excludeErased: true });

    const candidateInfoMap = new Map();
    const sortedCands = [...candidates].sort((a, b) => a.id.localeCompare(b.id));

    sortedCands.forEach((cand, idx) => {
      const resumes = repo.listResumesByCandidateId(cand.id);
      const latestResume = resumes[0] || null;
      const prof = latestResume ? repo.getCandidateProfileByResumeId(latestResume.id) : null;
      const profileJson = prof && prof.profileJson ? prof.profileJson : {};
      const pseudonym = makePseudonym(latestResume ? latestResume.originalFilename : "", idx);

      const expYears =
        cand.experienceYears !== null && cand.experienceYears !== undefined
          ? cand.experienceYears
          : profileJson.experience ?? null;

      let expSource = "not stated";
      if (expYears !== null && expYears !== undefined) {
        expSource = profileJson.experienceSource === "from dates" ? "from dates" : "stated";
      }

      const learningSkills = Array.isArray(profileJson.learningSkills)
        ? profileJson.learningSkills.map((s) => s.skill).filter(Boolean)
        : [];

      const activeSkills = repo.listCandidateSkills(cand.id).map((s) => s.skill);

      candidateInfoMap.set(cand.id, {
        id: cand.id,
        pseudonym,
        expYears,
        expSource,
        learningSkills,
        activeSkills,
        discrepancy: profileJson.experienceDiscrepancy || null,
        resumeStatus: latestResume ? latestResume.processingStatus : "Unknown",
      });
    });

    const jobTabs = jobs.map((job) => {
      const matches = repo.listMatchResultsByJobId(job.id);
      const mustHave = Array.isArray(job.mandatorySkills) ? job.mandatorySkills : [];
      const niceToHave = Array.isArray(job.preferredSkills) ? job.preferredSkills : [];

      const rows = matches
        .slice()
        .sort((a, b) => b.overallScore - a.overallScore)
        .map((m, rankIdx) => {
          const info = candidateInfoMap.get(m.candidateId) || {
            pseudonym: `Resume ${String(rankIdx + 1).padStart(2, "0")}`,
            expYears: null,
            expSource: "not stated",
            learningSkills: [],
            activeSkills: [],
            discrepancy: null,
            resumeStatus: "Unknown",
          };

          const matchedSet = new Set((m.matchedSkills || []).map((s) => s.toLowerCase()));
          const missingMust = Array.isArray(m.missingMandatorySkills) ? m.missingMandatorySkills : [];
          const missingMustSet = new Set(missingMust.map((s) => s.toLowerCase()));

          const mustFound = mustHave.filter((s) => !missingMustSet.has(s.toLowerCase()));
          const niceFound = niceToHave.filter((s) => matchedSet.has(s.toLowerCase()));

          const rawConcerns = Array.isArray(m.concerns) ? m.concerns : [];
          const cleanConcerns = rawConcerns.map((c) => stripPiiText(c));

          const badges = [];
          if (info.expYears === null || info.expYears === undefined) {
            badges.push({ label: "Years not stated", tone: "neutral" });
          } else if (job.minimumExperience && info.expYears >= job.minimumExperience) {
            badges.push({ label: `${info.expYears} yrs (${info.expSource})`, tone: "good" });
          } else if (job.minimumExperience) {
            badges.push({ label: `${info.expYears} yrs (needs ${job.minimumExperience})`, tone: "warn" });
          }

          if (info.learningSkills.length > 0) {
            badges.push({ label: "Learning only", tone: "info" });
          }
          if (info.discrepancy) {
            badges.push({ label: "Years mismatch", tone: "warn" });
          }
          if (info.activeSkills.length > 40) {
            badges.push({ label: `${info.activeSkills.length} skills`, tone: "warn" });
          }
          if (info.resumeStatus === "Review Required") {
            badges.push({ label: "Needs review", tone: "warn" });
          }

          return {
            rank: rankIdx + 1,
            pseudonym: info.pseudonym,
            score: Math.round(m.overallScore * 10) / 10,
            badges,
            mustFound,
            mustMissing: missingMust,
            hasMustReqs: mustHave.length > 0,
            niceFound,
            expYears: info.expYears,
            expSource: info.expSource,
            concerns: cleanConcerns,
            learningSkills: info.learningSkills,
          };
        });

      return {
        id: job.id,
        title: job.title,
        minExperience: job.minimumExperience ?? null,
        rows,
      };
    });

    // Worth a second look panel (deduplicated across candidates)
    const secondLook = [];
    for (const info of candidateInfoMap.values()) {
      if (info.activeSkills.length > 40) {
        secondLook.push({
          pseudonym: info.pseudonym,
          category: "Keyword-stuffed resume",
          detail: `${info.activeSkills.length} skills listed (above the 40-skill check). Worth checking whether these were actually used in real projects.`,
        });
      }
      if (info.discrepancy) {
        secondLook.push({
          pseudonym: info.pseudonym,
          category: "Stated years do not match dates",
          detail: `Summary states ${info.discrepancy.stated} years, while employment date ranges add up to ${info.discrepancy.fromDates} years.`,
        });
      }
      if (info.learningSkills.length > 0) {
        secondLook.push({
          pseudonym: info.pseudonym,
          category: "Skills listed only under learning",
          detail: `Listed only in a learning or study section (not counted toward the score): ${info.learningSkills.join(", ")}.`,
        });
      }
    }
    secondLook.sort((a, b) => a.pseudonym.localeCompare(b.pseudonym));

    const devEval = computeDevEvalMetrics({ repo, labelsPath, splitPath });
    // Which inputs for the answer-key section are missing (names only, no paths).
    const evalMissing = [];
    if (!fs.existsSync(labelsPath)) evalMissing.push("recruiter ratings file (labels)");
    if (!fs.existsSync(splitPath)) evalMissing.push("split file");

    return { jobTabs, secondLook, devEval, evalMissing };
  } finally {
    db.close();
  }
}

function renderDemoHtml(payload, options = {}) {
  const realLocal = Boolean(options.realLocal);
  const bannerText = realLocal
    ? "Real resumes, anonymised, for internal testing only. Not for sharing outside the team."
    : "Made-up resumes, for testing the system.";
  const pageTitle = realLocal ? "Candidate Screening Report (Real Resumes, Anonymised)" : "Candidate Screening Demo (Made-up Resumes)";
  const safeJson = JSON.stringify(payload).replace(/</g, "\\u003c");

  const devRowsHtml = (payload.devEval || [])
    .map(
      (r) => `
      <tr>
        <td><strong>${escapeHtml(r.name)}</strong></td>
        <td>${escapeHtml(r.ndcg5)}</td>
        <td>${escapeHtml(r.p5)}</td>
      </tr>`
    )
    .join("");

  // Answer-key section: the table only when ratings exist; otherwise one plain sentence about what is missing.
  const hasEval = Array.isArray(payload.devEval) && payload.devEval.length > 0;
  const missingList = Array.isArray(payload.evalMissing) ? payload.evalMissing : [];
  const missingWhat = missingList.length ? missingList.join(" and ") : "recruiter ratings for this run";
  const answerKeyHtml = hasEval
    ? `<p class="note">Dev set only (24 pairs across 2 jobs). NDCG@5 measures how well the top 5 order matches human ratings (1.000 is best). P@5 is the share of the top 5 that are good fits.</p>
    <table class="eval-table">
      <thead>
        <tr>
          <th>Method</th>
          <th>NDCG@5</th>
          <th>P@5</th>
        </tr>
      </thead>
      <tbody>
        ${devRowsHtml}
      </tbody>
    </table>
    <p class="note"><strong>${realLocal ? "Dev set only. Treat this as a first check, not proof of accuracy." : "24 pairs, 2 jobs, made-up data. This shows the code works, not real accuracy."}</strong></p>`
    : `<p class="note" id="answer-key-missing">Not shown: the ${escapeHtml(missingWhat)} ${missingList.length > 1 ? "were" : "was"} not found. Supply a labels CSV with --labels <file> and a split file with --split <file> (make them with scripts/talent-label-template.js and scripts/talent-split.js).</p>`;

  const secondLookHtml = payload.secondLook
    .map(
      (item) => `
      <div class="flag-card">
        <div class="flag-head">
          <span class="flag-who">${escapeHtml(item.pseudonym)}</span>
          <span class="flag-cat">${escapeHtml(item.category)}</span>
        </div>
        <p class="flag-detail">${escapeHtml(item.detail)}</p>
      </div>`
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(pageTitle)}</title>
<style>
  :root {
    --bg: #ffffff;
    --surface: #f6f8fa;
    --border: #d0d7de;
    --text: #1f2328;
    --muted: #59636e;
    --accent: #0969da;
    --good-bg: #dafbe1;
    --good-fg: #116329;
    --warn-bg: #fff8c5;
    --warn-fg: #7d4e00;
    --info-bg: #ddf4ff;
    --info-fg: #0550ae;
    --neutral-bg: #eaeef2;
    --neutral-fg: #424a53;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 0;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    font-size: 18px;
    line-height: 1.5;
    color: var(--text);
    background: var(--bg);
  }
  .banner {
    background: #fff8c5;
    border-bottom: 2px solid #d4a72c;
    color: #5c3c00;
    padding: 14px 24px;
    font-weight: 600;
    text-align: center;
    font-size: 19px;
  }
  .container {
    max-width: 1120px;
    margin: 0 auto;
    padding: 28px 24px 64px;
  }
  h1 {
    margin: 0 0 8px;
    font-size: 32px;
  }
  h2 {
    margin: 36px 0 14px;
    font-size: 24px;
    border-bottom: 1px solid var(--border);
    padding-bottom: 6px;
  }
  .steps-strip {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
    gap: 12px;
    margin: 16px 0 12px;
  }
  .step-box {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 12px 14px;
  }
  .step-num {
    font-size: 14px;
    font-weight: 700;
    color: var(--accent);
    text-transform: uppercase;
  }
  .step-text {
    margin-top: 4px;
    font-size: 17px;
  }
  .guard-line {
    font-weight: 600;
    background: var(--surface);
    border-left: 4px solid var(--accent);
    padding: 10px 14px;
    margin: 12px 0 0;
  }
  .job-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin: 16px 0 18px;
  }
  .job-tab {
    font-size: 18px;
    padding: 10px 18px;
    border: 2px solid var(--border);
    border-radius: 8px;
    background: var(--surface);
    color: var(--text);
    cursor: pointer;
    font-weight: 600;
  }
  .job-tab.active {
    background: var(--accent);
    border-color: var(--accent);
    color: #ffffff;
  }
  .cand-table {
    width: 100%;
    border-collapse: collapse;
    margin-top: 8px;
  }
  .cand-table th, .cand-table td {
    text-align: left;
    padding: 12px 10px;
    border-bottom: 1px solid var(--border);
    vertical-align: middle;
  }
  .cand-table th {
    background: var(--surface);
    font-size: 16px;
    color: var(--muted);
  }
  .cand-row {
    cursor: pointer;
  }
  .cand-row:hover {
    background: #f3f6fa;
  }
  .score-wrap {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 170px;
  }
  .score-bar-bg {
    flex: 1;
    height: 14px;
    background: #eaeef2;
    border-radius: 7px;
    overflow: hidden;
  }
  .score-bar-fill {
    height: 100%;
    background: var(--accent);
  }
  .score-val {
    font-weight: 700;
    min-width: 48px;
  }
  .badges {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .badge {
    display: inline-block;
    padding: 3px 9px;
    border-radius: 12px;
    font-size: 14px;
    font-weight: 600;
  }
  .badge.good { background: var(--good-bg); color: var(--good-fg); }
  .badge.warn { background: var(--warn-bg); color: var(--warn-fg); }
  .badge.info { background: var(--info-bg); color: var(--info-fg); }
  .badge.neutral { background: var(--neutral-bg); color: var(--neutral-fg); }
  .detail-row td {
    background: var(--surface);
    padding: 16px 18px;
  }
  .detail-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: 14px;
  }
  .detail-block h4 {
    margin: 0 0 4px;
    font-size: 16px;
    color: var(--muted);
  }
  .detail-block p, .detail-block ul {
    margin: 0;
    font-size: 16px;
  }
  .detail-block ul {
    padding-left: 20px;
  }
  .flag-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
    gap: 14px;
  }
  .flag-card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 14px 16px;
  }
  .flag-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    margin-bottom: 6px;
  }
  .flag-who { font-weight: 700; }
  .flag-cat {
    font-size: 14px;
    font-weight: 600;
    background: var(--warn-bg);
    color: var(--warn-fg);
    padding: 2px 8px;
    border-radius: 10px;
  }
  .flag-detail { margin: 0; font-size: 16px; }
  .eval-table {
    width: 100%;
    max-width: 560px;
    border-collapse: collapse;
    margin: 12px 0;
  }
  .eval-table th, .eval-table td {
    text-align: left;
    padding: 10px 12px;
    border: 1px solid var(--border);
  }
  .eval-table th {
    background: var(--surface);
  }
  .note {
    color: var(--muted);
    font-size: 16px;
    margin-top: 6px;
  }
  .next-list {
    padding-left: 24px;
  }
  .next-list li {
    margin-bottom: 8px;
  }
</style>
</head>
<body>
  <div class="banner">${escapeHtml(bannerText)}</div>
  <div class="container">
    <h1>Candidate Screening Demo</h1>

    <h2>How it works</h2>
    <div class="steps-strip">
      <div class="step-box"><div class="step-num">Step 1</div><div class="step-text">Resume is read</div></div>
      <div class="step-box"><div class="step-num">Step 2</div><div class="step-text">Skills and years are found</div></div>
      <div class="step-box"><div class="step-num">Step 3</div><div class="step-text">It is compared with the job</div></div>
      <div class="step-box"><div class="step-num">Step 4</div><div class="step-text">The score and reasons are shown</div></div>
      <div class="step-box"><div class="step-num">Step 5</div><div class="step-text">A recruiter decides</div></div>
    </div>
    <p class="guard-line">The system suggests and explains. It never rejects anyone.</p>

    <h2>Ranked candidates by job</h2>
    <div id="job-tabs" class="job-tabs"></div>
    <p id="job-meta" class="note"></p>
    <table class="cand-table">
      <thead>
        <tr>
          <th style="width:70px;">Rank</th>
          <th style="width:160px;">Candidate</th>
          <th style="width:220px;">Match score</th>
          <th>Notes</th>
        </tr>
      </thead>
      <tbody id="cand-tbody"></tbody>
    </table>

    <h2>Worth a second look</h2>
    <div class="flag-grid">
      ${secondLookHtml || '<p class="note">No special flags found in this sample.</p>'}
    </div>

    <h2>Checked against answer key</h2>
    ${answerKeyHtml}

    <h2>What comes next</h2>
    <ol class="next-list">
      <li>Real resumes and recruiter ratings from the owner</li>
      <li>Tighter job requirements, including must-have skills for each role</li>
      <li>Owner decisions on data retention and hosted AI</li>
      <li>Google sign-in and per-person access</li>
      <li>Applicant feedback on the careers page (switched off until approved)</li>
    </ol>
  </div>

<script>
(function () {
  var DATA = ${safeJson};
  var tabsEl = document.getElementById("job-tabs");
  var tbodyEl = document.getElementById("cand-tbody");
  var metaEl = document.getElementById("job-meta");
  var activeJobIndex = 0;
  var expandedRank = null;

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderTabs() {
    tabsEl.innerHTML = "";
    DATA.jobTabs.forEach(function (job, idx) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "job-tab" + (idx === activeJobIndex ? " active" : "");
      btn.textContent = job.title;
      btn.addEventListener("click", function () {
        activeJobIndex = idx;
        expandedRank = null;
        renderTabs();
        renderTable();
      });
      tabsEl.appendChild(btn);
    });
  }

  function renderTable() {
    var job = DATA.jobTabs[activeJobIndex];
    if (!job) return;
    metaEl.textContent =
      (job.minExperience ? "Minimum experience requested: " + job.minExperience + " years. " : "") +
      "Click any row to open full details.";

    tbodyEl.innerHTML = "";
    job.rows.forEach(function (row) {
      var tr = document.createElement("tr");
      tr.className = "cand-row";

      var badgesHtml = row.badges
        .map(function (b) {
          return '<span class="badge ' + esc(b.tone) + '">' + esc(b.label) + "</span>";
        })
        .join("");

      tr.innerHTML =
        "<td><strong>#" + esc(row.rank) + "</strong></td>" +
        "<td><strong>" + esc(row.pseudonym) + "</strong></td>" +
        '<td><div class="score-wrap"><div class="score-bar-bg"><div class="score-bar-fill" style="width:' +
        Math.max(0, Math.min(100, row.score)) + '%"></div></div><span class="score-val">' +
        esc(row.score.toFixed(1)) + "</span></div></td>" +
        '<td><div class="badges">' + badgesHtml + "</div></td>";

      tr.addEventListener("click", function () {
        expandedRank = expandedRank === row.rank ? null : row.rank;
        renderTable();
      });
      tbodyEl.appendChild(tr);

      if (expandedRank === row.rank) {
        var dtr = document.createElement("tr");
        dtr.className = "detail-row";
        var mustHtml = row.hasMustReqs
          ? "<p><strong>Found:</strong> " + (row.mustFound.length ? esc(row.mustFound.join(", ")) : "None") + "</p>" +
            "<p><strong>Missing:</strong> " + (row.mustMissing.length ? esc(row.mustMissing.join(", ")) : "None") + "</p>"
          : "<p>This job has no must-have skills listed yet.</p>";

        var niceHtml = row.niceFound.length ? esc(row.niceFound.join(", ")) : "None";
        var expText =
          row.expYears !== null && row.expYears !== undefined
            ? esc(row.expYears) + " years (" + esc(row.expSource) + ")"
            : "Not stated";

        var concernsHtml = row.concerns.length
          ? "<ul>" + row.concerns.map(function (c) { return "<li>" + esc(c) + "</li>"; }).join("") + "</ul>"
          : "<p>None</p>";

        var learningHtml = row.learningSkills.length
          ? "<p>" + esc(row.learningSkills.join(", ")) + "</p>"
          : "<p>None</p>";

        dtr.innerHTML =
          '<td colspan="4"><div class="detail-grid">' +
          '<div class="detail-block"><h4>Must-have skills</h4>' + mustHtml + "</div>" +
          '<div class="detail-block"><h4>Nice-to-have skills found</h4><p>' + niceHtml + "</p>" +
          '<h4 style="margin-top:10px;">Years of experience</h4><p>' + expText + "</p></div>" +
          '<div class="detail-block"><h4>Concerns</h4>' + concernsHtml + "</div>" +
          '<div class="detail-block"><h4>Learning section only (not counted)</h4>' + learningHtml + "</div>" +
          "</div></td>";

        tbodyEl.appendChild(dtr);
      }
    });
  }

  renderTabs();
  renderTable();
})();
</script>
</body>
</html>
`;
}

function parseArgs(argv) {
  let realLocal = false;
  let runName = "run-1";
  let dbPath = null;
  let outPath = null;
  let labelsPath = null;
  let splitPath = null;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--real-local") realLocal = true;
    else if (a.startsWith("--run-name=")) runName = a.slice(11);
    else if (a === "--run-name" && i + 1 < argv.length) runName = argv[++i];
    else if (a.startsWith("--db=")) dbPath = a.slice(5);
    else if (a === "--db" && i + 1 < argv.length) dbPath = argv[++i];
    else if (a.startsWith("--out=")) outPath = a.slice(6);
    else if (a === "--out" && i + 1 < argv.length) outPath = argv[++i];
    else if (a.startsWith("--labels=")) labelsPath = a.slice(9);
    else if (a === "--labels" && i + 1 < argv.length) labelsPath = argv[++i];
    else if (a.startsWith("--split=")) splitPath = a.slice(8);
    else if (a === "--split" && i + 1 < argv.length) splitPath = argv[++i];
  }
  return { realLocal, runName, dbPath, outPath, labelsPath, splitPath };
}

function runDemoCli(options = {}) {
  const logger = options.logger || console;
  const realLocal = Boolean(options.realLocal);
  const runName = (options.runName || "run-1").replace(/[^a-zA-Z0-9._-]+/g, "-");

  const defaultDb = realLocal
    ? path.join(REAL_ROOT, "talent-real.db")
    : path.join(REHEARSAL_ROOT, "synthetic35", "talent.db");
  const defaultOut = realLocal
    ? path.join(REAL_ROOT, runName, "demo.html")
    : path.join(REHEARSAL_ROOT, "synthetic35", "demo", "demo.html");
  const defaultLabels = realLocal
    ? path.join(REAL_ROOT, runName, "labels.csv")
    : path.join(REHEARSAL_ROOT, "synthetic35", "labels.csv");
  const defaultSplit = realLocal
    ? path.join(REAL_ROOT, runName, "split.json")
    : path.join(REHEARSAL_ROOT, "synthetic35", "split.json");

  const dbPath = path.resolve(options.dbPath || defaultDb);
  const outPath = path.resolve(options.outPath || defaultOut);
  const labelsPath = path.resolve(options.labelsPath || defaultLabels);
  const splitPath = path.resolve(options.splitPath || defaultSplit);

  if (realLocal) {
    if (dbPath === PROD_DB_PATH) {
      const msg = `Refused: production database "${dbPath}" is never allowed.`;
      logger.error(msg);
      return { ok: false, error: msg };
    }
    if (!isInsideRealDir(dbPath)) {
      const msg = `Refused: with --real-local, database path "${dbPath}" must be inside data/real/.`;
      logger.error(msg);
      return { ok: false, error: msg };
    }
    if (!isInsideRealDir(outPath)) {
      const msg = `Refused: with --real-local, output path "${outPath}" must be inside data/real/<run-name>/.`;
      logger.error(msg);
      return { ok: false, error: msg };
    }
  } else if (!isInsideRehearsalDir(dbPath)) {
    const msg = `Refused: database path "${dbPath}" must be inside data/rehearsal/.`;
    logger.error(msg);
    return { ok: false, error: msg };
  }

  if (!fs.existsSync(dbPath)) {
    const msg = `Error: database file not found at "${dbPath}".`;
    logger.error(msg);
    return { ok: false, error: msg };
  }

  const payload = buildDemoPayload({ dbPath, labelsPath, splitPath });
  const html = renderDemoHtml(payload, { realLocal });

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, html, "utf8");
  logger.log(`Wrote demo report to ${outPath}`);
  return { ok: true, outPath, payload };
}

if (require.main === module) {
  const opts = parseArgs(process.argv.slice(2));
  const res = runDemoCli(opts);
  if (!res.ok) {
    process.exit(1);
  }
}

module.exports = {
  isInsideRehearsalDir,
  isInsideRealDir,
  buildDemoPayload,
  renderDemoHtml,
  runDemoCli,
};
