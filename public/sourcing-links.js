/* Builds job portal search links from one set of filters. Nothing is sent to FSDS servers or to the portals
   until a recruiter opens a link. Works in the browser and in Node (for tests). */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.SourcingLinks = factory();
})(typeof self !== "undefined" ? self : this, function () {
  var MODES = ["any", "onsite", "hybrid", "remote"];
  var POSTED = ["any", "24h", "7d", "30d"];

  function clean(s, n) { return String(s == null ? "" : s).replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n || 120); }
  function num(v) {
    if (v === "" || v == null) return null;
    var n = Number(v);
    return isFinite(n) && n >= 0 && n <= 50 ? Math.floor(n) : null;
  }
  function slug(s) { return clean(s, 80).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""); }
  function qs(obj) {
    var out = [];
    Object.keys(obj).forEach(function (k) { if (obj[k] !== "" && obj[k] != null) out.push(encodeURIComponent(k) + "=" + encodeURIComponent(obj[k])); });
    return out.join("&");
  }

  function normalise(f) {
    f = f || {};
    var min = num(f.expMin), max = num(f.expMax);
    if (min != null && max != null && max < min) { var t = min; min = max; max = t; }
    return {
      keywords: clean(f.keywords),
      location: clean(f.location, 80),
      expMin: min,
      expMax: max,
      mode: MODES.indexOf(f.mode) > -1 ? f.mode : "any",
      posted: POSTED.indexOf(f.posted) > -1 ? f.posted : "any",
    };
  }

  function modeWord(m) { return m === "onsite" ? "on-site" : m; }
  function expPhrase(f) {
    if (f.expMin == null && f.expMax == null) return "";
    if (f.expMin != null && f.expMax != null && f.expMin !== f.expMax) return f.expMin + " to " + f.expMax + " years experience";
    return (f.expMin != null ? f.expMin : f.expMax) + " years experience";
  }

  // LinkedIn experience levels: 2 entry, 3 associate, 4 mid-senior, 5 director
  function linkedinLevels(f) {
    if (f.expMin == null && f.expMax == null) return [];
    var lo = f.expMin != null ? f.expMin : 0, hi = f.expMax != null ? f.expMax : 99;
    var bands = [[2, 0, 2], [3, 2, 5], [4, 5, 10], [5, 10, 99]];
    return bands.filter(function (b) { return lo < b[2] && hi >= b[1]; }).map(function (b) { return b[0]; });
  }

  function linkedin(f) {
    var notes = [];
    var p = { keywords: f.keywords, location: f.location };
    if (f.mode !== "any") p.f_WT = { onsite: 1, remote: 2, hybrid: 3 }[f.mode];
    var lv = linkedinLevels(f);
    if (lv.length) { p.f_E = lv.join(","); notes.push("Experience is passed as LinkedIn levels, not exact years."); }
    if (f.posted !== "any") p.f_TPR = { "24h": "r86400", "7d": "r604800", "30d": "r2592000" }[f.posted];
    return { id: "linkedin", name: "LinkedIn Jobs", url: "https://www.linkedin.com/jobs/search/?" + qs(p), notes: notes };
  }

  function naukri(f) {
    var notes = [];
    var parts = (slug(f.keywords) || "jobs");
    var path = parts + (parts === "jobs" ? "" : "-jobs") + (f.location ? "-in-" + slug(f.location) : "");
    var p = {};
    if (f.expMin != null) { p.experience = f.expMin; if (f.expMax != null && f.expMax !== f.expMin) notes.push("Naukri takes one experience number, so the minimum is used."); }
    else if (f.expMax != null) p.experience = f.expMax;
    if (f.mode !== "any") p.wfhType = { onsite: 0, remote: 2, hybrid: 3 }[f.mode];
    if (f.posted !== "any") p.jobAge = { "24h": 1, "7d": 7, "30d": 30 }[f.posted];
    var q = qs(p);
    return { id: "naukri", name: "Naukri", url: "https://www.naukri.com/" + path + (q ? "?" + q : ""), notes: notes };
  }

  function indeed(f) {
    var notes = [];
    var words = [f.keywords];
    var p = { l: f.location };
    if (f.mode === "hybrid" || f.mode === "onsite") { words.push(modeWord(f.mode)); notes.push("Indeed has no hybrid or on-site filter here, so it is added to the search words."); }
    if (f.expMin != null || f.expMax != null) { words.push(expPhrase(f)); notes.push("Indeed has no experience filter, so it is added to the search words."); }
    p.q = words.filter(Boolean).join(" ");
    if (f.mode === "remote") p.sc = "0kf:attr(DSQF7);";
    if (f.posted === "24h") p.fromage = 1;
    else if (f.posted === "7d") p.fromage = 7;
    else if (f.posted === "30d") notes.push("Indeed has no 30 day filter. Showing all dates.");
    return { id: "indeed", name: "Indeed India", url: "https://in.indeed.com/jobs?" + qs(p), notes: notes };
  }

  function google(f) {
    var notes = ["Google Jobs collects listings from many sites. Filters are written into the search words."];
    var words = [f.keywords, "jobs", f.location ? "in " + f.location : "", f.mode !== "any" ? modeWord(f.mode) : "", expPhrase(f)];
    if (f.posted !== "any") words.push({ "24h": "in the last 24 hours", "7d": "this week", "30d": "this month" }[f.posted]);
    return { id: "google", name: "Google Jobs", url: "https://www.google.com/search?" + qs({ q: words.filter(Boolean).join(" "), ibp: "htl;jobs" }), notes: notes };
  }

  function buildLinks(filters) {
    var f = normalise(filters);
    return { filters: f, links: [linkedin(f), naukri(f), indeed(f), google(f)] };
  }

  // Turns an FSDS opening into starting filters.
  function fromOpening(o) {
    o = o || {};
    var mode = String(o.workMode || "").toLowerCase();
    return {
      keywords: clean(o.title),
      location: Array.isArray(o.locations) && o.locations.length ? clean(o.locations[0], 80) : "",
      expMin: num(String(o.experience || "").match(/\d+/) ? String(o.experience).match(/\d+/)[0] : ""),
      expMax: "",
      mode: /remote/.test(mode) ? "remote" : /hybrid/.test(mode) ? "hybrid" : /(on.?site|office)/.test(mode) ? "onsite" : "any",
      posted: "any",
    };
  }

  return { buildLinks: buildLinks, fromOpening: fromOpening, normalise: normalise, MODES: MODES, POSTED: POSTED };
});
