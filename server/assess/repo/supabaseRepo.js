// Supabase (Postgres) tables for the assess module. Same small API as memoryRepo.js.
// Takes a client from server/supabaseClient.js (service_role, server only). Ids, timestamps,
// unique keys and cascades are left to the database (supabase/migrations/001_assess.sql).
const { AssessError } = require("../validate");

// Postgres error codes -> AssessError codes. The database message is kept for the server log,
// but routes should show the user a plain message of their own.
function toAssessError(error, what) {
  const code = error && error.code;
  const kind = code === "23505" ? "conflict"
    : code === "23503" ? "not_found"
    : code === "23514" || code === "22P02" || code === "23502" ? "invalid"
    : "storage";
  return new AssessError(kind, `${what}: ${(error && error.message) || "unknown database error"}`);
}

function applyMatch(q, match = {}) {
  for (const [k, v] of Object.entries(match)) q = v === null ? q.is(k, null) : q.eq(k, v);
  return q;
}

function createSupabaseRepo(sb) {
  if (!sb || typeof sb.from !== "function") throw new AssessError("config", "A Supabase client is required.");

  async function run(query, what) {
    const { data, error } = await query;
    if (error) throw toAssessError(error, what);
    return data;
  }

  return {
    kind: "supabase",

    insert(t, row) {
      return run(sb.from(t).insert(row).select().single(), `Could not save to ${t}`);
    },

    upsert(t, row, conflictCols) {
      return run(sb.from(t).upsert(row, { onConflict: conflictCols.join(",") }).select().single(), `Could not save to ${t}`);
    },

    async select(t, match = {}, { orderBy, ascending = true } = {}) {
      let q = applyMatch(sb.from(t).select("*"), match);
      if (orderBy) q = q.order(orderBy, { ascending });
      return (await run(q, `Could not read ${t}`)) || [];
    },

    async update(t, match, patch) {
      return (await run(applyMatch(sb.from(t).update(patch), match).select(), `Could not update ${t}`)) || [];
    },

    async remove(t, match) {
      const rows = await run(applyMatch(sb.from(t).delete(), match).select("id"), `Could not delete from ${t}`);
      return (rows || []).length;
    },
  };
}

module.exports = { createSupabaseRepo, toAssessError };
