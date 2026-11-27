#!/usr/bin/env node
"use strict";

// Checks the Talent AI end to end with a made-up resume: does the key work, does the model answer in the right
// format, and does it find the skills it should. It uses the same prompt, client and filter as the admin panel.
// Only made-up text is sent. Run: node --env-file=.env scripts/talent-ai-check.js

const { createLlmClient } = require("../server/talent/ai/client");
const { buildExtractionMessages } = require("../server/talent/ai/prompt");
const { validateAndFilterReply } = require("../server/talent/ai/schema");

const RESUME = [
  "Ananya Krishnamurthy",
  "Salesforce Vlocity Lead Developer",
  "Summary: 6 years of experience in Salesforce and Vlocity implementations for telecommunications and insurance clients.",
  "Technical Skills: Salesforce, Apex, Lightning Web Components, Vlocity, OmniStudio, OmniScripts, Integration Procedures, DataRaptors, FlexCards, Vlocity CPQ, REST API, SOAP API, Git, Jenkins, Jira.",
  "Lead Salesforce Vlocity Developer, Northbridge Digital Services, March 2023 to Present.",
  "Lead a team of 4 developers delivering a Vlocity quote-to-order solution for a telecommunications client.",
  "Design and build OmniScripts, Integration Procedures and FlexCards for plan selection, address check and order capture.",
  "Write Apex for custom order logic.",
  "Salesforce Vlocity Developer, Meridian Tech Solutions, June 2021 to February 2023.",
  "Created Integration Procedures that called external REST API services for customer and policy data.",
  "Developed Lightning Web Components and Apex classes to extend standard Salesforce objects.",
  "Salesforce Developer, Crestline Infosystems, July 2020 to May 2021.",
  "Wrote Apex triggers and batch jobs for a sales and service implementation.",
].join("\n");

// What a correct reader should find. Names are the skill names in the taxonomy.
const EXPECTED = ["Salesforce", "Salesforce Vlocity", "Salesforce OmniStudio", "OmniScript", "Apex", "Lightning Web Components", "REST API", "Git"];
const SHOULD_NOT = ["Python", "Java", "AWS", "SQL", "Machine Learning"];

async function run({ baseUrl, apiKey, model, fetchImpl, log = console.log }) {
  if (!baseUrl || !apiKey || !model) {
    log("Missing settings. Needs LLM_BASE_URL, LLM_MODEL and a key (TALENT_LLM_API_KEY or LLM_API_KEY).");
    return { ok: false };
  }
  log(`Model: ${model}`);
  log(`Key:   length ${apiKey.length}, ends with ${apiKey.slice(-4)}`);
  const client = createLlmClient({ baseUrl, apiKey, timeoutMs: 120000, maxRetries: 1, fetchImpl });
  let resp;
  const t0 = Date.now();
  try {
    resp = await client.chatCompletions({
      model,
      messages: buildExtractionMessages(RESUME),
      maxTokens: 4000,
      extraBody: { chat_template_kwargs: { enable_thinking: false } },
    });
  } catch (err) {
    log(`1. Call to the model: FAILED (${String(err.message).slice(0, 200)})`);
    return { ok: false };
  }
  log(`1. Call to the model: OK (${((Date.now() - t0) / 1000).toFixed(1)} s)`);

  const parsed = validateAndFilterReply(resp.content, RESUME);
  log(`2. Answer is valid JSON in the right shape: ${parsed.validJson && parsed.validSchema ? "YES" : "NO " + (parsed.errors || []).join("; ")}`);
  if (!parsed.validJson || !parsed.validSchema) {
    log("   First 300 characters of the raw answer: " + String(resp.content || "").slice(0, 300).replace(/\s+/g, " "));
    return { ok: false };
  }
  const found = (parsed.profile.skills || []).map((s) => s.skill || s.name).filter(Boolean);
  log(`3. Skills the model found and proved with a quote (${found.length}): ${found.join(", ") || "none"}`);
  log(`   Dropped because the quote was not in the resume: ${parsed.unsupportedSkills.length}`);
  log(`   Dropped because the name is not in the skill list: ${(parsed.droppedUnknownSkills || []).length}`);
  const missed = EXPECTED.filter((e) => !found.includes(e));
  const wrong = SHOULD_NOT.filter((e) => found.includes(e));
  log(`4. Expected skills missed: ${missed.length ? missed.join(", ") : "none"}`);
  log(`5. Skills that are NOT in this resume but were reported: ${wrong.length ? wrong.join(", ") : "none"}`);
  const pass = missed.length <= 1 && wrong.length === 0;
  log(pass ? "RESULT: the key works and the model reads this resume correctly." : "RESULT: the key works but the model's reading needs a look. Send this output to Claude.");
  return { ok: true, pass, found, missed, wrong };
}

module.exports = { run, RESUME, EXPECTED };

if (require.main === module) {
  const env = process.env;
  run({
    baseUrl: env.TALENT_LLM_BASE_URL || env.LLM_BASE_URL,
    apiKey: String(env.TALENT_LLM_API_KEY_CHECK || env.LLM_API_KEY || env.TALENT_LLM_API_KEY || "").trim().replace(/^["']|["']$/g, ""),
    model: env.TALENT_LLM_MODEL || env.LLM_MODEL,
  }).then((r) => process.exit(r.ok ? 0 : 1));
}
