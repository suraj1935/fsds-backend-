// Safe diagnostics: booleans, numbers, short codes and labels only. Never keys, passwords, addresses or message text.

// Reduce a mail error to a short code and category. Nothing from the error message is copied.
const { normalizeKey } = require("./keys");

function smtpErrorInfo(err) {
  const rc = err && Number(err.responseCode);
  let code = "UNKNOWN";
  if (err && typeof err.code === "string" && /^[A-Z][A-Z0-9_]{1,30}$/.test(err.code)) code = err.code;
  else if (Number.isInteger(rc) && rc >= 200 && rc <= 599) code = String(rc);
  let category = "unknown";
  if (code === "EAUTH" || rc === 535 || rc === 534 || rc === 530) category = "auth";
  else if (code === "ETIMEDOUT" || code === "ETIMEDOUT_SOCKET" || code === "ESOCKETTIMEDOUT") category = "timeout";
  else if (["ECONNECTION", "ECONNREFUSED", "ECONNRESET", "ESOCKET", "ENOTFOUND", "EDNS", "EHOSTUNREACH", "ENETUNREACH"].includes(code)) category = "connection";
  else if (code === "ETLS" || code === "ESTARTTLS") category = "tls";
  else if (code === "EENVELOPE" || code === "EMESSAGE" || code === "EPROTOCOL") category = "protocol";
  else if (Number.isInteger(rc) && rc >= 400 && rc < 500) category = "smtp_temporary";
  else if (Number.isInteger(rc) && rc >= 500 && rc < 600) category = "smtp_permanent";
  return { code, category };
}

// What the owner should check for each kind of mail failure. Fixed text only; nothing from the error is copied.
function smtpHint(category) {
  if (category === "auth") return "Gmail refused the login (EAUTH). Check that SMTP_PASS is a Google App Password (not the normal password), that it was created in the same Google account as SMTP_USER, and that SMTP_PORT is 465 or 587.";
  if (category === "connection" || category === "timeout") return "Cannot reach the mail server. Check SMTP_HOST and SMTP_PORT (465, or 587 with STARTTLS) and the network.";
  if (category === "tls") return "Secure connection failed. Use SMTP_PORT=465 (TLS) or 587 (STARTTLS).";
  return "Check the SMTP_* settings.";
}

// One line describing how the server is set up. Booleans and numbers only (plus the database path).
function buildStartupSummary(config, { envFileFound = false, mailOn = false } = {}) {
  const adminKeyLen = normalizeKey(config && config.ADMIN_KEY).length;
  const talentOn = Boolean(config && config.TALENT_ADMIN_ENABLED);
  const talentKeyOk = normalizeKey(config && config.TALENT_ADMIN_KEY).length >= 24;
  const leadsFallback = Boolean(config && config.TALENT_ADMIN_USE_LEADS_KEY) && (config && config.NODE_ENV) !== "production";
  // "none" = talent is on but no key would be accepted (no separate key, leads-key flag off).
  const mode = talentKeyOk ? "separate" : leadsFallback ? "leads key" : "none";
  return [
    `env file found: ${Boolean(envFileFound)}`,
    `admin: ${adminKeyLen > 0 ? "on" : "off"}`,
    `admin key length >= 24: ${adminKeyLen >= 24}`,
    `talent admin: ${talentOn ? "on" : "off"}`,
    `talent key mode: ${mode}`,
    `talent db: ${(config && config.TALENT_DB_PATH) || ""}`,
    `mail: ${mailOn ? "on" : "off"}`,
    `google sign-in: ${config && config.ADMIN_GOOGLE_ENABLED ? "on" : "off"}`,
  ].join(", ");
}

module.exports = { smtpErrorInfo, smtpHint, buildStartupSummary };
