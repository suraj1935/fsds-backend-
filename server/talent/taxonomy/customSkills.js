"use strict";
// Skills that staff add by hand when the reviewed skill list does not have them.
// They live in data/custom-skills.json, apart from the reviewed list, and are added to the list in memory.
const fs = require("fs");
const path = require("path");
const taxonomy = require("./skills.json");

const DEFAULT_FILE = process.env.CUSTOM_SKILLS_FILE || path.join(__dirname, "..", "..", "..", "data", "custom-skills.json");
const NAME_OK = /^[A-Za-z0-9][A-Za-z0-9 .+#/&()\-]{0,58}[A-Za-z0-9+#)]$|^[A-Za-z0-9]$/;

const key = (s) => String(s).trim().toLowerCase();
const known = () => {
  const m = new Map();
  for (const e of taxonomy.skills) { m.set(key(e.name), e.name); for (const a of e.aliases || []) if (!m.has(key(a))) m.set(key(a), e.name); }
  return m;
};

function readFile(file) {
  try { const j = JSON.parse(fs.readFileSync(file, "utf8")); return Array.isArray(j.skills) ? j.skills : []; } catch { return []; }
}

function entryFor(name) {
  return { name, category: "Added by staff", aliases: [], ambiguous: name.length <= 2, custom: true };
}

/** Adds the saved custom skills to the shared skill list. Safe to call more than once. */
function load(file = DEFAULT_FILE) {
  const have = known();
  let n = 0;
  for (const s of readFile(file)) {
    const name = String((s && s.name) || "").trim();
    if (!name || !NAME_OK.test(name) || have.has(key(name))) continue;
    taxonomy.skills.push(entryFor(name));
    have.set(key(name), name);
    n++;
  }
  return n;
}

/** Adds one skill. Returns { ok, name, alreadyThere } or { ok:false, error }. */
function add(rawName, file = DEFAULT_FILE) {
  const name = String(rawName == null ? "" : rawName).replace(/\s+/g, " ").trim();
  if (!name) return { ok: false, error: "Type the skill name first." };
  if (!NAME_OK.test(name)) return { ok: false, error: "Use 1 to 60 letters, numbers or . + # / & ( ) - in the skill name." };
  const hit = known().get(key(name));
  if (hit) return { ok: true, name: hit, alreadyThere: true };
  const saved = readFile(file);
  saved.push({ name, addedAt: new Date().toISOString() });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + "." + process.pid + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify({ skills: saved }, null, 2));
  fs.renameSync(tmp, file);
  taxonomy.skills.push(entryFor(name));
  return { ok: true, name, alreadyThere: false };
}

module.exports = { load, add, DEFAULT_FILE };
