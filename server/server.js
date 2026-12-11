const path = require("path");
const config = require("../config");
const { validateLead } = require("./aiAgent");
const { createApp } = require("./app");
const { createMailer } = require("./mail");
const { createAdminStoreAuto } = require("./admin/adminStoreFactory");
const { createAdminAuth } = require("./admin/auth");
const { createGoogleClient } = require("./admin/googleClient");
const { buildStartupSummary } = require("./diagnostics");
const { createStore } = require("./storage");
const { createKnowledge } = require("./knowledge");
const { createLlm } = require("./knowledge/llm");
const { createAsk } = require("./knowledge/ask");
const openings = require("./openings");
const resourcesBench = require("./resources");
const { restoreIfMissingSync, startPeriodicBackup, backupNow: backupTalentDbNow } = require("./talent/db/supabaseBackup");
const { restoreIfMissingSync: restoreLeadsDir, startPeriodicBackup: startLeadsPeriodicBackup, backupNow: backupLeadsDirNow } = require("./storage/leadsBackup");

const leadsDir = process.env.LEADS_DIR || path.join(__dirname, "..", "leads");
const talentDbPath = config.TALENT_DB_PATH || path.join(__dirname, "..", "data", "talent", "talent.sqlite");

const mailer = createMailer(config);

// Leads submitted through the careers page (and their resume attachments) live as
// plain files under leadsDir - restore the latest Supabase backup over them before
// the store opens, then keep backing the folder up periodically (see shutdown()
// below for the save-on-exit side of this).
restoreLeadsDir(leadsDir);
const store = createStore({ type: config.STORAGE, dir: leadsDir });
startLeadsPeriodicBackup(leadsDir);

// "Ask a question" turns on by itself when data/knowledge has text files in it.
const knowledge = createKnowledge({ dir: config.KNOWLEDGE_DIR });
const ask = Object.assign(createAsk({ knowledge, llm: createLlm(), dailyLimit: config.LLM_DAILY_LIMIT }), { enabled: knowledge.enabled });

let talentIntake = null;
let talentRepo = null;
let talentAdmin = null;

function closeTalentDb() {
  if (talentRepo) {
    try {
      talentRepo.close();
    } catch (e) {
      console.error("Error closing talent database:", e && e.message);
    } finally {
      talentRepo = null;
    }
  }
}

function getRepository() {
  if (!talentRepo) {
    const fs = require("fs");
    const { DatabaseSync } = require("node:sqlite");
    const { SqliteTalentRepository } = require("./talent/repository/sqliteTalentRepository");
    const { runMigrations } = require("./talent/db/migrator");

    const dbPath = talentDbPath;
    const dbDir = path.dirname(dbPath);
    fs.mkdirSync(dbDir, { recursive: true });
    restoreIfMissingSync(dbPath);
    let db = null;
    try {
      db = new DatabaseSync(dbPath);
      db.exec("PRAGMA journal_mode = WAL;");
      db.exec("PRAGMA foreign_keys = ON;");
      runMigrations(db);
      talentRepo = new SqliteTalentRepository(db);
      startPeriodicBackup(dbPath);
    } catch (err) {
      if (db) {
        try { db.close(); } catch { /* ignore close error */ }
      }
      talentRepo = null;
      throw err;
    }
  }
  return talentRepo;
}

if (config.TALENT_INTAKE_ENABLED) {
  const { createTalentIntake } = require("./talent/intake");
  talentIntake = createTalentIntake({
    getRepository,
    leadsDir,
    logger: console,
    extractionEnabled: config.TALENT_EXTRACTION_ENABLED,
    profileEnabled: config.TALENT_PROFILE_ENABLED,
  });
}

if (config.TALENT_ADMIN_ENABLED) {
  if (config.TALENT_ADMIN_USE_LEADS_KEY && config.NODE_ENV !== "production") {
    console.warn("WARNING: TALENT_ADMIN_USE_LEADS_KEY=true � sharing ADMIN_KEY for talent admin routes (development only).");
  }
  if (process.env.TALENT_RESUMES_DIR) { try { require("fs").mkdirSync(process.env.TALENT_RESUMES_DIR, { recursive: true }); } catch (e) { console.warn("resumes folder:", e.message); } }
talentAdmin = { repo: getRepository(), managedDir: process.env.TALENT_RESUMES_DIR || null };
}

// Google sign-in for the admin panel: OFF unless ADMIN_GOOGLE_ENABLED=true. Uses its own small database.
let adminSessions = null;
let adminStore = null;
if (config.ADMIN_GOOGLE_ENABLED) {
  const missing = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "ADMIN_PUBLIC_URL", "INITIAL_OWNER_EMAIL"].filter((k) => !config[k]);
  if (missing.length) {
    console.error("Google sign-in is on but these settings are missing: " + missing.join(", "));
    process.exit(1);
  }
    adminStore = createAdminStoreAuto(config);
    Promise.resolve(adminStore.purgeExpiredSessions()).catch((e) => console.error("purge expired admin sessions failed:", e.message));
  adminSessions = createAdminAuth({ config, store: adminStore, google: createGoogleClient({ clientId: config.GOOGLE_CLIENT_ID, clientSecret: config.GOOGLE_CLIENT_SECRET }) });
}

const { app, resumePending, cleanup, stop } = createApp({ config, mailer, validateLead, store, ask, talentIntake, talentAdmin, adminSessions });

// Prime the openings/resources caches (from Supabase when configured, else the local file) before
// the server starts taking traffic, so the very first request already sees real data.
let server;
(async () => {
  await Promise.all([
    openings.init().catch((e) => console.error("openings init failed:", e.message)),
    resourcesBench.init().catch((e) => console.error("resources init failed:", e.message)),
  ]);
  server = app.listen(config.PORT, () => {
    console.log("Startup summary: " + buildStartupSummary(config, { envFileFound: config.ENV_FILE_FOUND, mailOn: Boolean(mailer) }));
    console.log(`Chatbot listening on port ${config.PORT} (mail: ${mailer ? "on" : "off"}, llm: ${process.env.LLM_API_KEY ? "on" : "off"}, storage: ${store.kind}, ask: ${knowledge.enabled ? knowledge.size + " passages" : "off"}, db: ${config.SUPABASE_URL ? "supabase" : "local file"})`);
  });
})();

resumePending().catch((e) => console.error("resume failed:", e.message));
cleanup().catch((e) => console.error("cleanup failed:", e.message));
const daily = setInterval(() => cleanup().catch((e) => console.error("cleanup failed:", e.message)), 24 * 60 * 60_000);
daily.unref();

// Backs up both the talent database and the leads folder, bounded to 8s so a slow
// or failed upload never blocks shutdown - the next periodic backup (or the next
// restore on startup) catches up if this one doesn't finish in time.
function backupEverythingBounded() {
  const backups = Promise.allSettled([
    backupTalentDbNow(talentDbPath),
    backupLeadsDirNow(leadsDir),
  ]);
  return Promise.race([backups, new Promise((resolve) => setTimeout(resolve, 8000))]);
}

function shutdown(signal) {
  console.log(`${signal} received, shutting down`);
  clearInterval(daily);
  stop();
  const finish = (code) => {
    backupEverythingBounded().finally(() => process.exit(code));
  };
  if (!server) {
    // Still starting up (awaiting openings/resources init) - nothing listening yet to close.
    closeTalentDb();
    if (adminStore) adminStore.close();
    finish(0);
    return;
  }
  server.close(() => {
    closeTalentDb();
    if (adminStore) adminStore.close();
    finish(0);
  });
  setTimeout(() => {
    closeTalentDb();
    finish(1);
  }, 10_000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));