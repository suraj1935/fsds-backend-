"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildLinks, fromOpening, normalise } = require("../../public/sourcing-links");

const get = (r, id) => r.links.find((l) => l.id === id);

test("all filters reach LinkedIn, Naukri, Indeed and Google", () => {
  const r = buildLinks({ keywords: "Salesforce Developer", location: "Bengaluru", expMin: 5, expMax: 8, mode: "hybrid", posted: "7d" });
  const li = new URL(get(r, "linkedin").url);
  assert.equal(li.searchParams.get("keywords"), "Salesforce Developer");
  assert.equal(li.searchParams.get("location"), "Bengaluru");
  assert.equal(li.searchParams.get("f_WT"), "3");
  assert.equal(li.searchParams.get("f_E"), "4");
  assert.equal(li.searchParams.get("f_TPR"), "r604800");
  const nk = new URL(get(r, "naukri").url);
  assert.equal(nk.pathname, "/salesforce-developer-jobs-in-bengaluru");
  assert.equal(nk.searchParams.get("experience"), "5");
  assert.equal(nk.searchParams.get("wfhType"), "3");
  assert.equal(nk.searchParams.get("jobAge"), "7");
  const ind = new URL(get(r, "indeed").url);
  assert.equal(ind.hostname, "in.indeed.com");
  assert.match(ind.searchParams.get("q"), /Salesforce Developer hybrid 5 to 8 years experience/);
  assert.equal(ind.searchParams.get("fromage"), "7");
  const g = new URL(get(r, "google").url);
  assert.match(g.searchParams.get("q"), /Salesforce Developer jobs in Bengaluru hybrid/);
  assert.equal(g.searchParams.get("ibp"), "htl;jobs");
});

test("remote uses the portal remote filters; any mode adds nothing", () => {
  const r = buildLinks({ keywords: "Data Scientist", mode: "remote" });
  assert.equal(new URL(get(r, "linkedin").url).searchParams.get("f_WT"), "2");
  assert.equal(new URL(get(r, "naukri").url).searchParams.get("wfhType"), "2");
  assert.match(new URL(get(r, "indeed").url).searchParams.get("sc"), /DSQF7/);
  const any = buildLinks({ keywords: "Data Scientist" });
  assert.equal(new URL(get(any, "linkedin").url).searchParams.has("f_WT"), false);
  assert.equal(new URL(get(any, "naukri").url).searchParams.has("wfhType"), false);
});

test("experience spans the right LinkedIn levels; reversed range and junk are cleaned", () => {
  assert.equal(new URL(get(buildLinks({ keywords: "x", expMin: 0, expMax: 1 }), "linkedin").url).searchParams.get("f_E"), "2");
  assert.equal(new URL(get(buildLinks({ keywords: "x", expMin: 12 }), "linkedin").url).searchParams.get("f_E"), "5");
  const n = normalise({ expMin: 9, expMax: 3, mode: "weird", posted: "never", keywords: "  a\n\nb  " });
  assert.equal(n.expMin, 3); assert.equal(n.expMax, 9); assert.equal(n.mode, "any"); assert.equal(n.posted, "any"); assert.equal(n.keywords, "a b");
  assert.equal(normalise({ expMin: -4 }).expMin, null);
  assert.equal(normalise({ expMin: "abc" }).expMin, null);
});

test("no keywords still gives a valid Naukri address; notes explain what a portal cannot filter", () => {
  const r = buildLinks({ location: "Pune" });
  assert.equal(new URL(get(r, "naukri").url).pathname, "/jobs-in-pune");
  const r2 = buildLinks({ keywords: "a", posted: "30d", mode: "onsite", expMin: 2 });
  assert.ok(get(r2, "indeed").notes.length >= 2);
  assert.equal(new URL(get(r2, "indeed").url).searchParams.has("fromage"), false);
});

test("an FSDS opening becomes starting filters", () => {
  const f = fromOpening({ title: "Salesforce Developer", experience: "5+ years", locations: ["Bangalore", "Pune"], workMode: "Hybrid" });
  assert.deepEqual(f, { keywords: "Salesforce Developer", location: "Bangalore", expMin: 5, expMax: "", mode: "hybrid", posted: "any" });
  assert.equal(fromOpening({ title: "X", workMode: "On-site" }).mode, "onsite");
  assert.equal(fromOpening({}).mode, "any");
});
