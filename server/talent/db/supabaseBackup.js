"use strict";

// Backs up and restores the Talent Intelligence SQLite file (talent.sqlite) using
// Supabase Storage, so the data survives Render's ephemeral filesystem across
// redeploys and restarts. Uses the same SUPABASE_URL / SUPABASE_SERVICE_KEY as
// the rest of the app (see config.js, server/supabaseClient.js).
//
// This does NOT change how the rest of the app talks to the SQLite database -
// it only restores the file before it is first opened, and separately,
// periodically and on shutdown, uploads it back up. Everything else stays
// exactly as synchronous as before.

const fs = require("fs");
const { execFileSync } = require("child_process");
const config = require("../../../config");

const BUCKET = process.env.TALENT_DB_BACKUP_BUCKET || "talent-backups";
const OBJECT_PATH = "talent.sqlite";

function backupConfigured() {
  return Boolean(config.SUPABASE_URL && config.SUPABASE_SERVICE_KEY);
}

function objectUrl() {
  return config.SUPABASE_URL + "/storage/v1/object/" + BUCKET + "/" + OBJECT_PATH;
}

// Runs once, synchronously, before the SQLite file is opened. ALWAYS tries to
// pull the latest backup from Supabase Storage and use it, overwriting any
// local file that might already be sitting on disk - Render's build cache can
// leave a stale copy behind even after a file stops being tracked in git, so
// "restore only if missing" is not reliable here. If no backup exists yet
// (first-ever deploy) or Supabase isn't configured, falls back to whatever is
// already present locally (or a fresh DB, if nothing is present either).
function restoreIfMissingSync(dbPath) {
  if (!backupConfigured()) {
    if (!fs.existsSync(dbPath)) {
      console.warn("[talent-backup] SUPABASE_URL/SUPABASE_SERVICE_KEY not set - skipping restore, starting with a fresh local database.");
    }
    return;
  }
  const tmpPath = dbPath + ".download";
  try {
    execFileSync("curl", [
      "-sf",
      "-o", tmpPath,
      "-H", "apikey: " + config.SUPABASE_SERVICE_KEY,
      "-H", "Authorization: Bearer " + config.SUPABASE_SERVICE_KEY,
      objectUrl(),
    ], { stdio: ["ignore", "ignore", "pipe"] });
    fs.renameSync(tmpPath, dbPath);
    console.log("[talent-backup] Restored talent.sqlite from Supabase Storage backup.");
  } catch (e) {
    try { fs.unlinkSync(tmpPath); } catch { /* nothing partial to clean up */ }
    if (fs.existsSync(dbPath)) {
      console.warn("[talent-backup] Could not fetch a Supabase backup - keeping whatever local database file is already present.");
    } else {
      console.warn("[talent-backup] No existing backup restored (first deploy, or restore failed) - starting with a fresh local database.");
    }
  }
}

// Uploads the current SQLite file to Supabase Storage, overwriting the previous backup.
async function backupNow(dbPath) {
  if (!backupConfigured()) return;
  if (!fs.existsSync(dbPath)) return;
  try {
    const data = fs.readFileSync(dbPath);
    const res = await fetch(objectUrl(), {
      method: "POST",
      headers: {
        "apikey": config.SUPABASE_SERVICE_KEY,
        "Authorization": "Bearer " + config.SUPABASE_SERVICE_KEY,
        "Content-Type": "application/octet-stream",
        "x-upsert": "true",
      },
      body: data,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.error("[talent-backup] Backup upload failed:", res.status, body);
    }
  } catch (e) {
    console.error("[talent-backup] Backup upload failed:", e.message);
  }
}

function startPeriodicBackup(dbPath, intervalMs) {
  if (!backupConfigured()) return;
  const ms = intervalMs || 2 * 60 * 1000;
  const timer = setInterval(() => { backupNow(dbPath); }, ms);
  if (timer.unref) timer.unref();
}

function registerShutdownBackup(dbPath) {
  if (!backupConfigured()) return;
  const handler = () => {
    const timeout = setTimeout(() => process.exit(0), 8000);
    backupNow(dbPath).finally(() => { clearTimeout(timeout); process.exit(0); });
  };
  process.on("SIGTERM", handler);
  process.on("SIGINT", handler);
}

module.exports = { restoreIfMissingSync, backupNow, startPeriodicBackup, registerShutdownBackup };