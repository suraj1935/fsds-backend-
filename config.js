// All settings come from environment variables. No secret lives in this file.
// Passwords and API keys (SMTP_PASS, LLM_API_KEY) go in .env only, never here.
// Locally you can put them in a .env file next to this one (see .env.example).
const fs = require("fs");
const { normalizeKey } = require("./server/keys");
const path = require("path");

let envFileFound = false;
try {
  const envFile = path.join(__dirname, ".env");
  envFileFound = fs.existsSync(envFile);
  if (envFileFound && typeof process.loadEnvFile === "function") process.loadEnvFile(envFile);
} catch (e) {
  console.warn("Could not read .env:", e.message);
}

const env = process.env;
const isProd = env.NODE_ENV === "production";

function parseTruthyEnv(val) {
  if (!val) return false;
  const s = String(val).trim().toLowerCase();
  return s === "true" || s === "1" || s === "yes" || s === "on";
}

const config = {
  NODE_ENV: env.NODE_ENV || "development",
  PORT: Number(env.PORT) || 3039,
  // Comma separated list of site origins allowed to use the widget, e.g. "https://yourcompany.com,https://www.yourcompany.com"
  ALLOWED_ORIGINS: env.ALLOWED_ORIGINS || (isProd ? "" : "*"),
  TRUST_PROXY: env.TRUST_PROXY || "1",
  LEAD_TO: env.LEAD_TO || "xyzsuraj2019@gmail.com",
  SMTP_HOST: env.SMTP_HOST || "smtp.gmail.com",
  SMTP_PORT: env.SMTP_PORT || "465",
  SMTP_USER: env.SMTP_USER || "xyzsuraj2019@gmail.com",
  SMTP_PASS: env.SMTP_PASS || "",
  // Supabase (Postgres): where job openings and the resources bench are kept, so the data survives
  // every Render redeploy/restart instead of living only in the service's own (ephemeral) disk.
  // SUPABASE_SERVICE_KEY must be the project's "service_role" key, never the anon/public key, and
  // must never be sent to the browser - it is used only here, on the server.
  // Leave both unset to fall back to the old local-file behaviour (fine for local dev, not for Render).
  SUPABASE_URL: env.SUPABASE_URL || "",
  SUPABASE_SERVICE_KEY: env.SUPABASE_SERVICE_KEY || "",
  // Assessments: secret for hashing invite codes (server/assess/invite.js). Value goes in .env only.
  ASSESS_INVITE_PEPPER: env.ASSESS_INVITE_PEPPER || "",
  // Keep leads for life: 36500 days is 100 years. (0 does not work, it falls back to the default.)
  LEADS_RETENTION_DAYS: Number(env.LEADS_RETENTION_DAYS) || 36500,
  RATE_BURST_MAX: Number(env.RATE_BURST_MAX) || 3,
  RATE_HOURLY_MAX: Number(env.RATE_HOURLY_MAX) || 20,
  ASK_RATE_MAX: Number(env.ASK_RATE_MAX) || 30,
  // Where leads are kept: "file" (default). See server/storage/index.js to add a database.
  // Access key for the owner's lead dashboard at /leads. Leave empty to switch the dashboard off. Put it in .env only.
  ADMIN_KEY: normalizeKey(env.ADMIN_KEY),
  STORAGE: env.STORAGE || "file",
  // Text files the chatbot may answer questions from. Empty folder = "Ask a question" stays off.
  KNOWLEDGE_DIR: env.KNOWLEDGE_DIR || path.join(__dirname, "data", "knowledge"),
  // Most language-model calls per day for answering questions (the free plan has a quota).
  LLM_DAILY_LIMIT: Number(env.LLM_DAILY_LIMIT) || 200,
  // Career Genie questions on the careers form. OFF by default. Uses the LLM_* settings; only the public role details are sent.
  GENIE_QUESTIONS_ENABLED: parseTruthyEnv(env.GENIE_QUESTIONS_ENABLED),
  GENIE_DAILY_LIMIT: Number(env.GENIE_DAILY_LIMIT) || 100,
  INTERVIEW_AI_ENABLED: parseTruthyEnv(env.INTERVIEW_AI_ENABLED),
  INTERVIEW_AI_DAILY_LIMIT: Number(env.INTERVIEW_AI_DAILY_LIMIT) || 200,
  // Talent Intelligence Foundation: enables resume intake hook from Jobs leads. Default is false.
  TALENT_INTAKE_ENABLED: parseTruthyEnv(env.TALENT_INTAKE_ENABLED),
  // Talent Text Extraction Pipeline: enables asynchronous text extraction from resumes. Default is false.
  TALENT_EXTRACTION_ENABLED: parseTruthyEnv(env.TALENT_EXTRACTION_ENABLED),
  // Talent Candidate Profile Extraction: enables rule-based skills and candidate profile extraction. Default is false.
  TALENT_PROFILE_ENABLED: parseTruthyEnv(env.TALENT_PROFILE_ENABLED),
  // Talent Admin Backend (Step 10b): OFF by default unless TALENT_ADMIN_ENABLED=true and TALENT_ADMIN_KEY (>=24 chars) is set.
  TALENT_ADMIN_ENABLED: parseTruthyEnv(env.TALENT_ADMIN_ENABLED),
  TALENT_ADMIN_KEY: normalizeKey(env.TALENT_ADMIN_KEY),
  TALENT_ADMIN_USE_LEADS_KEY: parseTruthyEnv(env.TALENT_ADMIN_USE_LEADS_KEY),
  TALENT_SETTINGS_MASTER_KEY: env.TALENT_SETTINGS_MASTER_KEY || "",
  TALENT_LLM_URL_ALLOWLIST: env.TALENT_LLM_URL_ALLOWLIST || "integrate.api.nvidia.com",
  // Google sign-in for the admin panel. OFF by default. Names only here; values go in .env.
  ADMIN_GOOGLE_ENABLED: parseTruthyEnv(env.ADMIN_GOOGLE_ENABLED),
  GOOGLE_CLIENT_ID: env.GOOGLE_CLIENT_ID || "",
  GOOGLE_CLIENT_SECRET: env.GOOGLE_CLIENT_SECRET || "",
  // Base address used to build the Google redirect address. Never taken from the request.
  ADMIN_PUBLIC_URL: String(env.ADMIN_PUBLIC_URL || "").trim().replace(/\/+$/, ""),
  // Cookie SameSite mode for the admin session cookie. "lax" (default) is right when the
  // frontend and backend share one domain (the VPS setup). Set to "none" only when the
  // frontend is on a different domain (e.g. Vercel) than this backend (e.g. Render/Railway) -
  // it requires HTTPS (secure cookies), which NODE_ENV=production already turns on.
  COOKIE_SAMESITE: env.COOKIE_SAMESITE || "lax",
  INITIAL_OWNER_EMAIL: String(env.INITIAL_OWNER_EMAIL || "").trim().toLowerCase(),
  ADMIN_DB_PATH: (env.ADMIN_DB_PATH && String(env.ADMIN_DB_PATH).trim())
    ? path.resolve(__dirname, String(env.ADMIN_DB_PATH).trim())
    : path.join(__dirname, "data", "admin", "admin.sqlite"),
  TALENT_DB_PATH: (env.TALENT_DB_PATH && String(env.TALENT_DB_PATH).trim())
    ? path.resolve(__dirname, String(env.TALENT_DB_PATH).trim())
    : path.join(__dirname, "data", "talent", "talent.sqlite"),
};

config.parseTruthyEnv = parseTruthyEnv;
config.ENV_FILE_FOUND = envFileFound;

if (isProd) {
  const required = ["ALLOWED_ORIGINS", "LEAD_TO", "SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS"];
  const missing = required.filter((k) => !config[k]);
  if (missing.length) {
    console.error("Missing required environment variables: " + missing.join(", "));
    process.exit(1);
  }
  if (config.ALLOWED_ORIGINS.split(",").map((s) => s.trim()).includes("*")) {
    console.error('ALLOWED_ORIGINS must list your real site address(es) in production, not "*".');
    process.exit(1);
  }
  // Admin sign-in checks. Messages name the setting only, never a value.
  if (config.ADMIN_KEY && config.ADMIN_KEY.length < 24) {
    console.error("ADMIN_KEY is too short for production (use at least 24 characters).");
    process.exit(1);
  }
  if (config.ADMIN_GOOGLE_ENABLED) {
    const gMissing = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "ADMIN_PUBLIC_URL", "INITIAL_OWNER_EMAIL"].filter((k) => !config[k]);
    if (gMissing.length) {
      console.error("Google sign-in is on but these settings are missing: " + gMissing.join(", "));
      process.exit(1);
    }
    if (!/^https:\/\//i.test(config.ADMIN_PUBLIC_URL)) {
      console.error("ADMIN_PUBLIC_URL must start with https:// in production.");
      process.exit(1);
    }
  }
} else if (config.ALLOWED_ORIGINS === "*") {
  console.warn('ALLOWED_ORIGINS is "*" (development only).');
}

module.exports = config;
