// A stand-in for the Supabase JS client, for tests only. It understands the query-builder calls
// that server/assess/repo/supabaseRepo.js makes (from/select/insert/upsert/update/delete/eq/is/
// order/single) and answers them from an in-memory repo, returning { data, error } like the real
// client - including Postgres error codes (23505 unique, 23503 foreign key). Every query is logged
// in `calls` so tests can check what was sent.
const { createMemoryRepo } = require("../../../server/assess/repo/memoryRepo");

const PG_CODES = { conflict: "23505", not_found: "23503", invalid: "23514" };

function createFakeSupabase() {
  const repo = createMemoryRepo();
  const calls = [];
  let nextError = null;

  function from(table) {
    const q = { table, op: "select", match: {}, nullCols: [], order: null, single: false };
    const b = {
      select() { return b; },
      insert(row) { q.op = "insert"; q.row = row; return b; },
      upsert(row, opts = {}) { q.op = "upsert"; q.row = row; q.onConflict = opts.onConflict; return b; },
      update(patch) { q.op = "update"; q.patch = patch; return b; },
      delete() { q.op = "delete"; return b; },
      eq(col, val) { q.match[col] = val; return b; },
      is(col, val) {
        if (val !== null) throw new Error("fake only supports is(col, null)");
        q.match[col] = null; q.nullCols.push(col); return b;
      },
      order(col, opts = {}) { q.order = { orderBy: col, ascending: opts.ascending !== false }; return b; },
      single() { q.single = true; return b; },
      then(resolve, reject) { return run(q).then(resolve, reject); },
    };
    return b;
  }

  async function run(q) {
    calls.push(structuredClone(q));
    if (nextError) { const error = nextError; nextError = null; return { data: null, error }; }
    try {
      let data;
      if (q.op === "insert") data = await repo.insert(q.table, q.row);
      else if (q.op === "upsert") data = await repo.upsert(q.table, q.row, q.onConflict.split(","));
      else if (q.op === "update") data = await repo.update(q.table, q.match, q.patch);
      else if (q.op === "delete") {
        const rows = await repo.select(q.table, q.match);
        await repo.remove(q.table, q.match);
        data = rows.map((r) => ({ id: r.id }));
      } else data = await repo.select(q.table, q.match, q.order || {});
      return { data, error: null };
    } catch (e) {
      return { data: null, error: { code: PG_CODES[e.code] || "XX000", message: e.message } };
    }
  }

  return {
    from,
    calls,
    // Makes the next query fail with this Postgres-style error, e.g. { code: "08006", message: "down" }.
    failNext(error) { nextError = error; },
  };
}

module.exports = { createFakeSupabase };
