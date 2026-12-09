// Loads the two editable files in /data that drive the widget:
//   resources.json     the Resources menu (and, from the same file, the values the server accepts)
//   conversation.json  the wording of the greeting
// The widget and the server read the same menu, so they cannot disagree.
const fs = require("fs");
const path = require("path");

const DEFAULT_CONVERSATION = {
  typingMs: 600,
  askName: "Hey there! 👋 May I know your name?",
  nameHint: "Your name",
  afterName: "Hey {name}, how can I help you today? I can help you with jobs, resources and projects.",
  askQuestionLabel: "Ask a question",
  askQuestionPrompt: "Sure, what would you like to know?",
  askAnotherLabel: "Ask another question",
  backToMenuLabel: "Back to menu",
  noAnswer: "I don't have that in front of me. Our team can help, so pick one of the options below and leave your details.",
  menuAgain: "What else can I help you with?",
  introJobs: "Great, let's get you in front of the right team, {name}. A few quick questions.",
  introResources: "Sure thing, {name}. Let's find you the right people.",
  introProjects: "Love it, {name}. Tell me a bit about what you have in mind.",
  askRole: "What kind of role are you looking for? For example Data Analyst or Cloud Engineer.",
  askProject: "What do you want built or solved? A sentence or two is plenty.",
  askContact: "What's the best phone number or email to reach you on?",
  askResume: "Last step: please attach your resume (PDF, DOC or DOCX, up to 5 MB).",
  askFiles: "Got a brief or any document to share? Attach it, or just skip.",
  ackChoice: "Got it, {answer}.",
  acks: "Got it.|Thanks, {name}.|Perfect.|Noted.",
  recapIntro: "Here is what I have, {name}. Does it look right?",
  recapSend: "Yes, send it",
  recapRestart: "Start over",
  skipLabel: "Skip",
  thanks: "Thank you, {name}! 🎉 We have your details and the team will reach out on {contact} soon.",
};

function fail(file, msg) { throw new Error(`data/${file}: ${msg}`); }

// Every branch needs a label and an "ask" question plus "choices". Every end point needs a label and a value.
function validateChoices(list, where, leaves, depth = 0) {
  if (!Array.isArray(list) || !list.length) fail("resources.json", `${where} needs a non-empty "choices" list`);
  if (depth > 6) fail("resources.json", `${where} is nested too deep`);
  for (const n of list) {
    if (!n || typeof n.label !== "string" || !n.label.trim() || n.label.length > 80) fail("resources.json", `${where}: every item needs a "label" (up to 80 characters)`);
    const here = `${where} > ${n.label}`;
    if (n.choices !== undefined) {
      if (typeof n.ask !== "string" || !n.ask.trim()) fail("resources.json", `${here} has "choices" but no "ask" question`);
      validateChoices(n.choices, here, leaves, depth + 1);
    } else {
      if (typeof n.value !== "string" || !n.value.trim() || n.value.length > 120) fail("resources.json", `${here} needs a "value" (up to 120 characters)`);
      if (leaves.has(n.value)) fail("resources.json", `${here}: the value "${n.value}" is used twice`);
      leaves.add(n.value);
    }
  }
}

function loadContent(dataDir) {
  let resources;
  try {
    resources = JSON.parse(fs.readFileSync(path.join(dataDir, "resources.json"), "utf8"));
  } catch (e) {
    fail("resources.json", "cannot be read: " + e.message);
  }
  if (typeof resources.ask !== "string" || !resources.ask.trim()) fail("resources.json", 'top level needs an "ask" question');
  const resourceValues = new Set();
  validateChoices(resources.choices, "Resources", resourceValues);

  let conversation = { ...DEFAULT_CONVERSATION };
  try {
    const c = JSON.parse(fs.readFileSync(path.join(dataDir, "conversation.json"), "utf8"));
    for (const k of Object.keys(DEFAULT_CONVERSATION)) {
      if (typeof DEFAULT_CONVERSATION[k] === "number") {
        if (Number.isFinite(c[k]) && c[k] >= 0 && c[k] <= 5000) conversation[k] = c[k];
      } else if (typeof c[k] === "string" && c[k].trim() && c[k].length <= 300) {
        conversation[k] = c[k];
      }
    }
  } catch (e) {
    console.warn("[content] data/conversation.json not used, built-in wording applies:", e.message);
  }
  return { resources, resourceValues, conversation };
}

module.exports = { loadContent, DEFAULT_CONVERSATION };
