// Choose where leads are kept. Set STORAGE in the environment (default "file").
//
// To use a database, add server/storage/dbStore.js that exports createDbStore(config) returning an object with
// exactly these async methods, then add a line for it in createStore below:
//   saveLead(record, attachments)   attachments = [{ name, ext, buffer }]. Must set record.files = [{ name, stored }]
//   getLead(id)                     returns the record or null
//   updateLead(id, record)          replaces the record (used for emailStatus changes)
//   replaceLead(record, attachments, drop)  a newer application under the same id; `drop` lists old files to delete
//   readAttachment(record, file)    returns a Buffer for one entry of record.files
//   listLeadIds()                   ids of all leads (used to retry unsent emails after a restart)
//   cleanup(retentionDays)          deletes older leads, returns how many were removed
// memoryStore.js in this folder is a short working example of the same methods.
const { createFileStore } = require("./fileStore");
const { createMemoryStore } = require("./memoryStore");
const { createSupabaseLeadStore } = require("./supabaseLeadStore");

// Supabase, when SUPABASE_URL / SUPABASE_SERVICE_KEY are set, takes priority over "file" - same
// convention as server/openings.js and server/resources.js, so this needs no separate env switch:
// once the leads table + lead-attachments bucket exist, leads start saving there automatically.
// Pass type: "memory" explicitly (tests) to bypass Supabase even when it's configured.
function createStore({ type = "file", dir } = {}) {
  if (type === "memory") return createMemoryStore();
  const supabaseStore = createSupabaseLeadStore();
  if (supabaseStore) return supabaseStore;
  if (type === "file") return createFileStore({ dir });
  throw new Error(`Unknown STORAGE "${type}". Use "file", "memory", or add your own store in server/storage/index.js`);
}

module.exports = { createStore, createFileStore, createMemoryStore, createSupabaseLeadStore };