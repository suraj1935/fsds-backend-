const path = require("path");
const nodemailer = require("nodemailer");
const config = require("../config");
const { validateLead } = require("./aiAgent");
const { createApp } = require("./app");
const { createStore } = require("./storage");
const { createKnowledge } = require("./knowledge");
const { createLlm } = require("./knowledge/llm");
const { createAsk } = require("./knowledge/ask");

const leadsDir = process.env.LEADS_DIR || path.join(__dirname, "..", "leads");

let mailer = null;
if (config.SMTP_HOST && config.SMTP_USER && config.SMTP_PASS) {
  const transport = nodemailer.createTransport({
    host: config.SMTP_HOST,
    port: Number(config.SMTP_PORT),
    secure: Number(config.SMTP_PORT) === 465,
    auth: { user: config.SMTP_USER, pass: config.SMTP_PASS },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  mailer = { send: (m) => transport.sendMail(m) };
}

const store = createStore({ type: config.STORAGE, dir: leadsDir });

// "Ask a question" turns on by itself when data/knowledge has text files in it.
const knowledge = createKnowledge({ dir: config.KNOWLEDGE_DIR });
const ask = Object.assign(createAsk({ knowledge, llm: createLlm(), dailyLimit: config.LLM_DAILY_LIMIT }), { enabled: knowledge.enabled });

let talentIntake = null;
let talentRepo = null;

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

if (config.TALENT_INTAKE_ENABLED) {
  const { createTalentIntake } = require("./talent/intake");
  const getRepository = () => {
    if (!talentRepo) {
      const fs = require("fs");
      const { DatabaseSync } = require("node:sqlite");
      const { SqliteTalentRepository } = require("./talent/repository/sqliteTalentRepository");
      const { runMigrations } = require("./talent/db/migrator");

      const dbDir = path.join(__dirname, "..", "data", "talent");
      fs.mkdirSync(dbDir, { recursive: true });
      const dbPath = path.join(dbDir, "talent.sqlite");
      let db = null;
      try {
        db = new DatabaseSync(dbPath);
        db.exec("PRAGMA journal_mode = WAL;");
        db.exec("PRAGMA foreign_keys = ON;");
        runMigrations(db);
        talentRepo = new SqliteTalentRepository(db);
      } catch (err) {
        if (db) {
          try { db.close(); } catch { /* ignore close error */ }
        }
        talentRepo = null;
        throw err;
      }
    }
    return talentRepo;
  };

  talentIntake = createTalentIntake({
    getRepository,
    leadsDir,
    logger: console,
    extractionEnabled: config.TALENT_EXTRACTION_ENABLED,
    profileEnabled: config.TALENT_PROFILE_ENABLED,
  });
}

const { app, resumePending, cleanup, stop } = createApp({ config, mailer, validateLead, store, ask, talentIntake });

const server = app.listen(config.PORT, () => {
  console.log(`Chatbot listening on port ${config.PORT} (mail: ${mailer ? "on" : "off"}, llm: ${process.env.LLM_API_KEY ? "on" : "off"}, storage: ${store.kind}, ask: ${knowledge.enabled ? knowledge.size + " passages" : "off"})`);
});

resumePending().catch((e) => console.error("resume failed:", e.message));
cleanup().catch((e) => console.error("cleanup failed:", e.message));
const daily = setInterval(() => cleanup().catch((e) => console.error("cleanup failed:", e.message)), 24 * 60 * 60_000);
daily.unref();

function shutdown(signal) {
  console.log(`${signal} received, shutting down`);
  clearInterval(daily);
  stop();
  server.close(() => {
    closeTalentDb();
    process.exit(0);
  });
  setTimeout(() => {
    closeTalentDb();
    process.exit(1);
  }, 10_000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
