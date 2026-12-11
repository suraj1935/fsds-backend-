// Keeps leads in memory only. Used by tests, and a handy template for writing a database store.
function createMemoryStore() {
  const leads = new Map();
  const blobs = new Map();
  return {
    kind: "memory",
    async saveLead(record, attachments = []) {
      record.files = attachments.map((a, i) => {
        const stored = `${record.id}_${i}${a.ext}`;
        blobs.set(stored, a.buffer);
        return { name: a.name, stored };
      });
      leads.set(record.id, JSON.stringify(record));
      return record;
    },
    async replaceLead(record, attachments = [], drop = []) {
      record.files = attachments.map((a, i) => {
        const stored = `${record.id}_r${record.attempts}_${i}${a.ext}`;
        blobs.set(stored, a.buffer);
        return { name: a.name, stored };
      });
      leads.set(record.id, JSON.stringify(record));
      drop.forEach((f) => blobs.delete(f.stored));
      return record;
    },
    async getLead(id) { return leads.has(id) ? JSON.parse(leads.get(id)) : null; },
    async updateLead(id, record) { if (leads.has(id)) leads.set(id, JSON.stringify(record)); },
    async readAttachment(record, file) { return blobs.get(file.stored); },
    async listLeadIds() { return [...leads.keys()]; },
    async cleanup(retentionDays) {
      const cutoff = Date.now() - retentionDays * 86_400_000;
      let removed = 0;
      for (const [id, json] of [...leads]) {
        const r = JSON.parse(json);
        if (new Date(r.receivedAt).getTime() < cutoff) {
          (r.files || []).forEach((f) => blobs.delete(f.stored));
          leads.delete(id); removed++;
        }
      }
      return removed;
    },
    _size: () => leads.size,
  };
}
module.exports = { createMemoryStore };
