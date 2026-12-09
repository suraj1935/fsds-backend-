window.__CHATBOT_DATA={"conversation":{"typingMs":600,"askName":"Hey there! 👋 May I know your name?","nameHint":"Your name","afterName":"Hey {name}, how can I help you today? I can help you with jobs, resources and projects.","askQuestionLabel":"Ask a question","askQuestionPrompt":"Sure, what would you like to know?","askAnotherLabel":"Ask another question","backToMenuLabel":"Back to menu","noAnswer":"I don't have that in front of me. Our team can help, so pick one of the options below and leave your details.","menuAgain":"What else can I help you with?","introJobs":"Great, let's get you in front of the right team, {name}. A few quick questions.","introResources":"Sure thing, {name}. Let's find you the right people.","introProjects":"Love it, {name}. Tell me a bit about what you have in mind.","askRole":"What kind of role are you looking for? For example Data Analyst or Cloud Engineer.","askProject":"What do you want built or solved? A sentence or two is plenty.","askContact":"What's the best phone number or email to reach you on?","askResume":"Last step: please attach your resume (PDF, DOC or DOCX, up to 5 MB).","askFiles":"Got a brief or any document to share? Attach it, or just skip.","ackChoice":"Got it, {answer}.","acks":"Got it.|Thanks, {name}.|Perfect.|Noted.","recapIntro":"Here is what I have, {name}. Does it look right?","recapSend":"Yes, send it","recapRestart":"Start over","skipLabel":"Skip","thanks":"Thank you, {name}! 🎉 We have your details and the team will reach out on {contact} soon."},"resources":{"ask":"Which area do you need a resource for?","choices":[{"label":"AI","ask":"Which one?","choices":[{"label":"AI - Developer","value":"AI - Developer"},{"label":"AI - Architect","value":"AI - Architect"}]},{"label":"CRM / ERP","ask":"CRM or ERP?","choices":[{"label":"CRM","ask":"Which CRM?","choices":[{"label":"Salesforce","ask":"Which role?","choices":[{"label":"Developer","value":"CRM - Salesforce - Developer"},{"label":"Architect","value":"CRM - Salesforce - Architect"}]}]},{"label":"ERP","ask":"Which ERP?","choices":[{"label":"SAP","ask":"Which role?","choices":[{"label":"Developer","value":"ERP - SAP - Developer"},{"label":"Architect","value":"ERP - SAP - Architect"}]},{"label":"Oracle","ask":"Which role?","choices":[{"label":"Developer","value":"ERP - Oracle - Developer"},{"label":"Architect","value":"ERP - Oracle - Architect"}]}]}]},{"label":"Cybersecurity","ask":"Which area?","choices":[{"label":"IAM (Identity & Access Management)","value":"Cybersecurity - IAM (Identity & Access Management)"}]},{"label":"Data","ask":"Which role?","choices":[{"label":"Data Architect","ask":"Which platform?","choices":[{"label":"Azure Databricks","value":"Data - Data Architect - Azure Databricks"},{"label":"Apache Kafka","value":"Data - Data Architect - Apache Kafka"},{"label":"Snowflake","value":"Data - Data Architect - Snowflake"}]},{"label":"Data Engineer","ask":"Which platform?","choices":[{"label":"Azure Databricks","value":"Data - Data Engineer - Azure Databricks"},{"label":"Apache Kafka","value":"Data - Data Engineer - Apache Kafka"},{"label":"Snowflake","value":"Data - Data Engineer - Snowflake"}]}]}]},"ask":false};
/* Input checks shared by the widget (browser) and the server (Node).
   check(kind, value) -> { ok: true, value } or { ok: false, error }
   kinds: role, query, name, contact
   These checks catch keyboard mashing, junk and one-word answers. They cannot
   judge whether a real sentence is on topic. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ChatbotValidate = factory();
})(typeof self !== "undefined" ? self : this, function () {
  var JUNK = ["test", "testing", "hello", "hi", "hey", "asdf", "qwerty", "xyz", "abc", "abcd", "none", "na", "nothing",
    "ok", "okay", "hmm", "lol", "sample", "demo", "dummy", "random", "something", "anything", "xxx", "aaa", "bbb"];
  // Too vague on their own. The person has to say what they actually want.
  var GENERIC = ["job", "jobs", "work", "any", "any job", "help", "enquiry", "inquiry", "query", "project", "projects",
    "resource", "resources", "info", "information", "details", "need help", "want job", "need job", "looking for job",
    "looking for jobs", "i need help", "contact", "other"];
  var NAME_JUNK = ["name", "user", "admin", "test", "asdf", "abc", "xyz", "na", "none", "me", "my name"];

  // Real job-world abbreviations that have no vowels. Anything else short and vowel-less (like "lgt") is rejected.
  var ACRONYMS = ["sql", "nlp", "php", "css", "crm", "cnc", "hrm", "hr", "qc", "ml", "sdk", "mvc", "cdn", "dns", "tcp", "vpn",
    "gcp", "pmp", "xml", "svn", "etl", "dbt", "npm", "jsp", "tpm", "cms", "hrbp", "sdlc", "ccna", "ccnp", "rdbms", "bpm", "pl", "bi", "c", "r", "d", "bdm", "bde", "cfa", "cpa", "cs", "dba"];

  var ALPHA = "abcdefghijklmnopqrstuvwxyz";
  var SEQS = [ALPHA, ALPHA.split("").reverse().join("")];
  ["qwertyuiop", "asdfghjkl", "zxcvbnm", "1234567890"].forEach(function (r) {
    SEQS.push(r, r.split("").reverse().join(""));
  });

  function hasSeqRun(tok) {
    for (var i = 0; i + 4 <= tok.length; i++) {
      var sub = tok.substr(i, 4);
      for (var s = 0; s < SEQS.length; s++) if (SEQS[s].indexOf(sub) >= 0) return true;
    }
    return false;
  }

  // Does one word look like a real word? Words of 3 letters or fewer pass (SQL, SEO, KPI, NLP are real).
  // strictShort: for job roles and descriptions, a short word with no vowel must be a known abbreviation.
  function tokenOk(tok, strictShort) {
    if (!/^[a-z]+$/.test(tok)) return true;         // non-Latin scripts are not judged
    if (/(.)\1\1/.test(tok)) return false;           // aaa, ggg
    if (tok.length === 2 && tok[0] === tok[1]) return false; // gg, aa
    if (ACRONYMS.indexOf(tok) >= 0) return true;
    if (tok.length <= 3) return !(strictShort && !/[aeiouy]/.test(tok));
    if (tok.length > 22) return false;
    var vowels = (tok.match(/[aeiouy]/g) || []).length;
    if (!vowels) return false;
    var ratio = vowels / tok.length;
    if (ratio < 0.1 || ratio > 0.8) return false;
    if (/[^aeiouy]{6,}/.test(tok)) return false;     // six consonants in a row
    if (/(.)\1\1/.test(tok)) return false;           // aaa
    if (/(.{1,3})\1{2,}/.test(tok)) return false;    // ababab
    if (hasSeqRun(tok)) return false;                // abcd, qwer, asdf
    return true;
  }

  function words(s) { return (s.toLowerCase().match(/\p{L}+/gu) || []); }

  // Returns "" when fine, otherwise a short reason code.
  function textProblem(s, o) {
    var t = s.replace(/\s+/g, " ").trim();
    if (t.length > o.max) return "long";
    var toks = words(t);
    var letters = toks.join("").length;
    if (letters < o.minLetters || toks.length < o.minWords) return "short";
    if (letters / t.length < 0.5) return "gibberish";
    if (o.noLeadingDigits && /(^|\s)\d+(?!d(\s|$))[a-z]/i.test(t)) return "gibberish"; // allows 3D, rejects 12lgt
    var flat = toks.join(" ");
    if (JUNK.indexOf(flat) >= 0) return "junk";
    if (GENERIC.indexOf(flat) >= 0) return "generic";
    // One word on its own needs 4+ letters, unless it is a known abbreviation or has a vowel (dev, ops, pm)
    if (toks.length === 1 && letters < 4 && ACRONYMS.indexOf(toks[0]) < 0 && !/[aeiouy]/.test(toks[0])) return "gibberish";
    var real = toks.filter(function (w) { return tokenOk(w, true); }).length;
    if (real < Math.ceil(toks.length * 0.6)) return "gibberish";
    // Every word junk-like, or a lot of repeated words ("test test test")
    var distinct = {}; toks.forEach(function (w) { distinct[w] = 1; });
    if (toks.length > 2 && Object.keys(distinct).length === 1) return "junk";
    return "";
  }

  var MSG = {
    role: {
      short: "Please tell me the kind of job in a few words, for example Data Analyst or Cloud Engineer.",
      generic: "That is a bit broad. Which role or field are you looking for? For example Data Analyst or Cloud Engineer.",
      junk: "I could not read that as a job role. Which role are you looking for? For example Data Analyst or Cloud Engineer.",
      gibberish: "I could not read that as a job role. Which role are you looking for? For example Data Analyst or Cloud Engineer.",
      long: "Please keep it short, just the role or field you are looking for."
    },
    query: {
      short: "Please tell me a bit more. A sentence or two on what you need is enough.",
      generic: "That is a bit broad. Please say what exactly you need, in a sentence or two.",
      junk: "I could not understand that. Please describe what you need in a sentence or two.",
      gibberish: "I could not understand that. Please describe what you need in a sentence or two.",
      long: "That is a bit long. Please keep it under 1000 characters."
    }
  };

  function checkText(kind, value) {
    var o = kind === "role"
      ? { minLetters: 2, minWords: 1, max: 80, noLeadingDigits: true }
      : { minLetters: 10, minWords: 2, max: 1000 };
    var p = textProblem(String(value || ""), o);
    if (p) return { ok: false, error: MSG[kind][p] };
    return { ok: true, value: String(value).replace(/[ \t]+/g, " ").trim() };
  }

  function checkName(value) {
    var v = String(value || "").replace(/\s+/g, " ").trim();
    var bad = { ok: false, error: "Please enter your name, for example Priya Sharma." };
    if (v.length < 2 || v.length > 60) return bad;
    if (!/^\p{L}[\p{L} .'’-]*$/u.test(v)) return bad;
    var toks = words(v);
    if (toks.join("").length < 2) return bad;
    if (NAME_JUNK.indexOf(toks.join(" ")) >= 0) return bad;
    if (toks.length === 1 && toks[0].length <= 2 && toks[0] !== "ng") return bad;
    if (!toks.every(function (w) { return tokenOk(w); })) return bad;
    return { ok: true, value: v };
  }

  function checkContact(value) {
    var s = String(value || "").trim();
    var email = (s.match(/[^\s@,;<>]+@[^\s@,;<>]+\.[A-Za-z]{2,}/) || [""])[0];
    var rest = email ? s.replace(email, " ") : s;
    var digits = rest.replace(/[^\d+]/g, "");
    var phone = "";
    var d = digits.replace(/\D/g, "");
    if (/^\+?\d{10,15}$/.test(digits)) {
      var plus = digits.charAt(0) === "+";
      var local = d.length === 12 && d.indexOf("91") === 0 && plus ? d.slice(2) : d;
      var ok = true;
      if (/^(\d)\1+$/.test(d)) ok = false;                          // 0000000000
      if (d.length === 10 && !plus && !/^[6-9]/.test(d)) ok = false; // Indian mobiles start 6-9
      if (plus && d.length === 12 && d.indexOf("91") === 0 && !/^[6-9]/.test(local)) ok = false;
      if (/^(0123456789|1234567890)/.test(d)) ok = false;
      if (ok) phone = (plus ? "+" : "") + d;
    }
    if (!email && !phone) {
      return { ok: false, error: "Please enter a valid phone number (like 9876543210) or an email address, so the team can reach you." };
    }
    return { ok: true, value: [phone, email].filter(Boolean).join(" / "), email: email, phone: phone };
  }

  function check(kind, value) {
    if (kind === "role" || kind === "query") return checkText(kind, value);
    if (kind === "name") return checkName(value);
    if (kind === "contact") return checkContact(value);
    return { ok: true, value: String(value || "").trim() };
  }

  return { check: check, tokenOk: tokenOk };
});

;
/* Genie chatbot widget. Add to the site with:
   <script src="https://YOUR-SERVER/widget/chatbot.js" data-lead-url="https://YOUR-SERVER/api/lead" defer></script>
   The server adds validate.js in front of this file, so one script tag is enough.
*/
(function () {
  var script = document.currentScript;
  var CFG = window.__CHATBOT_CONFIG || {};
  function setting(attr, key, fallback) { return (script && script.getAttribute(attr)) || CFG[key] || fallback; }
  var LEAD_URL = setting("data-lead-url", "leadUrl", "/api/submit-lead");
  var ICON = setting("data-icon", "icon", "🧞");
  ICON = String(ICON).replace(/[<>&"']/g, "").slice(0, 8) || "🧞"; // it is placed in markup, so no tags
  var ACCENT = setting("data-color", "color", "#6d28d9");
  if (!/^#[0-9a-fA-F]{3,8}$/.test(ACCENT)) ACCENT = "#6d28d9"; // goes into CSS, so only a plain colour is allowed
  var PRIVACY_URL = setting("data-privacy-url", "privacyUrl", "");
  if (!/^https?:\/\//i.test(PRIVACY_URL)) PRIVACY_URL = "";
  var V = window.ChatbotValidate || null; // the server checks everything again, so this is only for faster feedback

  // The wording and the Resources menu come from the /data folder. The server sends them with this script.
  var DATA = window.__CHATBOT_DATA || {};
  var T = DATA.conversation || {};
  var DEF = {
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
    thanks: "Thank you, {name}! We have your details and the team will reach out on {contact} soon."
  };
  function wording(key, fallback) { return typeof T[key] === "string" && T[key] ? T[key] : (fallback !== undefined ? fallback : DEF[key]); }
  // Fill {name}, {answer}, {contact}. With no name, ", {name}" simply disappears ("Thanks, {name}." becomes "Thanks.").
  function fill(text, vars) {
    vars = vars || {};
    return String(text).replace(/(,?\s*)\{(\w+)\}/g, function (m, lead, key) {
      var v = vars[key];
      if (v === undefined || v === "") return key === "name" ? "" : m;
      return lead + v;
    });
  }
  var TYPING_MS = typeof T.typingMs === "number" ? T.typingMs : 600;
  var RES = DATA.resources && Array.isArray(DATA.resources.choices) ? DATA.resources : null;
  var ASK_URL = LEAD_URL.replace(/\/(submit-lead|lead)$/, "/ask");
  var MAX_MB = 5;

  // Each topic is a short list of questions. "field" is the name the server receives.
  var FLOWS = {
    jobs: {
      label: "Jobs",
      intro: wording("introJobs"),
      steps: [
        { field: "query", label: "Looking for", check: "role", ask: wording("askRole"), hint: "Job role or field" },
        { field: "name", label: "Name", check: "name", ask: "What is your full name?", hint: "Your full name" },
        { field: "contact", label: "Contact", check: "contact", ask: wording("askContact"), hint: "Phone number or email" },
        { field: "resume", label: "Resume", file: true, required: true, max: 1, accept: ".pdf,.doc,.docx", ask: wording("askResume") }
      ]
    },
    projects: {
      label: "Projects",
      intro: wording("introProjects"),
      steps: [
        { field: "query", label: "Project", check: "query", long: true, ask: wording("askProject"), hint: "Describe the project" },
        { field: "name", label: "Name", check: "name", ask: "What is your name?", hint: "Your full name" },
        { field: "contact", label: "Contact", check: "contact", ask: wording("askContact"), hint: "Phone number or email" },
        { field: "files", label: "Attachment", file: true, required: false, max: 3, accept: ".pdf,.doc,.docx,.txt,.png,.jpg,.jpeg,.xlsx,.csv,.pptx", ask: wording("askFiles") }
      ]
    },
    resources: {
      label: "Resources",
      intro: wording("introResources"),
      steps: [
        { field: "query", label: "Need", ask: RES ? RES.ask : "", choices: RES ? RES.choices : [] },
        { field: "name", label: "Name", check: "name", ask: "What is your name?", hint: "Your full name" },
        { field: "contact", label: "Contact", check: "contact", ask: wording("askContact"), hint: "Phone number or email" },
        { field: "files", label: "Attachment", file: true, required: false, max: 3, accept: ".pdf,.doc,.docx,.txt,.png,.jpg,.jpeg,.xlsx,.csv,.pptx", ask: wording("askFiles") }
      ]
    }
  };
  var OPTIONS = [
    { id: "jobs", label: "Jobs" },
    { id: "resources", label: "Resources" },
    { id: "projects", label: "Projects" }
  ];
  if (!RES) OPTIONS = OPTIONS.filter(function (o) { return o.id !== "resources"; });
  // "Ask a question" appears only when the server has text to answer from (data/knowledge).
  var ASK_OPTION = DATA.ask === true ? { id: "ask", label: wording("askQuestionLabel", "Ask a question") } : null;

  var host = document.createElement("div");
  host.style.cssText = "position:fixed;right:0;bottom:0;z-index:2147483000;";
  document.body.appendChild(host);
  var root = host.attachShadow({ mode: "open" });

  root.innerHTML = '<style>\
*{box-sizing:border-box;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif}\
.fab{position:fixed;right:20px;bottom:20px;width:64px;height:64px;border-radius:50%;border:0;cursor:pointer;font-size:34px;line-height:64px;text-align:center;background:#fff;box-shadow:0 6px 22px rgba(0,0,0,.25);animation:float 3s ease-in-out infinite;padding:0}\
@keyframes float{0%,100%{transform:translateY(0)}50%{transform:translateY(-7px)}}\
.tip{position:fixed;right:96px;bottom:34px;background:#fff;padding:8px 12px;border-radius:12px;font-size:13px;color:#222;box-shadow:0 4px 14px rgba(0,0,0,.18)}\
.panel{position:fixed;right:20px;bottom:96px;width:340px;max-width:calc(100vw - 24px);height:480px;max-height:calc(100vh - 120px);background:#fff;border-radius:16px;box-shadow:0 12px 40px rgba(0,0,0,.28);display:none;flex-direction:column;overflow:hidden}\
.panel.open{display:flex}\
.head{background:' + ACCENT + ';color:#fff;padding:12px 14px;display:flex;align-items:center;gap:10px}\
.head b{flex:1;font-size:15px}\
.head button{background:none;border:0;color:#fff;cursor:pointer;font-size:18px;padding:2px 6px}\
.msgs{flex:1;overflow-y:auto;padding:14px;background:#f6f6f9;display:flex;flex-direction:column;gap:8px}\
.m{max-width:85%;padding:9px 12px;border-radius:14px;font-size:14px;line-height:1.4;white-space:pre-wrap;word-wrap:break-word}\
.bot{background:#fff;color:#222;align-self:flex-start;box-shadow:0 1px 2px rgba(0,0,0,.08)}\
.me{background:' + ACCENT + ';color:#fff;align-self:flex-end}\
.err{background:#fff4f4;color:#8a1c1c;border:1px solid #f0c8c8}\
.choices{display:flex;flex-direction:column;gap:6px}\
.choices button{background:#fff;border:1.5px solid ' + ACCENT + ';color:' + ACCENT + ';padding:10px 12px;border-radius:10px;cursor:pointer;font-size:14px;text-align:left}\
.choices button:hover{background:' + ACCENT + ';color:#fff}\
.bar{display:none;gap:8px;padding:10px;border-top:1px solid #e5e5ea;background:#fff;align-items:flex-end}\
.bar.on{display:flex}\
.bar textarea{flex:1;border:1px solid #d4d4dc;border-radius:10px;padding:9px 10px;font-size:14px;outline:none;resize:none;height:44px;min-width:0}\
.bar textarea.long{height:72px}\
.bar button{border:0;background:' + ACCENT + ';color:#fff;border-radius:10px;padding:9px 12px;cursor:pointer;font-size:14px}\
.bar button:disabled{opacity:.5}\
.bar .clip{background:#eee;color:#333;display:none;flex:1;text-align:left}\
.bar.file textarea{display:none}\
.bar.file .clip{display:block}\
.files{font-size:12px;color:#555;align-self:flex-start}\
.hp{position:absolute;left:-9999px;opacity:0}\
.typing{display:flex;gap:4px;padding:12px 14px}\
.typing i{width:6px;height:6px;border-radius:50%;background:#999;animation:blink 1s infinite}\
.typing i:nth-child(2){animation-delay:.15s}\
.typing i:nth-child(3){animation-delay:.3s}\
@keyframes blink{0%,80%,100%{opacity:.25}40%{opacity:1}}\
</style>\
<div class="tip" id="tip">Hi, need help? 👋</div>\
<button class="fab" id="fab" aria-label="Open chat">' + ICON + '</button>\
<div class="panel" id="panel">\
 <div class="head"><span style="font-size:22px">' + ICON + '</span><b>Chat with us</b><button id="restart" title="Start over">↺</button><button id="close" title="Close">✕</button></div>\
 <div class="msgs" id="msgs"></div>\
 <input class="hp" id="hp" tabindex="-1" autocomplete="off" aria-hidden="true">\
 <div class="bar" id="bar"><button class="clip" id="clip" title="Attach file">📎 Attach file</button><textarea id="txt" maxlength="1000"></textarea><button id="send">Send</button><input type="file" id="file" style="display:none"></div>\
</div>';

  var $ = function (id) { return root.getElementById(id); };
  var msgs = $("msgs"), bar = $("bar"), panel = $("panel"), txt = $("txt"), fileIn = $("file"), sendBtn = $("send");

  var flow = null, stepNo = 0, data = {}, files = [], tries = 0, started = false, sending = false, fixing = false;
  var mode = null, who = "", gen = 0; // mode: "name" (asking the name), "ask" (answering a question), null (a form flow)

  function scroll() { msgs.scrollTop = msgs.scrollHeight; }
  function addMsg(t, who) {
    var d = document.createElement("div");
    d.className = "m " + (who === "me" ? "me" : who === "err" ? "bot err" : "bot");
    d.textContent = t; msgs.appendChild(d); scroll();
  }
  function addChoices(items, cb) {
    var w = document.createElement("div"); w.className = "choices";
    items.forEach(function (it) {
      var b = document.createElement("button"); b.textContent = it.label;
      b.onclick = function () { w.remove(); cb(it); };
      w.appendChild(b);
    });
    msgs.appendChild(w); scroll();
  }
  function clearChoices() {
    Array.prototype.slice.call(msgs.querySelectorAll(".choices")).forEach(function (n) { n.remove(); });
  }
  function showFiles() {
    var old = msgs.querySelector(".files"); if (old) old.remove();
    if (!files.length) return;
    var d = document.createElement("div"); d.className = "files";
    d.textContent = "📎 " + files.map(function (f) { return f.name; }).join(", ");
    msgs.appendChild(d); scroll();
  }
  function extOf(name) { var m = /\.[^.]+$/.exec(name || ""); return m ? m[0].toLowerCase() : ""; }

  function firstName(full) {
    return String(full || "").split(/\s+/).filter(function (w) { return w.length > 1; })[0] || ""; // skip initials like "G"
  }

  function addTyping() {
    var d = document.createElement("div"); d.className = "m bot typing";
    d.innerHTML = "<i></i><i></i><i></i>";
    msgs.appendChild(d); scroll();
    return d;
  }

  // A bot message that shows after a short typing pause, like a person answering.
  function botSay(text, done) {
    var my = gen;
    var dots = addTyping();
    setTimeout(function () {
      if (my !== gen) return; // the chat was restarted meanwhile
      dots.remove(); addMsg(text, "bot");
      if (done) done();
    }, TYPING_MS);
  }

  // Full restart: the bot asks for the name again.
  function start() {
    gen++;
    msgs.innerHTML = ""; flow = null; stepNo = 0; data = {}; files = []; tries = 0; txt.value = ""; fixing = false;
    sendBtn.disabled = false; sending = false; who = ""; mode = "name";
    bar.classList.remove("on", "file");
    botSay(wording("askName", "Hey there! May I know your name?"), function () {
      bar.classList.add("on"); sendBtn.textContent = "Send";
      txt.placeholder = wording("nameHint", "Your name"); txt.className = ""; txt.focus();
    });
  }

  function answerName() {
    var raw = txt.value.trim();
    if (!raw) return;
    addMsg(raw, "me");
    var out = V ? V.check("name", raw) : { ok: true, value: raw };
    txt.value = "";
    if (!out.ok) { addMsg(out.error, "err"); txt.focus(); return; }
    who = out.value; mode = null;
    bar.classList.remove("on");
    var hello = wording("afterName", "Hey {name}, how can I help you today? I can help you with jobs, resources and projects.");
    botSay(hello.replace("{name}", function () { return firstName(who) || "there"; }), showMenu);
  }

  // The three topics (and "Ask a question" when it is switched on).
  function showMenu() {
    mode = null; flow = null; data = who ? { name: who } : {}; files = []; fixing = false;
    bar.classList.remove("on", "file"); clearChoices();
    addChoices(ASK_OPTION ? OPTIONS.concat([ASK_OPTION]) : OPTIONS, function (it) {
      addMsg(it.label, "me");
      if (it.id === "ask") return startAsk();
      flow = FLOWS[it.id]; stepNo = 0; data = who ? { name: who } : {}; files = [];
      addMsg(fill(flow.intro, { name: firstName(who) }), "bot");
      ask();
    });
  }
  // Back to the topics, keeping the name.
  function menu() {
    if (!who) return start();
    gen++; flow = null; bar.classList.remove("on", "file"); clearChoices();
    botSay(wording("menuAgain", "What else can I help you with?"), showMenu);
  }

  // Answer a free question from the knowledge text (only when the server has any).
  function startAsk() {
    mode = "ask"; flow = null;
    botSay(wording("askQuestionPrompt", "Sure, what would you like to know?"), function () {
      bar.classList.remove("file"); bar.classList.add("on");
      sendBtn.textContent = "Send"; txt.placeholder = "Type your question"; txt.className = "long"; txt.focus();
      addChoices([{ label: wording("backToMenuLabel", "Back to menu") }], menu);
    });
  }
  function answerAsk() {
    var q = txt.value.trim();
    if (!q) return;
    clearChoices(); addMsg(q, "me"); txt.value = "";
    sending = true; sendBtn.disabled = true;
    var my = gen;
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, 20000);
    function noAnswer() {
      if (my !== gen) return;
      addMsg(wording("noAnswer", "I don't have that in front of me. Please pick one of the options below."), "bot");
      mode = null; bar.classList.remove("on"); showMenu();
    }
    fetch(ASK_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: q }), signal: ctrl.signal })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (d) {
          if (!r.ok || d.ok === false) throw new Error("ask failed");
          return d;
        });
      })
      .then(function (d) {
        if (my !== gen) return;
        if (!d.answer) return noAnswer();
        addLinkedMsg(d.answer);
        (d.sources || []).forEach(function (s) { if (s && /^https?:\/\//i.test(s.url || "")) addLinkedMsg("Learn more: " + s.url); });
        addChoices([{ label: wording("backToMenuLabel", "Back to menu") }], menu);
        txt.focus();
      })
      .catch(noAnswer)
      .then(function () { clearTimeout(timer); sending = false; sendBtn.disabled = false; });
  }

  function addPrivacy() {
    var d = document.createElement("div"); d.className = "m bot";
    d.style.fontSize = "12px"; d.style.color = "#555";
    d.appendChild(document.createTextNode("By sending this you agree that we may contact you and store your details."));
    if (PRIVACY_URL) {
      d.appendChild(document.createTextNode(" "));
      var a = document.createElement("a"); a.href = PRIVACY_URL; a.target = "_blank"; a.rel = "noopener noreferrer"; a.textContent = "Privacy policy";
      d.appendChild(a);
    }
    msgs.appendChild(d); scroll();
  }

  // Show a bot message where http(s) links are real links and everything else is plain text.
  function addLinkedMsg(text) {
    var d = document.createElement("div"); d.className = "m bot";
    String(text).split(/(https?:\/\/[^\s]+)/g).forEach(function (part) {
      if (/^https?:\/\//i.test(part)) {
        var a = document.createElement("a"); a.href = part; a.target = "_blank"; a.rel = "noopener noreferrer";
        a.textContent = part; a.style.cssText = "color:" + ACCENT + ";font-weight:bold;text-decoration:underline";
        d.appendChild(a);
      } else if (part) {
        d.appendChild(document.createTextNode(part));
      }
    });
    msgs.appendChild(d); scroll();
  }

  // Show a list of buttons for a pick-from-list question.
  function showChoices(step, list) {
    addChoices(list, function (it) {
      addMsg(it.label, "me");
      if (it.choices) { addMsg(it.ask, "bot"); showChoices(step, it.choices); return; }
      data[step.field] = it.value || it.label;
      next(ackFor(step, data[step.field]));
    });
  }

  // A short reaction to the answer just given. Choices repeat the answer back, other steps rotate through "acks".
  function ackFor(step, answer) {
    var nm = firstName(who);
    if (step.choices) return fill(wording("ackChoice"), { answer: answer, name: nm });
    var list = String(wording("acks")).split("|").filter(Boolean);
    return list.length ? fill(list[stepNo % list.length], { name: nm }) : "";
  }

  // Ask the current question (after a typing pause, with a reaction to the last answer) and set up the input bar.
  function ask(ack) {
    var s = flow.steps[stepNo];
    if (s.field === "name" && data.name) { next(ack); return; } // already given at the start of the chat
    tries = 0; txt.value = ""; files = []; showFiles();
    clearChoices();
    bar.classList.remove("on", "file");
    if (s.check === "contact") addPrivacy();
    var question = fill(s.ask, { name: firstName(who) });
    botSay(ack ? ack + "\n" + question : question, function () {
      if (s.choices) { showChoices(s, s.choices); return; }
      bar.classList.add("on");
      if (s.file) {
        bar.classList.add("file");
        fileIn.setAttribute("accept", s.accept);
        fileIn.multiple = s.max > 1;
        sendBtn.textContent = "Continue";
        if (!s.required) addChoices([{ label: wording("skipLabel") }], function () { next(); });
      } else {
        bar.classList.remove("file");
        sendBtn.textContent = "Send";
        txt.placeholder = s.hint || "Type here...";
        txt.className = s.long ? "long" : "";
        txt.focus();
      }
    });
  }

  function next(ack) {
    if (fixing) { fixing = false; recap(); return; } // one answer was corrected, the rest is already filled in
    stepNo++;
    if (stepNo < flow.steps.length) ask(ack); else recap();
  }

  function recap() {
    bar.classList.remove("on", "file"); clearChoices();
    var lines = flow.steps.map(function (s) {
      var v = s.file ? (data[s.field] || []).join(", ") : data[s.field];
      return v && v.length ? s.label + ": " + v : null;
    }).filter(Boolean);
    addMsg(fill(wording("recapIntro"), { name: firstName(who) }) + "\n\n" + lines.join("\n"), "bot");
    addChoices([{ label: wording("recapSend"), act: "send" }, { label: wording("recapRestart"), act: "restart" }], function (it) {
      if (it.act === "send") submit(); else menu();
    });
  }

  // Text answer for the current question.
  function answerText() {
    var s = flow.steps[stepNo];
    var raw = txt.value.trim();
    if (!raw) return;
    addMsg(raw, "me");
    var out = V ? V.check(s.check, raw) : { ok: true, value: raw };
    if (!out.ok) {
      tries++;
      addMsg(out.error, "err");
      if (tries >= 3) {
        addMsg("Still not clear. You can try again or start over.", "bot");
        clearChoices(); addChoices([{ label: "Start over" }], menu);
      }
      txt.value = ""; txt.focus();
      return;
    }
    data[s.field] = out.value;
    txt.value = "";
    next(ackFor(s, out.value));
  }

  // Continue button on a file question.
  function answerFile() {
    var s = flow.steps[stepNo];
    if (!files.length) {
      if (s.required) addMsg("Please attach your resume to continue. It is needed so the team can consider you.", "err");
      return;
    }
    addMsg("📎 " + files.map(function (f) { return f.name; }).join(", "), "me");
    data[s.field] = files.map(function (f) { return f.name; });
    data._files = (data._files || []).concat(files);
    files = []; showFiles(); // the chip is replaced by the message above
    next(ackFor(s));
  }

  $("clip").onclick = function () { fileIn.click(); };
  fileIn.onchange = function () {
    var s = flow && flow.steps[stepNo];
    if (!s || !s.file) { fileIn.value = ""; return; }
    var allowed = s.accept.split(",");
    Array.prototype.slice.call(fileIn.files).forEach(function (f) {
      if (allowed.indexOf(extOf(f.name)) < 0) return addMsg(f.name + " is not an accepted file type. Accepted: " + s.accept.replace(/\./g, "").replace(/,/g, ", ").toUpperCase() + ".", "err");
      if (f.size > MAX_MB * 1024 * 1024) return addMsg(f.name + " is over " + MAX_MB + " MB.", "err");
      if (f.size === 0) return addMsg(f.name + " is empty.", "err");
      if (s.max === 1) files = [f]; else if (files.length < s.max) files.push(f);
    });
    fileIn.value = "";
    showFiles();
  };

  sendBtn.onclick = function () {
    if (sending) return;
    if (mode === "name") return answerName();
    if (mode === "ask") return answerAsk();
    if (!flow) return;
    if (flow.steps[stepNo].file) answerFile(); else answerText();
  };
  txt.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendBtn.click(); }
  });

  // Send everything to the server.
  function submit() {
    if (sending) return;
    sending = true;
    var fd = new FormData();
    fd.append("topic", flow.label);
    fd.append("query", data.query || "");
    fd.append("name", data.name || "");
    fd.append("contact", data.contact || "");
    fd.append("page", location.href);
    fd.append("website", $("hp").value);
    (data._files || []).forEach(function (f, i) { fd.append("file" + i, f, f.name); });

    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, 30000);
    var sendingDots = addTyping();
    fetch(LEAD_URL, { method: "POST", body: fd, signal: ctrl.signal })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (resData) {
          if (!r.ok || resData.success === false || resData.ok === false) {
            var reason = resData.reason || resData.error || "Could not send. Please try again.";
            addMsg(reason, "err");
            var e = new Error(reason);
            e.field = resData.field;
            e.reason = reason;
            e.alreadyShown = true;
            throw e;
          }
          if (resData && resData.agentReply) {
            data.agentReply = resData.agentReply;
          }
          return resData;
        });
      })
      .then(function () {
        sendingDots.remove();
        addMsg(fill(wording("thanks"), { name: firstName(data.name), contact: data.contact }), "bot");
        
        if (data.agentReply) addLinkedMsg(data.agentReply);

        bar.classList.remove("on", "file");
        addChoices([{ label: wording("backToMenuLabel", "Back to menu") }], menu);
      })
      .catch(function (e) {
        sendingDots.remove();
        var reason = (e && (e.reason || e.message)) || "Could not send. Please try again.";
        if (!e || !e.alreadyShown) {
          addMsg(reason, "err");
        }
        // If the server rejected one answer, go back to that question.
        var idx = -1;
        if (e && e.field) {
          flow.steps.forEach(function (s, i) { if (s.field === e.field) idx = i; });
        }
        if (idx >= 0) {
          if (flow.steps[idx].file) { data._files = []; delete data[flow.steps[idx].field]; }
          if (flow.steps[idx].field === "name") { delete data.name; who = ""; } // ask for the name again
          fixing = true; stepNo = idx; ask();
        } else {
          addChoices([{ label: "Try again", act: "send" }, { label: "Start over", act: "restart" }], function (it) {
            if (it.act === "send") submit(); else menu();
          });
        }
      })
      .then(function () { clearTimeout(timer); sending = false; sendingDots.remove(); });
  }

  $("fab").onclick = function () {
    panel.classList.toggle("open"); $("tip").style.display = "none";
    if (!started) { started = true; start(); }
  };
  $("close").onclick = function () { panel.classList.remove("open"); };
  $("restart").onclick = start;
  setTimeout(function () { $("tip").style.display = "none"; }, 12000);
})();
