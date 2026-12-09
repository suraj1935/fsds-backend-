// The "available resources" bench: people the agency can place, shown publicly on the Resources
// page with role, experience, skills and availability. Posted and edited from the admin panel.
//
// Same pattern as server/openings.js: backed by Supabase when SUPABASE_URL / SUPABASE_SERVICE_KEY
// are set (survives Render redeploys/restarts), falling back to data/resources-bench.json otherwise.
// load() is synchronous (reads an in-memory cache); init()/refresh()/create()/update()/remove() are
// async. IDs are plain serial integers (the resources.id column is `serial primary key` in Postgres),
// assigned by the database on insert - never generated here.
//
// Not to be confused with data/resources.json, which is a separate file driving the Resources page's
// enquiry chatbot question tree - that file is untouched by this module.
const fs = require("fs");
const path = require("path");
const { getSupabase } = require("./supabaseClient");

const SEED = path.join(__dirname, "..", "data", "resources-bench.json");
const FILE = process.env.RESOURCES_FILE || SEED;
try {
  if (FILE !== SEED) {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    if (!fs.existsSync(FILE) && fs.existsSync(SEED)) fs.copyFileSync(SEED, FILE);
  }
} catch (e) { console.warn("[resources] could not prepare", FILE, e.message); }

const AVAILABILITY = ["available", "placed", "on-bench"];
const CATEGORIES = ["salesforce", "marketing", "data-ai", "security", "erp", "other"];

const clip = (s, n) => String(s ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, n);
const list = (v, n, each) => (Array.isArray(v) ? v : String(v ?? "").split(/[,\n]/))
  .map((x) => clip(x, each)).filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).slice(0, n);
const toId = (v) => (Number.isFinite(Number(v)) && v !== "" && v != null ? Number(v) : undefined);

function normalise(o) {
  if (typeof o === "string") o = { role: o };
  return {
    id: toId(o.id),
    role: clip(o.role || o.title, 140),
    experience: clip(o.experience, 40),
    location: clip(o.location, 80),
    skills: list(o.skills, 20, 50),
    summary: clip(o.summary, 400),
    category: CATEGORIES.includes(o.category) ? o.category : "other",
    availability: AVAILABILITY.includes(o.availability) ? o.availability : "available",
    noticePeriod: clip(o.noticePeriod, 40),
    createdAt: o.createdAt || undefined,
    updatedAt: o.updatedAt || undefined,
  };
}

function validate(b) {
  const o = normalise(b);
  if (!o.role || o.role.length < 2) return { ok: false, error: "Please give the role/profile a name (at least 2 characters)." };
  if (!o.experience) return { ok: false, error: "Please add the experience level (e.g. \"3 years\")." };
  return { ok: true, value: o };
}

// ---------------- local-file fallback ----------------
function readFileRaw() {
  try { return JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { return { resources: [] }; }
}
function saveFileRaw(data) {
  const tmp = FILE + "." + process.pid + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n");
  fs.renameSync(tmp, FILE);
}
function nextLocalId(list) {
  return 1 + list.reduce((max, o) => Math.max(max, Number(o.id) || 0), 0);
}

// ---------------- Supabase row <-> resource shape ----------------
function rowToResource(r) {
  return normalise({
    id: r.id, role: r.role, experience: r.experience, location: r.location,
    skills: r.skills, summary: r.summary, category: r.category, availability: r.availability,
    noticePeriod: r.notice_period, createdAt: r.created_at, updatedAt: r.updated_at,
  });
}
// No id field here on purpose for inserts - Postgres assigns it (serial primary key).
function resourceToRow(o) {
  const row = {
    role: o.role, experience: o.experience, location: o.location,
    skills: o.skills, summary: o.summary, category: o.category, availability: o.availability,
    notice_period: o.noticePeriod, created_at: o.createdAt, updated_at: o.updatedAt,
  };
  if (o.id !== undefined) row.id = o.id;
  return row;
}

// ---------------- in-memory cache ----------------
let cache = [];

async function refresh() {
  const sb = getSupabase();
  if (sb) {
    const { data, error } = await sb.from("resources").select("*").order("created_at", { ascending: false });
    if (!error) { cache = (data || []).map(rowToResource).filter((o) => o.role); return; }
    console.error("[resources] Supabase read failed, using local file for this request:", error.message);
  }
  const raw = readFileRaw();
  cache = (raw.resources || []).map((o) => normalise(o)).filter((o) => o.role);
}

async function init() { await refresh(); }
function load() { return cache; }

async function create(body) {
  const v = validate(body); if (!v.ok) return v;
  const now = new Date().toISOString();
  const sb = getSupabase();
  if (sb) {
    const draft = { ...v.value, id: undefined, createdAt: now, updatedAt: now };
    const { data, error } = await sb.from("resources").insert(resourceToRow(draft)).select().single();
    if (error) return { ok: false, error: "Could not save this profile: " + error.message };
    await refresh();
    return { ok: true, resource: rowToResource(data) };
  }
  const data = readFileRaw();
  data.resources = data.resources || [];
  const o = { ...v.value, id: nextLocalId(data.resources), createdAt: now, updatedAt: now };
  data.resources.unshift(o);
  saveFileRaw(data);
  await refresh();
  return { ok: true, resource: o };
}

async function update(id, body) {
  const numId = toId(id);
  const existing = cache.find((o) => o.id === numId);
  if (!existing) return { ok: false, status: 404, error: "That profile no longer exists." };
  const v = validate({ ...existing, ...body, id: numId });
  if (!v.ok) return v;
  const o = { ...v.value, id: numId, createdAt: existing.createdAt, updatedAt: new Date().toISOString() };
  const sb = getSupabase();
  if (sb) {
    const { error } = await sb.from("resources").update(resourceToRow(o)).eq("id", numId);
    if (error) return { ok: false, error: "Could not save this profile: " + error.message };
  } else {
    const data = readFileRaw();
    const i = (data.resources || []).findIndex((x) => Number(x.id) === numId);
    if (i < 0) return { ok: false, status: 404, error: "That profile no longer exists." };
    data.resources[i] = o;
    saveFileRaw(data);
  }
  await refresh();
  return { ok: true, resource: o };
}

async function remove(id) {
  const numId = toId(id);
  const existing = cache.find((o) => o.id === numId);
  if (!existing) return { ok: false, status: 404, error: "That profile no longer exists." };
  const sb = getSupabase();
  if (sb) {
    const { error } = await sb.from("resources").delete().eq("id", numId);
    if (error) return { ok: false, error: "Could not delete this profile: " + error.message };
  } else {
    const data = readFileRaw();
    data.resources = (data.resources || []).filter((o) => Number(o.id) !== numId);
    saveFileRaw(data);
  }
  await refresh();
  return { ok: true };
}

const publicView = (o) => ({ id: o.id, role: o.role, experience: o.experience, location: o.location, skills: o.skills, summary: o.summary, category: o.category, availability: o.availability, noticePeriod: o.noticePeriod });

module.exports = { init, load, create, update, remove, publicView, AVAILABILITY, CATEGORIES, FILE };
