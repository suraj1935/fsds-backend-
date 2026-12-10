"use strict";

// Backs up and restores the whole leads directory (one JSON file plus attachment
// files per application, written by server/storage/fileStore.js) using Supabase
// Storage, so applications submitted through the careers page survive Render's
// ephemeral filesystem across redeploys and restarts. Mirrors
// server/talent/db/supabaseBackup.js, but packs a directory instead of a single
// database file - nothing about how leads are read or written elsewhere changes.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const config = require("../../config");

const BUCKET = process.env.LEADS_BACKUP_BUCKET || "leads-backups";
const OBJECT_PATH = "leads.tar.gz";

function backupConfigured() {
  return Boolean(config.SUPABASE_URL && config.SUPABASE_SERVICE_KEY);
}

function objectUrl() {
  return config.SUPABASE_URL + "/storage/v1/object/" + BUCKET + "/" + OBJECT_PATH;
}

function restoreIfMissingSync(dir) {
  fs.mkdirSync(dir, { recursive: true });
  if (!backupConfigured()) {
    console.warn("[leads-backup] SUPABASE_URL/SUPABASE_SERVICE_KEY not set - skipping restore, starting with whatever leads are already on disk.");
    return;
  }
  const tmpPath = path.join(os.tmpdir(), "leads-restore-" + Date.now() + ".tar.gz");
  try {
    execFileSync("curl", [
      "-sf",
      "-o", tmpPath,
      "-H", "apikey: " + config.SUPABASE_SERVICE_KEY,
      "-H", "Authorization: Bearer " + config.SUPABASE_SERVICE_KEY,
      objectUrl(),
    ], { stdio: ["ignore", "ignore", "pipe"] });
    execFileSync("tar", ["-xzf", tmpPath, "-C", dir], { stdio: ["ignore", "ignore", "pipe"] });
    console.log("[leads-backup] Restored leads from Supabase Storage backup.");
  } catch (e) {
    console.warn("[leads-backup] No existing backup restored (first deploy, or restore failed) - starting with whatever leads are already on disk.");
  } finally {
    try { fs.unlinkSync(tmpPath); } catch { /* nothing to clean up */ }
  }
}

async function backupNow(dir) {
  if (!backupConfigured()) return;
  if (!fs.existsSync(dir)) return;
  const tmpPath = path.join(os.tmpdir(), "leads-backup-" + Date.now() + ".tar.gz");
  try {
    execFileSync("tar", ["-czf", tmpPath, "-C", dir, "."], { stdio: ["ignore", "ignore", "pipe"] });
    const data = fs.readFileSync(tmpPath);
    const res = await fetch(objectUrl(), {
      method: "POST",
      headers: {
        "apikey": config.SUPABASE_SERVICE_KEY,
        "Authorization": "Bearer " + config.SUPABASE_SERVICE_KEY,
        "Content-Type": "application/gzip",
        "x-upsert": "true",
      },
      body: data,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.error("[leads-backup] Backup upload failed:", res.status, body);
    }
  } catch (e) {
    console.error("[leads-backup] Backup upload failed:", e.message);
  } finally {
    try { fs.unlinkSync(tmpPath); } catch { /* nothing to clean up */ }
  }
}

function startPeriodicBackup(dir, intervalMs) {
  if (!backupConfigured()) return;
  const ms = intervalMs || 2 * 60 * 1000;
  const timer = setInterval(() => { backupNow(dir); }, ms);
  if (timer.unref) timer.unref();
}

module.exports = { restoreIfMissingSync, backupNow, startPeriodicBackup };