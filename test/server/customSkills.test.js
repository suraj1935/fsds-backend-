const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const custom = require("../../server/talent/taxonomy/customSkills");
const { normalizeSkills, skillsInText } = require("../../server/talent/jobs/careersJobs");
const taxonomy = require("../../server/talent/taxonomy/skills.json");

test("a new skill joins the list, is saved, and is found in resume text", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cs-")), "custom.json");
  const before = taxonomy.skills.length;
  assert.equal(normalizeSkills(["Zorblax Studio"]).unknown.length, 1);
  const r = custom.add("Zorblax Studio", file);
  assert.deepEqual([r.ok, r.name, r.alreadyThere], [true, "Zorblax Studio", false]);
  assert.equal(normalizeSkills(["zorblax studio"]).skills[0], "Zorblax Studio");
  assert.ok(skillsInText("Built dashboards in Zorblax Studio daily").includes("Zorblax Studio"));
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).skills.length, 1);
  // adding it again, or a skill that already exists (even by another name), adds nothing
  assert.equal(custom.add("ZORBLAX STUDIO", file).alreadyThere, true);
  assert.equal(custom.add("Okta", file).alreadyThere, true);
  assert.equal(taxonomy.skills.length, before + 1);
  // bad names are refused
  assert.equal(custom.add("   ", file).ok, false);
  assert.equal(custom.add("<script>alert(1)</script>", file).ok, false);
  taxonomy.skills.pop(); // leave the shared list as it was
});
