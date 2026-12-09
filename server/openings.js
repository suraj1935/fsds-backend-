// Job openings the owner manages from the admin panel.
//
// Backed by Supabase (Postgres) when SUPABASE_URL / SUPABASE_SERVICE_KEY are set, so the data
// survives Render redeploys and restarts. Falls back to the old data/openings.json file otherwise
// (local dev, or until Supabase is configured) - written atomically (temp file, then rename).
//
// IDs are plain serial integers (the openings.id column is `serial primary key` in Postgres) -
// never generated here; the database assigns the next number on insert, and the local-file
// fallback mirrors that by handing out (current max id) + 1.
//
// load() stays synchronous and keeps its old shape: it reads an in-memory cache that is filled by
// init() at startup and kept fresh after every write. Every existing caller of openings.load() needs
// no change. Only create/update/remove are now async (they await the database write).
const fs = require("fs");
const path = require("path");
const { getSupabase } = require("./supabaseClient");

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
const toId = (v) => (Number.isFinite(Number(v)) && v !== "" && v != null ? Number(v) : undefined);

// Accepts the old shape too (a bare string, or a title with keywords only).
function normalise(o) {
  if (typeof o === "string") o = { title: o };
  const title = clip(o.title, 140);
  const keywords = list(o.keywords, 30, 60);
  return {
    id: toId(o.id),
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

function validate(b) {
  const o = normalise(b);
  if (!o.title || o.title.length < 3) return { ok: false, error: "Please give the role a title (at least 3 characters)." };
  return { ok: true, value: o };
}

// ---------------- local-file fallback (unchanged behaviour, now integer ids) ----------------
function readFileRaw() {
  try { return JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { return { careersUrl: "", openings: [] }; }
}
function saveFileRaw(data) {
  const tmp = FILE + "." + process.pid + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n");
  fs.renameSync(tmp, FILE);
}
function nextLocalId(list) {
  return 1 + list.reduce((max, o) => Math.max(max, Number(o.id) || 0), 0);
}

// ---------------- Supabase row <-> opening shape ----------------
function rowToOpening(r) {
  return normalise({
    id: r.id, title: r.title, summary: r.summary, experience: r.experience,
    locations: r.locations, type: r.type, workMode: r.work_mode, skills: r.skills,
    category: r.category, status: r.status, keywords: r.keywords,
    createdAt: r.created_at, updatedAt: r.updated_at,
  });
}
// No id field here on purpose for inserts - Postgres assigns it (serial primary key).
function openingToRow(o) {
  const row = {
    title: o.title, summary: o.summary, experience: o.experience,
    locations: o.locations, type: o.type, work_mode: o.workMode, skills: o.skills,
    category: o.category, status: o.status, keywords: o.keywords,
    created_at: o.createdAt, updated_at: o.updatedAt,
  };
  if (o.id !== undefined) row.id = o.id;
  return row;
}

// ---------------- in-memory cache, read synchronously by load() ----------------
let cache = { careersUrl: "", openings: [] };

async function refresh() {
  const sb = getSupabase();
  if (sb) {
    const { data, error } = await sb.from("openings").select("*").order("created_at", { ascending: false });
    if (!error) { cache = { careersUrl: cache.careersUrl, openings: (data || []).map(rowToOpening).filter((o) => o.title) }; return; }
    console.error("[openings] Supabase read failed, using local file for this request:", error.message);
  }
  const raw = readFileRaw();
  cache = { careersUrl: raw.careersUrl || "", openings: (raw.openings || []).map((o) => normalise(o)).filter((o) => o.title) };
}

async function init() { await refresh(); }

function load() { return cache; }

const keywordsFor = (o) => (o.keywords && o.keywords.length ? o.keywords : [o.title, ...o.skills]);

async function create(body) {
  const v = validate(body); if (!v.ok) return v;
  const now = new Date().toISOString();
  const sb = getSupabase();
  if (sb) {
    const draft = { ...v.value, id: undefined, createdAt: now, updatedAt: now };
    const { data, error } = await sb.from("openings").insert(openingToRow(draft)).select().single();
    if (error) return { ok: false, error: "Could not save the role: " + error.message };
    await refresh();
    return { ok: true, opening: rowToOpening(data) };
  }
  const data = readFileRaw();
  data.openings = data.openings || [];
  const o = { ...v.value, id: nextLocalId(data.openings), createdAt: now, updatedAt: now };
  data.openings.unshift(o);
  saveFileRaw(data);
  await refresh();
  return { ok: true, opening: o };
}

async function update(id, body) {
  const numId = toId(id);
  const existing = cache.openings.find((o) => o.id === numId);
  if (!existing) return { ok: false, status: 404, error: "That role no longer exists." };
  const v = validate({ ...existing, ...body, id: numId });
  if (!v.ok) return v;
  const o = { ...v.value, id: numId, createdAt: existing.createdAt, updatedAt: new Date().toISOString() };
  const sb = getSupabase();
  if (sb) {
    const { error } = await sb.from("openings").update(openingToRow(o)).eq("id", numId);
    if (error) return { ok: false, error: "Could not save the role: " + error.message };
  } else {
    const data = readFileRaw();
    const i = (data.openings || []).findIndex((x) => Number(x.id) === numId);
    if (i < 0) return { ok: false, status: 404, error: "That role no longer exists." };
    data.openings[i] = o;
    saveFileRaw(data);
  }
  await refresh();
  return { ok: true, opening: o };
}

async function remove(id) {
  const numId = toId(id);
  const existing = cache.openings.find((o) => o.id === numId);
  if (!existing) return { ok: false, status: 404, error: "That role no longer exists." };
  const sb = getSupabase();
  if (sb) {
    const { error } = await sb.from("openings").delete().eq("id", numId);
    if (error) return { ok: false, error: "Could not delete the role: " + error.message };
  } else {
    const data = readFileRaw();
    data.openings = (data.openings || []).filter((o) => Number(o.id) !== numId);
    saveFileRaw(data);
  }
  await refresh();
  return { ok: true };
}

const publicView = (o) => ({ id: o.id, title: o.title, summary: o.summary, experience: o.experience, locations: o.locations, type: o.type, workMode: o.workMode, skills: o.skills, category: o.category });

module.exports = { init, load, create, update, remove, keywordsFor, publicView, TYPES, MODES, CATEGORIES, STATUSES, FILE };
