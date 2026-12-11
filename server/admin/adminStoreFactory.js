"use strict";

// Picks the admin store: Supabase when SUPABASE_URL / SUPABASE_SERVICE_KEY are set, else the
// local SQLite file (same fallback pattern as server/storage/index.js uses for leads).
const { openAdminDb, createAdminStore: createSqliteAdminStore } = require("./store");
const { createSupabaseAdminStore } = require("./supabaseAdminStore");

function createAdminStoreAuto(config) {
  const supabaseStore = createSupabaseAdminStore();
  if (supabaseStore) return supabaseStore;
  return createSqliteAdminStore(openAdminDb(config.ADMIN_DB_PATH));
}

module.exports = { createAdminStoreAuto };
