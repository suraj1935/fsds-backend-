// Entry point for the assess module.
//
//   const { createAssessStore } = require("./assess");
//   const store = createAssessStore();               // Supabase if configured, else in memory
//   const store = createAssessStore({ supabase: null }); // always in memory (tests, local runs)
//   const store = createAssessStore({ supabase: client }); // a given client
//
// The in-memory store keeps nothing after the process stops: it is for local runs and tests only.
const { getSupabase } = require("../supabaseClient");
const { createStore } = require("./store");
const { createMemoryRepo } = require("./repo/memoryRepo");
const { createSupabaseRepo } = require("./repo/supabaseRepo");

function createAssessStore({ supabase, now } = {}) {
  const sb = supabase === undefined ? getSupabase() : supabase;
  const repo = sb ? createSupabaseRepo(sb) : createMemoryRepo(now ? { now } : undefined);
  return createStore(repo, now ? { now } : undefined);
}

module.exports = {
  createAssessStore,
  ...require("./validate"),
  ...require("./invite"),
  rules: require("./rules"),
  seed: require("./seed"),
};
