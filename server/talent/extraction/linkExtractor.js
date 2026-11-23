const net = require("net");

const MAX_LINKS_PER_RESUME = 25;
const MAX_URL_LENGTH = 300;

const SHORTENED_HOSTS = new Set([
  "bit.ly",
  "lnkd.in",
  "tinyurl.com",
  "t.co",
  "goo.gl",
  "ow.ly",
  "buff.ly",
  "is.gd",
]);

const KNOWN_PLATFORM_HOSTS = new Set([
  "linkedin.com",
  "github.com",
  "gitlab.com",
  "bitbucket.org",
  "kaggle.com",
  "stackoverflow.com",
  "leetcode.com",
  "hackerrank.com",
  "codechef.com",
  "codeforces.com",
  "huggingface.co",
  "medium.com",
  "behance.net",
  "dribbble.com",
  "x.com",
  "twitter.com",
]);

const TRACKING_EXACT = new Set([
  "fbclid",
  "gclid",
  "trk",
  "ref",
  "ref_src",
  "source",
  "original_referer",
  "sc_channel",
  "mc_cid",
  "mc_eid",
]);

const KNOWN_PLATFORM_DOMAINS = [
  { domain: "linkedin.com", platform: "linkedin" },
  { domain: "github.com", platform: "github" },
  { domain: "gitlab.com", platform: "gitlab" },
  { domain: "bitbucket.org", platform: "bitbucket" },
  { domain: "kaggle.com", platform: "kaggle" },
  { domain: "stackoverflow.com", platform: "stackoverflow" },
  { domain: "leetcode.com", platform: "leetcode" },
  { domain: "hackerrank.com", platform: "hackerrank" },
  { domain: "codechef.com", platform: "codechef" },
  { domain: "codeforces.com", platform: "codeforces" },
  { domain: "huggingface.co", platform: "huggingface" },
  { domain: "medium.com", platform: "medium" },
  { domain: "behance.net", platform: "behance" },
  { domain: "dribbble.com", platform: "dribbble" },
  { domain: "x.com", platform: "x" },
  { domain: "twitter.com", platform: "x" },
];

/**
 * Strips leading/trailing punctuation commonly attached to URLs in prose.
 */
function cleanPunctuation(str) {
  if (!str) return "";
  let s = str.trim();
  // Strip leading brackets / quotes
  s = s.replace(/^[(<'"\[{]+/, "");
  // Strip trailing punctuation
  s = s.replace(/[),.;:'"\]}>!?]+$/, "");
  return s;
}

/**
 * Validates, sanitizes, and normalizes a candidate link.
 * Returns null if the URL is invalid, unsafe, or exceeds length constraints.
 */
function sanitizeAndClassifyUrl(rawUrl, source = "text") {
  if (!rawUrl || typeof rawUrl !== "string") return null;

  let candidate = cleanPunctuation(rawUrl.trim());
  if (!candidate || candidate.length > MAX_URL_LENGTH) return null;

  // Reject URLs containing email-style @ preceding the domain (e.g. name@github.com)
  if (candidate.includes("@")) return null;

  const hasScheme = /^https?:\/\//i.test(candidate);
  const hasWww = /^www\./i.test(candidate);
  const hasSlash = candidate.includes("/");

  // Bare token check (no scheme, no www., no path slash): accepted ONLY if host is in KNOWN_PLATFORM_HOSTS
  if (!hasScheme && !hasWww && !hasSlash) {
    if (!KNOWN_PLATFORM_HOSTS.has(candidate.toLowerCase())) {
      return null;
    }
  }

  // Prepend https:// to bare domains
  if (!hasScheme) {
    // Must look like a domain name with a dot
    if (!/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(candidate)) {
      return null;
    }
    candidate = `https://${candidate}`;
  }

  let parsed = null;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  // Scheme safety: strictly http or https only
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }

  // Reject credentials (username or password in URL)
  if (parsed.username || parsed.password) {
    return null;
  }

  // Host safety checks
  const host = parsed.hostname.toLowerCase();
  if (!host || host === "localhost" || host.includes(":") || net.isIP(host)) {
    return null;
  }

  // Host must have at least one dot (e.g. domain.tld)
  if (!host.includes(".")) {
    return null;
  }

  // Strip tracking parameters
  const keysToDelete = [];
  parsed.searchParams.forEach((_, key) => {
    const k = key.toLowerCase();
    if (k.startsWith("utm_") || TRACKING_EXACT.has(k)) {
      keysToDelete.push(key);
    }
  });
  for (const k of keysToDelete) {
    parsed.searchParams.delete(k);
  }

  // Strip URL fragments/hash
  parsed.hash = "";

  // Remove trailing slash
  if (parsed.pathname.length > 1 && parsed.pathname.endsWith("/")) {
    parsed.pathname = parsed.pathname.slice(0, -1);
  }

  let finalUrl = parsed.toString();
  if (finalUrl.endsWith("/")) {
    finalUrl = finalUrl.slice(0, -1);
  }
  if (finalUrl.length > MAX_URL_LENGTH) {
    return null;
  }

  // Classification by host & path
  let platform = "website";
  let kind = "other";
  let handle = null;

  const isShortener = SHORTENED_HOSTS.has(host);

  if (isShortener) {
    platform = "website";
    kind = "other";
  } else if (host === "linkedin.com" || host.endsWith(".linkedin.com")) {
    platform = "linkedin";
    const pathLower = parsed.pathname.toLowerCase();
    if (pathLower.startsWith("/in/")) {
      kind = "profile";
      const parts = parsed.pathname.split("/").filter(Boolean);
      handle = parts[1] || null;
    } else {
      kind = "other";
    }
  } else if (host === "github.com" || host.endsWith(".github.com")) {
    platform = "github";
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts.length === 1) {
      kind = "profile";
      handle = parts[0];
    } else if (parts.length >= 2) {
      kind = "project";
      handle = parts[0];
    } else {
      kind = "other";
    }
  } else {
    // Check other known platforms
    for (const kp of KNOWN_PLATFORM_DOMAINS) {
      if (host === kp.domain || host.endsWith("." + kp.domain)) {
        platform = kp.platform;
        const parts = parsed.pathname.split("/").filter(Boolean);
        if (parts.length > 0) {
          kind = "profile";
          handle = parts[0];
        }
        break;
      }
    }
  }

  return {
    platform,
    kind,
    url: finalUrl,
    handle,
    source,
  };
}

/**
 * Extracts links from plain text using token boundaries.
 * Strictly ignores email addresses.
 */
function findUrlsInPlainText(text) {
  if (!text || typeof text !== "string") return [];

  const found = [];
  // Tokenize by whitespace
  const tokens = text.split(/\s+/);

  for (const rawToken of tokens) {
    if (!rawToken) continue;

    // Emails must NEVER produce a link
    if (rawToken.includes("@")) {
      continue;
    }

    const cleaned = cleanPunctuation(rawToken);
    if (!cleaned) continue;

    // Must start with http://, https://, www., a path slash, or be a known platform host
    const hasScheme = /^https?:\/\//i.test(cleaned);
    const hasWww = /^www\./i.test(cleaned);
    const hasSlash = cleaned.includes("/");

    let isDomain = false;
    if (hasScheme) {
      isDomain = true;
    } else if (hasWww || hasSlash) {
      const slashIdx = cleaned.indexOf("/");
      const domainPart = slashIdx === -1 ? cleaned : cleaned.slice(0, slashIdx);
      if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(domainPart)) {
        isDomain = true;
      }
    } else {
      // Bare token with no scheme, no www., no slash
      if (KNOWN_PLATFORM_HOSTS.has(cleaned.toLowerCase())) {
        isDomain = true;
      }
    }

    if (isDomain) {
      found.push({ url: cleaned, source: "text" });
    }
  }

  return found;
}

/**
 * Combines plain text URLs and document annotations (PDF/DOCX),
 * sanitizes, classifies, deduplicates, and caps at MAX_LINKS_PER_RESUME (25).
 */
function extractLinks({ text = "", rawLinks = [] } = {}) {
  const allCandidates = [...findUrlsInPlainText(text), ...(rawLinks || [])];
  const uniqueUrls = new Set();
  const results = [];

  for (const item of allCandidates) {
    if (!item || !item.url) continue;

    const classified = sanitizeAndClassifyUrl(item.url, item.source || "text");
    if (!classified) continue;

    if (!uniqueUrls.has(classified.url)) {
      uniqueUrls.add(classified.url);
      results.push(classified);
      if (results.length >= MAX_LINKS_PER_RESUME) {
        break;
      }
    }
  }

  return results;
}

module.exports = {
  sanitizeAndClassifyUrl,
  findUrlsInPlainText,
  extractLinks,
  MAX_LINKS_PER_RESUME,
  MAX_URL_LENGTH,
};
