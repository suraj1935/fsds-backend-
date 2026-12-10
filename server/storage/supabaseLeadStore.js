// Supabase-backed version of the leads store (careers-page and chatbot applications).
// Same contract as fileStore.js (see server/storage/index.js): saveLead, getLead, updateLead,
// replaceLead, readAttachment, listLeadIds, cleanup. Records are kept whole as JSONB (same shape
// the app already builds in server/app.js), with a few columns duplicated out for indexing/lookup.
// Attachments (resumes) go to a Supabase Storage bucket instead of local disk.
const path = require("path");
const { getSupabase } = require("../supabaseClient");

const BUCKET = process.env.LEADS_BUCKET || "lead-attachments";

function attachmentPath(leadId, storedName) {
  return `${leadId}/${storedName}`;
}

function leadToRow(record) {
  return {
    id: record.id,
    topic: record.topic || null,
    source: record.source || null,
    email: record.email || null,
    status: record.status || null,
    received_at: record.receivedAt || null,
    data: record,
    updated_at: new Date().toISOString(),
  };
}

function createSupabaseLeadStore() {
  const sb = getSupabase();
  if (!sb) return null;

  async function upsertLeadRow(record) {
    const { error } = await sb.from("leads").upsert(leadToRow(record), { onConflict: "id" });
    if (error) throw new Error("Could not save the lead: " + error.message);
  }

  async function uploadAttachment(leadId, storedName, buffer) {
    const { error } = await sb.storage.from(BUCKET).upload(attachmentPath(leadId, storedName), buffer, {
      upsert: true,
      contentType: "application/octet-stream",
    });
    if (error) throw new Error("Could not store the attachment: " + error.message);
  }

  async function removeAttachments(paths) {
    if (!paths.length) return;
    await sb.storage.from(BUCKET).remove(paths);
  }

  return {
    kind: "supabase",

    async saveLead(record, attachments = []) {
      const stored = [];
      for (let i = 0; i < attachments.length; i++) {
        const storedName = `${record.id}_${i}${attachments[i].ext}`;
        await uploadAttachment(record.id, storedName, attachments[i].buffer);
        stored.push({ name: attachments[i].name, stored: storedName });
      }
      record.files = stored;
      await upsertLeadRow(record);
      return record;
    },

    async replaceLead(record, attachments = [], drop = []) {
      const stored = [];
      for (let i = 0; i < attachments.length; i++) {
        const storedName = `${record.id}_r${record.attempts}_${i}${attachments[i].ext}`;
        await uploadAttachment(record.id, storedName, attachments[i].buffer);
        stored.push({ name: attachments[i].name, stored: storedName });
      }
      record.files = stored;
      await upsertLeadRow(record);
      if (drop.length) {
        await removeAttachments(drop.map((f) => attachmentPath(record.id, path.basename(f.stored)))).catch(() => { /* best effort */ });
      }
      return record;
    },

    async getLead(id) {
      const { data, error } = await sb.from("leads").select("data").eq("id", id).maybeSingle();
      if (error || !data) return null;
      return data.data;
    },

    async updateLead(id, record) {
      await upsertLeadRow({ ...record, id });
    },

    async readAttachment(record, file) {
      const { data, error } = await sb.storage.from(BUCKET).download(attachmentPath(record.id, path.basename(file.stored)));
      if (error || !data) throw new Error("Could not read the attachment" + (error ? ": " + error.message : ""));
      return Buffer.from(await data.arrayBuffer());
    },

    async listLeadIds() {
      const { data, error } = await sb.from("leads").select("id");
      if (error) return [];
      return (data || []).map((r) => r.id);
    },

    async cleanup(retentionDays) {
      const cutoff = new Date(Date.now() - retentionDays * 86_400_000).toISOString();
      const { data, error } = await sb.from("leads").select("id, data").lt("received_at", cutoff);
      if (error || !data || !data.length) return 0;
      const paths = [];
      for (const row of data) {
        const files = (row.data && row.data.files) || [];
        for (const f of files) paths.push(attachmentPath(row.id, path.basename(f.stored)));
      }
      if (paths.length) await removeAttachments(paths).catch(() => { /* best effort */ });
      const ids = data.map((r) => r.id);
      const { error: delErr } = await sb.from("leads").delete().in("id", ids);
      if (delErr) return 0;
      return ids.length;
    },
  };
}

module.exports = { createSupabaseLeadStore };