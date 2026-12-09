"use strict";

const crypto = require("node:crypto");
const dns = require("node:dns").promises;
const net = require("node:net");

const DEFAULT_ALLOWLIST = "integrate.api.nvidia.com";

function deriveAesKey(masterKey) {
  if (!masterKey || typeof masterKey !== "string" || Buffer.from(masterKey, "utf8").length < 32) {
    throw new Error("TALENT_SETTINGS_MASTER_KEY must be set and at least 32 bytes long to store an API key.");
  }
  return crypto.createHash("sha256").update(masterKey, "utf8").digest();
}

function encryptApiKey(plainKey, masterKey) {
  if (!plainKey || typeof plainKey !== "string" || !plainKey.trim()) {
    throw new Error("API key must be a non-empty string.");
  }
  const keyBuf = deriveAesKey(masterKey);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", keyBuf, iv);
  const encrypted = Buffer.concat([cipher.update(plainKey.trim(), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

function decryptApiKey(payload, masterKey) {
  if (!payload || typeof payload !== "string") return "";
  const parts = payload.split(":");
  if (parts.length !== 3) {
    throw new Error("Stored API key format is invalid.");
  }
  const keyBuf = deriveAesKey(masterKey);
  const iv = Buffer.from(parts[0], "hex");
  const tag = Buffer.from(parts[1], "hex");
  const enc = Buffer.from(parts[2], "hex");
  const decipher = crypto.createDecipheriv("aes-256-gcm", keyBuf, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
}

function isBlockedIpv4(ip) {
  const parts = ip.split(".").map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function isBlockedIpAddress(rawIp) {
  if (!rawIp || typeof rawIp !== "string") return true;
  const ip = rawIp.trim().toLowerCase().split("%")[0];
  if (net.isIPv4(ip)) {
    return isBlockedIpv4(ip);
  }
  if (net.isIPv6(ip)) {
    if (ip === "::" || ip === "::1") return true;
    if (ip.startsWith("fe80:") || ip.startsWith("fc") || ip.startsWith("fd")) return true;
    if (ip.startsWith("::ffff:")) {
      const v4 = ip.slice(7);
      if (net.isIPv4(v4)) return isBlockedIpv4(v4);
    }
    return false;
  }
  return true;
}

async function validateBaseUrl(rawUrl, { allowlist = process.env.TALENT_LLM_URL_ALLOWLIST || DEFAULT_ALLOWLIST, dnsLookup = dns.lookup } = {}) {
  if (!rawUrl || typeof rawUrl !== "string") {
    return { ok: false, error: "Base URL is required." };
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: "Base URL is not a valid URL." };
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, error: "Base URL must use https://." };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: "Base URL must not contain user:password credentials." };
  }

  const host = parsed.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost")) {
    return { ok: false, error: `Host "${host}" is not allowed.` };
  }
  if (net.isIP(host)) {
    return { ok: false, error: `Raw IP address "${host}" is not allowed.` };
  }

  const allowedHosts = String(allowlist || DEFAULT_ALLOWLIST)
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);

  if (!allowedHosts.includes(host)) {
    return { ok: false, error: `Host "${host}" is not in TALENT_LLM_URL_ALLOWLIST.` };
  }

  try {
    const records = await dnsLookup(host, { all: true });
    const list = Array.isArray(records) ? records : [records];
    if (list.length === 0) {
      return { ok: false, error: `DNS lookup returned no addresses for "${host}".` };
    }
    for (const rec of list) {
      if (isBlockedIpAddress(rec.address)) {
        return { ok: false, error: `Host "${host}" resolves to a private, loopback, or link-local address.` };
      }
    }
  } catch (err) {
    return { ok: false, error: `DNS lookup failed for "${host}": ${err.message}` };
  }

  return { ok: true, normalizedUrl: parsed.toString().replace(/\/+$/, "") };
}

function parseBool(val, fallback = false) {
  if (val === undefined || val === null) return fallback;
  if (typeof val === "boolean") return val;
  const s = String(val).trim().toLowerCase();
  return s === "true" || s === "1" || s === "yes";
}

function getPublicSettings(repo) {
  const rows = repo.listSettings();
  const map = new Map(rows.map((r) => [r.key, r]));

  const strVal = (k, def = "") => (map.has(k) ? map.get(k).value : def);
  const numVal = (k, def) => {
    if (!map.has(k)) return def;
    const n = Number(map.get(k).value);
    return Number.isFinite(n) && n > 0 ? n : def;
  };

  let latestUpdated = null;
  for (const r of rows) {
    if (!latestUpdated || r.updatedAt > latestUpdated) latestUpdated = r.updatedAt;
  }

  const storedBaseUrl = strVal("baseUrl", "");
  const storedModel = strVal("model", "");
  const apiKeySet = map.has("apiKeyEncrypted") && Boolean(map.get("apiKeyEncrypted").value);
  const apiKeyLast4 = apiKeySet ? strVal("apiKeyLast4", "") : "";

  return {
    aiEnabled: parseBool(strVal("aiEnabled", "false"), false),
    aiPrimary: parseBool(strVal("aiPrimary", "false"), false),
    baseUrl: storedBaseUrl || process.env.TALENT_LLM_BASE_URL || "",
    model: storedModel || process.env.TALENT_LLM_MODEL || "",
    thinkingEnabled: parseBool(strVal("thinkingEnabled", "false"), false),
    maxTokens: numVal("maxTokens", 4000),
    timeoutMs: numVal("timeoutMs", 120000),
    apiKeySet: apiKeySet || Boolean(process.env.TALENT_LLM_API_KEY),
    apiKeyLast4: apiKeySet ? apiKeyLast4 : process.env.TALENT_LLM_API_KEY ? String(process.env.TALENT_LLM_API_KEY).slice(-4) : "",
    apiKeySource: apiKeySet ? "stored" : process.env.TALENT_LLM_API_KEY ? "env_fallback" : "none",
    updatedAt: latestUpdated,
  };
}

function getRuntimeLlmConfig(repo, { masterKey = process.env.TALENT_SETTINGS_MASTER_KEY || "" } = {}) {
  const pub = getPublicSettings(repo);
  const encRow = repo.getSetting("apiKeyEncrypted");
  let apiKey = "";
  if (encRow && encRow.value) {
    apiKey = decryptApiKey(encRow.value, masterKey);
  } else if (process.env.TALENT_LLM_API_KEY) {
    apiKey = process.env.TALENT_LLM_API_KEY;
  }
  return {
    ...pub,
    apiKey,
  };
}

async function updateSettings(repo, patch = {}, { masterKey = process.env.TALENT_SETTINGS_MASTER_KEY || "", allowlist, dnsLookup, actor = "talent-admin" } = {}) {
  const changedFields = [];

  if (patch.baseUrl !== undefined && patch.baseUrl !== "") {
    const check = await validateBaseUrl(patch.baseUrl, { allowlist, dnsLookup });
    if (!check.ok) {
      return { ok: false, status: 400, error: check.error };
    }
    repo.setSetting("baseUrl", check.normalizedUrl);
    changedFields.push("baseUrl");
  } else if (patch.baseUrl === "") {
    repo.deleteSetting("baseUrl");
    changedFields.push("baseUrl");
  }

  if (patch.aiEnabled !== undefined) {
    repo.setSetting("aiEnabled", Boolean(patch.aiEnabled) ? "true" : "false");
    changedFields.push("aiEnabled");
  }

  if (patch.aiPrimary !== undefined) {
    repo.setSetting("aiPrimary", Boolean(patch.aiPrimary) ? "true" : "false");
    changedFields.push("aiPrimary");
  }

  if (patch.model !== undefined) {
    repo.setSetting("model", String(patch.model || "").trim());
    changedFields.push("model");
  }

  if (patch.thinkingEnabled !== undefined) {
    repo.setSetting("thinkingEnabled", Boolean(patch.thinkingEnabled) ? "true" : "false");
    changedFields.push("thinkingEnabled");
  }

  if (patch.maxTokens !== undefined) {
    const n = Number(patch.maxTokens);
    if (!Number.isInteger(n) || n < 100 || n > 32000) {
      return { ok: false, status: 400, error: "maxTokens must be an integer between 100 and 32000." };
    }
    repo.setSetting("maxTokens", String(n));
    changedFields.push("maxTokens");
  }

  if (patch.timeoutMs !== undefined) {
    const n = Number(patch.timeoutMs);
    if (!Number.isInteger(n) || n < 1000 || n > 300000) {
      return { ok: false, status: 400, error: "timeoutMs must be an integer between 1000 and 300000." };
    }
    repo.setSetting("timeoutMs", String(n));
    changedFields.push("timeoutMs");
  }

  if (patch.removeApiKey === true) {
    repo.deleteSetting("apiKeyEncrypted");
    repo.deleteSetting("apiKeyLast4");
    changedFields.push("apiKeyRemoved");
  } else if (typeof patch.apiKey === "string" && patch.apiKey.trim().length > 0) {
    try {
      const enc = encryptApiKey(patch.apiKey, masterKey);
      const trimmed = patch.apiKey.trim();
      repo.setSetting("apiKeyEncrypted", enc);
      repo.setSetting("apiKeyLast4", trimmed.slice(-4));
      changedFields.push("apiKeyEncrypted");
    } catch (err) {
      return { ok: false, status: 400, error: err.message };
    }
  }

  if (changedFields.length > 0) {
    repo.createAuditEntry({
      entityType: "TalentSettings",
      entityId: "global",
      action: "update_settings",
      changes: { fields: changedFields },
      actor,
    });
  }

  return { ok: true, settings: getPublicSettings(repo) };
}

module.exports = {
  DEFAULT_ALLOWLIST,
  encryptApiKey,
  decryptApiKey,
  isBlockedIpAddress,
  validateBaseUrl,
  getPublicSettings,
  getRuntimeLlmConfig,
  updateSettings,
};
