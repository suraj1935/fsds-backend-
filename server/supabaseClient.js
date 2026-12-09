// A single shared Supabase client, used only server-side.
// Returns null when SUPABASE_URL / SUPABASE_SERVICE_KEY are not set, so every caller can fall back
// to the old local-file behaviour without extra config - this keeps local dev working with zero setup.
const config = require("../config");

let client = null;
let triedLoad = false;
let createClient = null;

function getSupabase() {
  if (client) return client;
  if (!config.SUPABASE_URL || !config.SUPABASE_SERVICE_KEY) return null;
  if (!triedLoad) {
    triedLoad = true;
    try {
      ({ createClient } = require("@supabase/supabase-js"));
    } catch (e) {
      console.error("[supabase] @supabase/supabase-js is not installed (run npm install). Falling back to local files.", e.message);
      return null;
    }
  }
  if (!createClient) return null;
  client = createClient(config.SUPABASE_URL, config.SUPABASE_SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}

module.exports = { getSupabase };
