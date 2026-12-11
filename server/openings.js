// Job openings the owner manages from the admin panel. Stored in data/openings.json.
// Written atomically (temp file, then rename) so a crash can never leave a half-written file.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const SEED = path.join(__dirname, "..", "data", "openings.json");
const FILE = process.env.OPENINGS_FILE || SEED;
// Live copy: when OPENINGS_FILE points elsewhere, start it from the shipped file once.
try {
  if (FILE !== SEED) {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    if (!fs.existsSync(FILE) && fs.existsSync(SEED)) fs.copyFileSync(SEED, FILE);
  }
} catch (e) { console.warn("[openings] could not prepare", FILE, e.message); }
const TYPES = ["", "Full time", "Contract", "Contract to hire", "Part time", "Internship"];
const MODES = ["", "Onsite", "Hybrid", "Remote"];
const CATEGORIES = ["salesforce", "marketing", "data-ai", "security", "erp", "other"];
const STATUSES = ["open", "closed"];

const clip = (s, n) => String(s ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, n);
const list = (v, n, each) => (Array.isArray(v) ? v : String(v ?? "").split(/[,\n]/))
  .map((x) => clip(x, each)).filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).slice(0, n);

function readRaw() {
  try { return JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { return { careersUrl: "", openings: [] }; }
}

// Accepts the old shape too (a bare string, or a title with keywords only).
function normalise(o) {
  if (typeof o === "string") o = { title: o };
  const title = clip(o.title, 140);
  const keywords = list(o.keywords, 30, 60);
  return {
    id: clip(o.id, 60) || ("r" + crypto.randomUUID().slice(0, 8)),
    title,
    summary: clip(o.summary, 400),
    experience: clip(o.experience, 40),
    locations: list(o.locations, 10, 40),
    type: TYPES.includes(o.type) ? o.type : "",
    workMode: MODES.includes(o.workMode) ? o.workMode : "",
    skills: list(o.skills, 20, 50),
    category: CATEGORIES.includes(o.category) ? o.category : "other",
    status: STATUSES.includes(o.status) ? o.status : "open",
    keywords,
    createdAt: o.createdAt || undefined,
    updatedAt: o.updatedAt || undefined,
  };
}

function load() {
  const raw = readRaw();
  const items = (raw.openings || []).map((o) => normalise(o)).filter((o) => o.title);
  return { careersUrl: raw.careersUrl || "", openings: items };
}

function save(data) {
  const tmp = FILE + "." + process.pid + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n");
  fs.renameSync(tmp, FILE);
}

// Words the chatbot matches a job seeker's query against: the owner's keywords, plus title words and skills.
function keywordsFor(o) {
  return o.keywords && o.keywords.length ? o.keywords : [o.title, ...o.skills];
}

function validate(b) {
  const o = normalise(b);
  if (!o.title || o.title.length < 3) return { ok: false, error: "Please give the role a title (at least 3 characters)." };
  return { ok: true, value: o };
}

function create(body) {
  const v = validate(body); if (!v.ok) return v;
  const data = load();
  const now = new Date().toISOString();
  const o = { ...v.value, id: "r" + crypto.randomUUID().slice(0, 8), createdAt: now, updatedAt: now };
  if (!o.keywords.length) o.keywords = [];
  data.openings.unshift(o);
  save(data);
  return { ok: true, opening: o };
}

function update(id, body) {
  const data = load();
  const i = data.openings.findIndex((o) => o.id === id);
  if (i < 0) return { ok: false, status: 404, error: "That role no longer exists." };
  const v = validate({ ...data.openings[i], ...body, id });
  if (!v.ok) return v;
  data.openings[i] = { ...v.value, id, createdAt: data.openings[i].createdAt, updatedAt: new Date().toISOString() };
  save(data);
  return { ok: true, opening: data.openings[i] };
}

function remove(id) {
  const data = load();
  const n = data.openings.length;
  data.openings = data.openings.filter((o) => o.id !== id);
  if (data.openings.length === n) return { ok: false, status: 404, error: "That role no longer exists." };
  save(data);
  return { ok: true };
}

const publicView = (o) => ({ id: o.id, title: o.title, summary: o.summary, experience: o.experience, locations: o.locations, type: o.type, workMode: o.workMode, skills: o.skills, category: o.category });

module.exports = { load, create, update, remove, keywordsFor, publicView, TYPES, MODES, CATEGORIES, STATUSES, FILE };
