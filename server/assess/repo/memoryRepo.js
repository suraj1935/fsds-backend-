// In-memory tables, for local runs without Supabase and for tests. Nothing is saved to disk.
// Same small API as supabaseRepo.js, working on snake_case rows:
//   insert(table, row) -> row
//   upsert(table, row, conflictCols) -> row
//   select(table, match, { orderBy, ascending }) -> rows
//   update(table, match, patch) -> rows
//   remove(table, match) -> number removed
// match is { column: value }; a null value means "is null".
// Unique keys, foreign keys and on-delete cascade / set null follow repo/schema.js.
const crypto = require("crypto");
const SCHEMA = require("./schema");
const { AssessError } = require("../validate");

const copy = (v) => structuredClone(v);

function createMemoryRepo({ now = () => new Date().toISOString() } = {}) {
  const tables = Object.fromEntries(Object.keys(SCHEMA).map((t) => [t, []]));
  const nextId = Object.fromEntries(Object.keys(SCHEMA).map((t) => [t, 1]));

  const meta = (t) => {
    if (!SCHEMA[t]) throw new AssessError("storage", `Unknown table ${t}.`);
    return SCHEMA[t];
  };
  const matches = (row, match = {}) => Object.entries(match).every(([k, v]) => (v === null ? row[k] == null : row[k] === v));
  const sameKey = (a, b, cols) => cols.every((c) => a[c] != null && a[c] === b[c]);

  function checkUnique(t, row, ignoreId) {
    for (const cols of meta(t).unique) {
      if (tables[t].some((r) => r.id !== ignoreId && sameKey(r, row, cols))) {
        throw new AssessError("conflict", `${t}: a row with the same ${cols.join(", ")} already exists.`);
      }
    }
  }
  function checkRefs(t, row) {
    for (const ref of meta(t).refs) {
      const v = row[ref.col];
      if (v != null && !tables[ref.table].some((r) => r.id === v)) {
        throw new AssessError("not_found", `${t}.${ref.col}: ${ref.table} ${v} does not exist.`);
      }
    }
  }

  function insert(t, row) {
    const m = meta(t);
    const ts = now();
    const r = { ...copy(row) };
    r.id = m.id === "uuid" ? crypto.randomUUID() : nextId[t];
    for (const col of ["created_at", "updated_at"]) if (r[col] === undefined) r[col] = ts;
    checkUnique(t, r);
    checkRefs(t, r);
    if (m.id === "int") nextId[t]++;
    tables[t].push(r);
    return copy(r);
  }

  function upsert(t, row, conflictCols) {
    const existing = tables[t].find((r) => sameKey(r, row, conflictCols));
    if (!existing) return insert(t, row);
    const next = { ...existing, ...copy(row), id: existing.id, created_at: existing.created_at };
    checkUnique(t, next, existing.id);
    checkRefs(t, next);
    Object.assign(existing, next);
    return copy(existing);
  }

  function select(t, match = {}, { orderBy, ascending = true } = {}) {
    meta(t);
    const rows = tables[t].filter((r) => matches(r, match)).map(copy);
    if (orderBy) {
      rows.sort((a, b) => {
        const x = a[orderBy], y = b[orderBy];
        const c = x < y ? -1 : x > y ? 1 : 0;
        return ascending ? c : -c;
      });
    }
    return rows;
  }

  function update(t, match, patch) {
    const hits = tables[t].filter((r) => matches(r, match));
    for (const r of hits) {
      const next = { ...r, ...copy(patch), id: r.id };
      checkUnique(t, next, r.id);
      checkRefs(t, next);
      Object.assign(r, next);
    }
    return hits.map(copy);
  }

  function remove(t, match) {
    meta(t);
    const gone = tables[t].filter((r) => matches(r, match));
    if (!gone.length) return 0;
    const ids = new Set(gone.map((r) => r.id));
    tables[t] = tables[t].filter((r) => !ids.has(r.id));
    // Follow foreign keys that point at the removed rows.
    for (const [child, m] of Object.entries(SCHEMA)) {
      for (const ref of m.refs) {
        if (ref.table !== t) continue;
        for (const id of ids) {
          if (ref.onDelete === "cascade") remove(child, { [ref.col]: id });
          else for (const r of tables[child]) if (r[ref.col] === id) r[ref.col] = null;
        }
      }
    }
    return gone.length;
  }

  // All functions are async so callers treat both repos the same way.
  const wrap = (fn) => async (...args) => fn(...args);
  return {
    kind: "memory",
    insert: wrap(insert),
    upsert: wrap(upsert),
    select: wrap(select),
    update: wrap(update),
    remove: wrap(remove),
  };
}

module.exports = { createMemoryRepo };
