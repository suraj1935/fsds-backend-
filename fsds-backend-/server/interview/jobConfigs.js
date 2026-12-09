// Interview set-up per role. The engine reads this to decide what to ask.
// A role is matched by words in the opening title (the owner can rename an opening, so ids are not used).
// 4 core questions plus at most 2 follow-ups keeps the whole conversation to 6 questions or fewer.

const LIMITS = { followupsTotal: 2, followupsPerTopic: 1, maxQuestions: 6 };

const BACKGROUND = "Could you tell me about your background: your current role, what you mainly do there, and how many years of experience you have that are relevant to this role?";
const PROJECT = "Think of one significant project you worked on recently. What was the problem, and what exactly did you personally build, develop or manage?";
const AVAILABILITY = "Last one: what is your notice period and how soon could you join? Do you prefer onsite, hybrid or remote work?";

const ROLES = [
  {
    key: "sf-architect",
    match: /architect/i,
    title: "Salesforce Architect",
    technical: "Describe a Salesforce architecture you designed or implemented. Which clouds, which integrations, and what decisions did you make yourself?",
    probes: [
      "Which integration pattern did you choose, and how did you handle API failures and data synchronisation?",
      "What was the approximate data volume, and how did you handle governor limits and performance?",
      "How did you set up security: roles, sharing rules and field-level security?",
    ],
    topics: ["architecture decisions", "integration patterns", "data modelling", "security model", "governor limits", "team leadership"],
  },
  {
    key: "sailpoint",
    match: /sail\s?point|identityiq|identitynow/i,
    title: "SailPoint Developer",
    technical: "Which SailPoint products have you worked with, IdentityIQ or Identity Security Cloud, and describe an implementation or enhancement you contributed to.",
    probes: [
      "What was your exact responsibility during application onboarding, and which connectors did you use?",
      "Did you write custom rules or workflows yourself, or modify an existing implementation?",
      "How did you troubleshoot a provisioning or aggregation failure, and what was the scale of the environment?",
    ],
    topics: ["application onboarding", "connectors", "provisioning", "custom rules and workflows", "access certifications", "troubleshooting"],
  },
  {
    key: "data-scientist",
    match: /data\s?scien/i,
    title: "Data Scientist",
    technical: "Tell me about a machine learning or forecasting project you built with Python and SQL. What was the problem and which models did you try?",
    probes: [
      "Which algorithms did you compare, which metrics did you use, and how did you decide on the final model?",
      "How did you handle class imbalance or seasonality, and how did you check results on unseen data?",
      "Did you personally train and tune the model, or mainly prepare data and reports? How was it deployed or monitored?",
    ],
    topics: ["model training", "evaluation metrics", "demand forecasting", "fraud detection", "predictive modelling", "deployment"],
  },
  {
    key: "vlocity",
    match: /vlocity|omnistudio|industries/i,
    title: "Salesforce Vlocity Developer",
    technical: "Which OmniStudio components have you built: DataRaptors, Integration Procedures, OmniScripts or FlexCards? Describe one you developed yourself.",
    probes: [
      "What was the business requirement behind it, and did you develop it independently?",
      "How did you handle complex conditional logic, and which DataRaptor types did you use?",
      "What performance issues did you run into, and how did you fix them?",
    ],
    topics: ["DataRaptors", "Integration Procedures", "OmniScripts", "FlexCards", "performance", "code review and guidance"],
  },
  {
    key: "pardot",
    match: /pardot|account engagement|mcae/i,
    title: "Lead Salesforce Developer with Pardot",
    technical: "Which Salesforce clouds have you developed on, and how have you worked with Pardot, also called Account Engagement? Give one example you built.",
    probes: [
      "What was the business use case for your Apex or Lightning Web Component work, and how did you handle governor limits?",
      "How did you configure prospect-to-lead synchronisation, automation rules or engagement programs?",
      "What was your role in the overall solution, and did you lead the technical delivery?",
    ],
    topics: ["Apex", "Lightning Web Components", "Pardot automation", "CRM integration", "prospect sync", "technical leadership"],
  },
  {
    key: "marketing-cloud",
    match: /marketing\s?cloud|\bmcp\b|personali[sz]ation/i,
    title: "Salesforce Marketing Cloud Lead",
    technical: "Describe an end-to-end customer journey you personally built in Marketing Cloud, using Journey Builder, Automation Studio, AMPscript or Personalization.",
    probes: [
      "How did you configure the entry source and the decision splits, and where did you use AMPscript?",
      "What personalization use case did you implement, and what was your part in the architecture?",
      "How did you measure and improve the journey's performance, and did you lead a team?",
    ],
    topics: ["Journey Builder", "Automation Studio", "AMPscript", "Marketing Cloud Personalization", "data and segmentation", "team leadership"],
  },
];

const GENERAL = {
  key: "general",
  title: "General profile",
  technical: "What kind of work do you do best? Tell me about the main tools or technologies you use and one thing you built with them.",
  probes: [
    "Which specific parts did you personally build or configure, and how did you decide on the approach?",
    "What was the hardest problem you hit, and how did you solve it?",
  ],
  topics: ["tools and technologies", "individual contribution", "problem solving"],
};

const list = (a) => (a.length <= 1 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]);

// Questions built from the opening itself (its listed skills), so every opening in the careers portal gets its own questions,
// including openings added later that none of the presets above know.
function fromOpening(opening) {
  const skills = ((opening && opening.skills) || []).map((x) => String(x).trim()).filter(Boolean).slice(0, 6);
  if (!skills.length) return null;
  const main = skills.slice(0, 3);
  return {
    technical: "This role works with " + list(main) + ". Which of these have you used in real projects, and what is one thing you built or configured with them yourself?",
    probes: [
      "How did you use " + main[0] + " in that work, and which decisions were yours?",
      main[1] ? "Where did " + main[1] + " fit in, and what went wrong or took the most effort?" : "What was the hardest problem you hit, and how did you solve it?",
      "If you have not used one of these tools, which one, and what is the closest thing you have done?",
    ],
    topics: skills,
  };
}

function configFor(roleTitle, opening) {
  const hay = [roleTitle, opening && opening.title].filter(Boolean).join(" ");
  const hit = ROLES.find((r) => r.match.test(hay));
  const own = fromOpening(opening);
  let base;
  if (hit) {
    // Keep the preset question for known roles, and add the opening's own skills as extra probes and topics.
    base = own ? { ...hit, probes: [...hit.probes, own.probes[2]], topics: [...new Set([...own.topics, ...hit.topics])] } : hit;
  } else if (own) {
    base = { key: "opening", title: (opening && opening.title) || "Role", ...own };
  } else {
    base = GENERAL;
  }
  return { ...base, limits: LIMITS, roleTitle: String(roleTitle || "").trim(), skills: (opening && opening.skills) || [] };
}

// The four core questions, in order. "tech" is role specific.
function coreSteps(cfg) {
  return [
    { id: "background", kind: "core", stage: "context", text: BACKGROUND },
    { id: "technical", kind: "core", stage: "technical", text: cfg.technical },
    { id: "project", kind: "core", stage: "project", text: PROJECT },
    { id: "availability", kind: "core", stage: "wrap-up", text: AVAILABILITY },
  ];
}

module.exports = { ROLES, GENERAL, LIMITS, configFor, coreSteps };
