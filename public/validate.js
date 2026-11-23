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
