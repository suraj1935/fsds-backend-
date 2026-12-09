// Stores each lead as <id>.json plus its attachments as <id>_<n><ext> in one folder.
// This is the default. A database store only has to offer the same methods (see index.js).
const fs = require("fs");
const fsp = fs.promises;
const path = require("path");

function createFileStore({ dir }) {
  fs.mkdirSync(dir, { recursive: true });
  const recPath = (id) => path.join(dir, id + ".json");
  // Write to a temp file, then rename: a crash or a reader never sees half a record.
  async function writeJson(file, obj) {
    const tmp = file + ".tmp";
    await fsp.writeFile(tmp, JSON.stringify(obj, null, 2));
    await fsp.rename(tmp, file);
  }
  const safeId = (id) => /^[A-Za-z0-9-]+$/.test(String(id)) ? String(id) : null;

  return {
    kind: "file",

    // attachments: [{ name, ext, buffer }]. Fills record.files and saves everything.
    async saveLead(record, attachments = []) {
      const stored = [];
      for (let i = 0; i < attachments.length; i++) {
        const storedName = `${record.id}_${i}${attachments[i].ext}`;
        await fsp.writeFile(path.join(dir, storedName), attachments[i].buffer);
        stored.push({ name: attachments[i].name, stored: storedName });
      }
      record.files = stored;
      await writeJson(recPath(record.id), record);
      return record;
    },

    // Same id, newer application. New files get new names; the ones listed in `drop` are deleted afterwards.
    async replaceLead(record, attachments = [], drop = []) {
      const stored = [];
      for (let i = 0; i < attachments.length; i++) {
        const storedName = `${record.id}_r${record.attempts}_${i}${attachments[i].ext}`;
        await fsp.writeFile(path.join(dir, storedName), attachments[i].buffer);
        stored.push({ name: attachments[i].name, stored: storedName });
      }
      record.files = stored;
      await writeJson(recPath(record.id), record);
      for (const f of drop) { try { await fsp.unlink(path.join(dir, path.basename(f.stored))); } catch { /* already gone */ } }
      return record;
    },

    async getLead(id) {
      if (!safeId(id)) return null;
      try { return JSON.parse(await fsp.readFile(recPath(id), "utf8")); } catch { return null; }
    },

    async updateLead(id, record) {
      if (!safeId(id)) return;
      await writeJson(recPath(id), record);
    },

    async readAttachment(record, file) {
      return fsp.readFile(path.join(dir, path.basename(file.stored)));
    },

    async listLeadIds() {
      return (await fsp.readdir(dir)).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
    },

    // Delete leads and attachments older than retentionDays. Returns how many files were removed.
    async cleanup(retentionDays) {
      const cutoff = Date.now() - retentionDays * 86_400_000;
      let removed = 0;
      for (const f of await fsp.readdir(dir)) {
        const p = path.join(dir, f);
        try {
          const st = await fsp.stat(p);
          if (st.isFile() && st.mtimeMs < cutoff) { await fsp.unlink(p); removed++; }
        } catch { /* file vanished */ }
      }
      return removed;
    },
  };
}

module.exports = { createFileStore };
