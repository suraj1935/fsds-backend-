#!/usr/bin/env node
"use strict";

// Fit check: runs six made-up cases through the same AI fit prompt the admin panel uses and prints the rules score
// next to the AI score, so the gap is easy to see after any prompt change. Only made-up text is sent. No key is printed.
//   node --env-file=.env scripts/talent-ai-fit-check.js
//   node --env-file=.env scripts/talent-ai-fit-check.js --model=nvidia/nemotron-3.5-bolt-e4b --runs=3
// Rules scores here use only these three made-up candidates for the wording part, so they can differ a little
// from the admin panel, which compares against everyone uploaded.

const { createLlmClient } = require("../server/talent/ai/client");
const { buildFitMessages, parseFitReply, guardFitOpinion } = require("../server/talent/ai/fit");
const { fieldExperience } = require("../server/talent/matching/fieldExperience");
const { redactResumeText } = require("../server/talent/ai/redact");
const { extractCandidateProfile, parseResumeSections } = require("../server/talent/extraction/profileExtractor");
const { rankCandidatesForJob } = require("../server/talent/matching/candidateMatcher");

const DEFAULT_MODEL = "nvidia/nemotron-3.5-bolt-e4b";
const MAX_GAP = 15;

const RESUMES = {
  ananya: "Ananya Krishnamurthy\n\nSalesforce Vlocity Lead Developer\n\nBengaluru, India | ananya.krishnamurthy@example.com | +91 97312 84605\n\nProfessional Summary\n\nSalesforce Vlocity developer with 6 years of experience in Salesforce and Vlocity implementations for telecommunications and insurance clients. Led a team of 4 developers on a quote-to-order programme. Strong in OmniScripts, Integration Procedures, DataRaptors and FlexCards, with solid Apex and Lightning Web Components skills. Comfortable gathering requirements, supporting user acceptance testing and training end users.\n\nTechnical Skills\n\n-   Salesforce: Salesforce, Apex, SOQL, SOSL, Lightning Web Components, Visualforce, Flows, Triggers, Batch Apex\n\n-   Vlocity and OmniStudio: Vlocity, OmniStudio, OmniScripts, Integration Procedures, DataRaptors, FlexCards, Vlocity CPQ, Product Catalog, Order Management\n\n-   Integration: REST API, SOAP API, JSON, XML, Postman, MuleSoft basics\n\n-   Tools: Git, Jenkins, Salesforce DX, VS Code, Jira, Vlocity Build Tool\n\n-   Domains: Telecommunications, Insurance\n\nProfessional Experience\n\nLead Salesforce Vlocity Developer | Northbridge Digital Services, Bengaluru | March 2023 to Present\n\n-   Lead a team of 4 developers delivering a Vlocity quote-to-order solution for a telecommunications client.\n\n-   Design and build OmniScripts, Integration Procedures and FlexCards for plan selection, address check and order capture.\n\n-   Configure the Vlocity product catalog, pricing and order management, and write Apex for custom order logic.\n\n-   Run functional testing, support user acceptance testing and train 25 support agents on the new screens.\n\n-   Monitor performance, troubleshoot production issues and document fixes for the team.\n\nSalesforce Vlocity Developer | Meridian Tech Solutions, Hyderabad | June 2021 to February 2023\n\n-   Built Vlocity OmniScripts and DataRaptors for an insurance client, covering policy quotes and claims intake.\n\n-   Created Integration Procedures that called external REST API and SOAP API services for customer and policy data.\n\n-   Developed Lightning Web Components and Apex classes to extend standard Salesforce objects.\n\n-   Worked with business analysts to turn requirements into functional and technical specifications.\n\nSalesforce Developer | Crestline Infosystems, Chennai | July 2020 to May 2021\n\n-   Wrote Apex triggers, batch jobs and Flows for a sales and service implementation.\n\n-   Built Visualforce pages and reports, and handled data loads using Data Loader.\n\nEducation\n\nB.E. in Computer Science, Anna University, Chennai, 2020\n\nCertifications\n\nSalesforce Platform Developer I\n\nSalesforce OmniStudio Developer",
  vikram: "Vikram Narayanan\n\nLead Salesforce Developer\n\nBengaluru, India | vikram.narayanan@example.com | +91 98860 41572\n\nProfessional Summary\n\nSalesforce developer with 7 years of experience across Sales Cloud, Service Cloud and Experience Cloud, and 5 years of hands-on work in Pardot (Marketing Cloud Account Engagement). Led a team of 5 developers on a lead-to-revenue programme that connected Pardot with Sales Cloud. Strong in Apex, Lightning Web Components and REST API integrations. Clear communicator who works well with marketing, sales and client teams.\n\nTechnical Skills\n\n-   Salesforce: Salesforce, Sales Cloud, Service Cloud, Experience Cloud, Apex, SOQL, Triggers, Batch Apex, Lightning Web Components, Visualforce, Flows\n\n-   Marketing: Pardot, MCAE, Marketing Cloud Account Engagement, engagement studio, lead scoring and grading, email templates, forms, dynamic content, Salesforce Marketing Cloud basics\n\n-   Integration: REST API, SOAP API, JSON, Postman, Salesforce Connect\n\n-   Tools: Git, Salesforce DX, Jenkins, VS Code, Jira\n\n-   Languages: JavaScript, HTML, CSS\n\nProfessional Experience\n\nLead Salesforce Developer | Brightwave Technologies, Bengaluru | April 2022 to Present\n\n-   Lead a team of 5 developers delivering Sales Cloud, Service Cloud and Pardot work for a software client.\n\n-   Own the Pardot (MCAE) setup, including connector sync with Sales Cloud, lead scoring and grading, and engagement studio programs.\n\n-   Build Apex classes, triggers and Lightning Web Components for custom lead routing and case handling.\n\n-   Create REST API integrations that pass web form and event data into Salesforce.\n\n-   Run code reviews, release planning and client demos every two weeks.\n\nSenior Salesforce Developer | Orchid Digital Labs, Pune | June 2019 to March 2022\n\n-   Built Experience Cloud sites for customer and partner portals, with custom Lightning Web Components.\n\n-   Managed Pardot campaigns, forms, landing pages and dynamic content for three B2B clients.\n\n-   Wrote Apex batch jobs and Flows to keep Pardot prospects and Salesforce leads in sync.\n\n-   Gathered requirements from marketing teams and turned them into technical specifications.\n\nSalesforce Developer | Kestrel Solutions, Chennai | August 2018 to May 2019\n\n-   Customised Sales Cloud and Service Cloud with Apex triggers, validation rules and Visualforce pages.\n\n-   Supported user acceptance testing and trained sales teams on new features.\n\nEducation\n\nB.Tech in Information Technology, SRM Institute of Science and Technology, Chennai, 2018\n\nCertifications\n\nSalesforce Platform Developer I\n\nSalesforce Certified Marketing Cloud Account Engagement Specialist",
  rohan: "Rohan Mehta\n\nData Analyst\n\nPune, India | rohan.mehta@example.com | +91 98450 11873\n\nProfessional Summary\n\nData analyst with 3 years of experience building dashboards and reports for retail teams. Comfortable with Python, SQL and Excel. Works with business teams to answer questions with data.\n\nTechnical Skills\n\n-   Languages: Python, SQL\n\n-   Tools: Excel, Tableau, Git, Jira\n\nProfessional Experience\n\nData Analyst | Greenfield Retail, Pune | June 2023 to Present\n\n-   Build weekly sales dashboards in Tableau for store managers.\n\n-   Write SQL queries and Python scripts to clean and summarise sales data.\n\nJunior Analyst | Apex Analytics, Pune | July 2022 to May 2023\n\n-   Prepared monthly reports in Excel and supported ad hoc data requests.\n\nEducation\n\nB.Sc. in Statistics, Savitribai Phule Pune University, 2022",
};

const JOBS = {
  vlocity: { id: "job-vlocity", title: "Salesforce Vlocity Developer / Lead Developer", mandatorySkills: ["Salesforce", "Salesforce Vlocity", "OmniScript", "Integration Procedures"], preferredSkills: ["Salesforce OmniStudio", "DataRaptor"], experienceSkills: ["Salesforce Vlocity"], minimumExperience: 5, confirmed: true, status: "open" },
  pardot: { id: "job-pardot", title: "Lead Salesforce Developer with Pardot", mandatorySkills: ["Salesforce", "Salesforce Pardot", "Apex", "Sales Cloud", "Service Cloud", "Experience Cloud"], preferredSkills: ["REST API"], experienceSkills: ["Salesforce Pardot"], minimumExperience: 4, confirmed: true, status: "open" },
};

const CASES = [
  ["ananya", "vlocity"], ["vikram", "pardot"],
  ["ananya", "pardot"], ["vikram", "vlocity"],
  ["rohan", "vlocity"], ["rohan", "pardot"],
];

function ruleSkillSet(who) {
  return new Set(extractCandidateProfile(RESUMES[who]).skills.map((x) => String(x.skill).toLowerCase()));
}

function rulesScores() {
  const candidates = [];
  const candidateSkillsMap = new Map();
  const candidateProfilesMap = new Map();
  const resumeSectionsMap = new Map();
  for (const [id, text] of Object.entries(RESUMES)) {
    const profile = extractCandidateProfile(text);
    candidates.push({ id, name: "Candidate " + id, experienceYears: profile.experience, erasedAt: null });
    candidateSkillsMap.set(id, profile.skills.map((s) => ({ skill: s.skill, levelOfEvidence: s.levelOfEvidence || "mentioned", sourceLocation: s.sourceLocation || "Skills" })));
    candidateProfilesMap.set(id, profile);
    resumeSectionsMap.set(id, parseResumeSections(text));
  }
  const out = {};
  for (const [jobKey, job] of Object.entries(JOBS)) {
    const ranked = rankCandidatesForJob({ candidates, candidateSkillsMap, candidateProfilesMap, resumeSectionsMap, jobRequirement: job });
    for (const r of ranked) out[r.candidateId + "-" + jobKey] = r.overallScore;
  }
  return out;
}

let rulesNow = {};

async function aiScore(client, model, who, jobKey) {
  const job = JOBS[jobKey];
  const profile = extractCandidateProfile(RESUMES[who]);
  const fe = fieldExperience(profile, job.experienceSkills);
  const messages = buildFitMessages(redactResumeText(RESUMES[who]), job, undefined, { totalYears: profile.experience, fieldSkills: job.experienceSkills, fieldYears: fe.years });
  const extra = /nemotron/i.test(model) ? { chat_template_kwargs: { enable_thinking: false } } : null;
  const r = await client.chatCompletions({ model, messages, maxTokens: 1500, extraBody: extra });
  const op = parseFitReply(r.content);
  if (!op) throw new Error("answer could not be read");
  // Same guard the admin panel applies: skills fit from the rules, overall never above the rules score.
  return guardFitOpinion(op, job, ruleSkillSet(who), rulesNow[who + "-" + jobKey]);
}

async function main(env, argv, fetchImpl = globalThis.fetch, log = console.log) {
  const baseUrl = env.TALENT_LLM_BASE_URL || env.LLM_BASE_URL;
  const apiKey = String(env.LLM_API_KEY || env.TALENT_LLM_API_KEY || "").trim().replace(/^["']|["']$/g, "");
  if (!baseUrl || !apiKey) { log("Missing LLM_BASE_URL or key in .env"); return 1; }
  const marg = argv.find((a) => a.startsWith("--model="));
  const model = marg ? marg.slice(8) : DEFAULT_MODEL;
  const rarg = argv.find((a) => a.startsWith("--runs="));
  const runs = Math.max(1, Math.min(5, rarg ? Number(rarg.slice(7)) || 1 : 2));
  log("Model: " + model + ", runs per case: " + runs);
  const client = createLlmClient({ baseUrl, apiKey, timeoutMs: 120000, maxRetries: 0, fetchImpl });
  const rules = rulesScores();
  rulesNow = rules;
  const rows = [];
  for (const [who, jobKey] of CASES) {
    const key = who + "-" + jobKey;
    const ai = [];
    let err = "";
    for (let i = 0; i < runs; i++) {
      try { ai.push((await aiScore(client, model, who, jobKey)).overall); } catch (e) { err = String(e.message || e).slice(0, 100); }
    }
    const avg = ai.length ? ai.reduce((a, b) => a + b, 0) / ai.length : null;
    rows.push({ key, rules: rules[key], ai, avg, err });
  }
  log("");
  log("Case               Rules   AI (each run)      AI avg   Gap");
  for (const r of rows) {
    const gap = r.avg === null ? null : Math.round((r.avg - r.rules) * 10) / 10;
    r.gap = gap;
    log(r.key.padEnd(18) + String(r.rules).padEnd(8) + (r.ai.join(", ") || "none").padEnd(19) + (r.avg === null ? "-" : r.avg.toFixed(1)).padEnd(9) + (gap === null ? "failed: " + r.err : (gap > 0 ? "+" : "") + gap));
  }
  const ok = rows.every((r) => r.gap !== null);
  const worst = ok ? Math.max(...rows.map((r) => Math.abs(r.gap))) : null;
  log("");
  log("Largest gap: " + (worst === null ? "unknown" : worst + " points (target " + MAX_GAP + " or less)"));
  log("Average gap: " + (ok ? (rows.reduce((t, r) => t + Math.abs(r.gap), 0) / rows.length).toFixed(1) + " points" : "unknown"));
  log("AI too generous (gap above +" + MAX_GAP + "): " + (rows.filter((r) => r.gap !== null && r.gap > MAX_GAP).map((r) => r.key).join(", ") || "none"));
  log("AI too strict (gap below -" + MAX_GAP + "): " + (rows.filter((r) => r.gap !== null && r.gap < -MAX_GAP).map((r) => r.key).join(", ") || "none"));
  // Order check: for each job, every pair of candidates the rules separate by 10 or more must be in the same order for the AI.
  let pairs = 0;
  let agree = 0;
  for (const jobKey of Object.keys(JOBS)) {
    const list = rows.filter((r) => r.key.endsWith("-" + jobKey) && r.avg !== null);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (Math.abs(list[i].rules - list[j].rules) < 10) continue;
        pairs++;
        if ((list[i].rules > list[j].rules) === (list[i].avg > list[j].avg) && list[i].avg !== list[j].avg) agree++;
      }
    }
  }
  log("Order agreement (same candidate ahead, for pairs the rules separate by 10 or more): " + agree + " of " + pairs);
  log("Verdict: " + (ok && worst <= MAX_GAP && agree === pairs ? "GOOD, the AI is close to the rules and puts candidates in the same order" : "not yet, see the lines above"));
  return 0;
}

module.exports = { main, rulesScores, CASES, JOBS, RESUMES };

if (require.main === module) {
  main(process.env, process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error("failed: " + String(e.message || e).slice(0, 200)); process.exit(1); });
}
