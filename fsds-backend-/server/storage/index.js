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

function createStore({ type = "file", dir }) {
  if (type === "file") return createFileStore({ dir });
  if (type === "memory") return createMemoryStore();
  throw new Error(`Unknown STORAGE "${type}". Use "file", or add your own store in server/storage/index.js`);
}

module.exports = { createStore, createFileStore, createMemoryStore };
