"use strict";

// Admin sessions, Google sign-in (authorization code flow with PKCE), CSRF, and the user/domain management routes.
// Nothing here logs or returns a token, secret or email address except the owner-only user list.
const crypto = require("crypto");
const express = require("express");
const { sha256Hex, ROLES, DOMAIN_ROLES } = require("./store");

const SESSION_COOKIE = "admin_session";
const OAUTH_COOKIE = "admin_oauth";
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const FLOW_TTL_MS = 10 * 60 * 1000;
const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
const PERSONAL_DOMAINS = ["gmail.com", "googlemail.com"];
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;
const DOMAIN_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

// Which sections each role may open. The server enforces the same rule on the routes.
const SECTIONS = {
  owner: ["leads", "careers", "talent", "integrations", "settings"],
  recruiter: ["leads", "careers", "talent"],
  viewer: ["leads", "careers"],
};

const b64url = (buf) => Buffer.from(buf).toString("base64url");

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i < 1) continue;
    const k = part.slice(0, i).trim();
    if (!(k in out)) out[k] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

const csrfFor = (token) => sha256Hex("csrf:" + token);

function safeEqual(a, b) {
  const x = crypto.createHash("sha256").update(String(a)).digest();
  const y = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}

/**
 * config: ADMIN_PUBLIC_URL, GOOGLE_CLIENT_ID, INITIAL_OWNER_EMAIL, NODE_ENV
 * store: admin store (every store method is async - see server/admin/supabaseAdminStore.js / store.js).
 * google: { exchange({ code, codeVerifier, redirectUri }) -> id token claims }
 * authBaseUrl lets tests point the sign-in redirect at a local stub instead of Google.
 */
function createAdminAuth({ config, store, google, now = () => Date.now(), authBaseUrl = GOOGLE_AUTH_URL, logger = console }) {
  const isProd = config.NODE_ENV === "production";
  const publicUrl = String(config.ADMIN_PUBLIC_URL || "").replace(/\/+$/, "");
  const redirectUri = publicUrl + "/auth/google/callback";
  const pending = new Map(); // state -> { nonce, verifier, at }

  function cookieOpts(maxAgeMs, pathName = "/") {
    return { httpOnly: true, sameSite: config.COOKIE_SAMESITE || "lax", secure: isProd, path: pathName, maxAge: maxAgeMs };
  }

  async function currentSession(req) {
    const token = parseCookies(req)[SESSION_COOKIE];
    if (!token) return null;
    const found = await store.findSession(token);
    return found ? { token, user: found.user } : null;
  }

  // Check a session on a request. Unsafe methods need the CSRF header.
  async function check(req, roles) {
    const s = await currentSession(req);
    if (!s) return { ok: false, status: 401, error: "Sign in required." };
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      const sent = req.headers["x-csrf-token"];
      if (!sent || !safeEqual(sent, csrfFor(s.token))) return { ok: false, status: 403, error: "Missing or wrong CSRF token." };
    }
    if (roles && !roles.includes(s.user.role)) return { ok: false, status: 403, error: "You do not have access to this." };
    return { ok: true, admin: { type: "session", userId: s.user.id, email: s.user.email, role: s.user.role, token: s.token } };
  }

  // ---- decide who may sign in ----
  async function decide(claims) {
    const email = String(claims.email).toLowerCase();
    const existing = await store.getUserByEmail(email);
    if (existing) return existing.active ? { ok: true, user: existing } : { ok: false, reason: "user_inactive" };
    if (config.INITIAL_OWNER_EMAIL && email === String(config.INITIAL_OWNER_EMAIL).toLowerCase() && (await store.countOwners()) === 0) {
      const user = await store.createUser({ email, displayName: String(claims.name || "").slice(0, 120), role: "owner" });
      await store.audit(user.id, "owner_created", `user:${user.id}`, "initial_owner");
      return { ok: true, user };
    }
    const domain = email.split("@")[1] || "";
    const rule = await store.getDomain(domain);
    if (rule && rule.active) {
      const hd = String(claims.hd || "").toLowerCase();
      if (!hd) return { ok: false, reason: "domain_claim_missing" };
      if (hd !== domain) return { ok: false, reason: "domain_claim_mismatch" };
      const user = await store.createUser({ email, displayName: String(claims.name || "").slice(0, 120), role: rule.defaultRole });
      await store.audit(user.id, "user_created_by_domain", `user:${user.id}`, "domain_rule");
      return { ok: true, user };
    }
    return { ok: false, reason: "not_allowed" };
  }

  function verifyClaims(claims, entry) {
    if (!claims || typeof claims !== "object") return "bad_token";
    if (!GOOGLE_ISSUERS.includes(claims.iss)) return "bad_issuer";
    if (claims.aud !== config.GOOGLE_CLIENT_ID) return "bad_audience";
    if (!Number.isFinite(Number(claims.exp)) || Number(claims.exp) * 1000 <= now()) return "token_expired";
    if (!claims.nonce || claims.nonce !== entry.nonce) return "bad_nonce";
    if (claims.email_verified !== true || typeof claims.email !== "string" || !EMAIL_RE.test(claims.email)) return "email_unverified";
    return null;
  }

  async function startSession(req, res, user) {
    const old = parseCookies(req)[SESSION_COOKIE];
    if (old) await store.deleteSession(old);
    const token = b64url(crypto.randomBytes(32));
    await store.createSession(token, user.id, SESSION_TTL_MS);
    res.cookie(SESSION_COOKIE, token, cookieOpts(SESSION_TTL_MS));
  }

  function prune() {
    const cutoff = now() - FLOW_TTL_MS;
    for (const [k, v] of pending) if (v.at < cutoff) pending.delete(k);
    while (pending.size > 500) pending.delete(pending.keys().next().value);
  }

  // ---- routes ----
  // guards: { any, owner } middleware built by the app (they accept a session or the emergency key). limiter: rate limiter.
  function mount(app, { guards, limiter, authLimiter, adminKeyMatches }) {
    const json = express.json({ limit: "4kb" });

    app.get("/auth/google", authLimiter, (req, res) => {
      prune();
      const state = b64url(crypto.randomBytes(24));
      const nonce = b64url(crypto.randomBytes(24));
      const verifier = b64url(crypto.randomBytes(32));
      const challenge = b64url(crypto.createHash("sha256").update(verifier).digest());
      pending.set(state, { nonce, verifier, at: now() });
      res.cookie(OAUTH_COOKIE, state, cookieOpts(FLOW_TTL_MS, "/auth"));
      const q = new URLSearchParams({
        client_id: config.GOOGLE_CLIENT_ID, redirect_uri: redirectUri, response_type: "code", scope: "openid email profile",
        state, nonce, code_challenge: challenge, code_challenge_method: "S256", prompt: "select_account",
      });
      res.set("Cache-Control", "no-store").redirect(302, authBaseUrl + "?" + q.toString());
    });

    app.get("/auth/google/callback", authLimiter, async (req, res) => {
      res.set("Cache-Control", "no-store");
      res.clearCookie(OAUTH_COOKIE, { path: "/auth" });
      const deny = async (reason) => {
        try { await store.audit("anonymous", "signin_denied", "", reason); } catch { /* audit must not block the reply */ }
        logger.warn(JSON.stringify({ evt: "admin_signin_denied", reason }));
        return res.redirect(302, "/leads?signin=denied");
      };
      if (req.query.error) return deny("google_error");
      const state = String(req.query.state || "");
      const cookieState = parseCookies(req)[OAUTH_COOKIE] || "";
      const entry = pending.get(state);
      pending.delete(state);
      if (!state || !cookieState || !safeEqual(state, cookieState) || !entry || entry.at < now() - FLOW_TTL_MS) return deny("bad_state");
      const code = String(req.query.code || "");
      if (!code) return deny("no_code");
      let claims;
      try {
        claims = await google.exchange({ code, codeVerifier: entry.verifier, redirectUri });
      } catch {
        return deny("exchange_failed");
      }
      const bad = verifyClaims(claims, entry);
      if (bad) return deny(bad);
      let verdict;
      try { verdict = await decide(claims); } catch { return deny("server_error"); }
      if (!verdict.ok) return deny(verdict.reason);
      await startSession(req, res, verdict.user);
      await store.touchLogin(verdict.user.id);
      await store.audit(verdict.user.id, "signin", `user:${verdict.user.id}`, "");
      res.redirect(302, "/leads");
    });

    // Who am I? Used by the admin page to decide what to show. No secrets in the reply.
    app.get("/api/admin/me", limiter, async (req, res) => {
      res.set("Cache-Control", "no-store");
      const base = { ok: true, googleEnabled: true, authenticated: false };
      const hdr = /^Bearer (.+)$/.exec(req.headers.authorization || "");
      if (hdr) {
        if (adminKeyMatches(hdr[1])) return res.json({ ...base, authenticated: true, emergency: true, email: "", displayName: "Emergency key", role: "owner", sections: SECTIONS.owner });
        return res.status(401).json({ ...base, ok: false, error: "Wrong access key." });
      }
      const s = await currentSession(req);
      if (!s) return res.json(base);
      res.json({
        ...base, authenticated: true, emergency: false, email: s.user.email, displayName: s.user.displayName,
        role: s.user.role, sections: SECTIONS[s.user.role] || [], csrfToken: csrfFor(s.token),
      });
    });

    app.post("/api/admin/auth/logout", limiter, async (req, res) => {
      const r = await check(req, null);
      if (!r.ok) return res.status(r.status).json({ ok: false, error: r.error });
      await store.deleteSession(r.admin.token);
      await store.audit(r.admin.userId, "signout", `user:${r.admin.userId}`, "");
      res.clearCookie(SESSION_COOKIE, { path: "/" });
      res.json({ ok: true });
    });

    // ---- owner only: users, domains, audit ----
    const actorOf = (req) => (req.admin && req.admin.type === "session" ? req.admin.userId : "emergency-key");
    const bad = (res, status, error) => res.status(status).json({ ok: false, error });
    const lastOwnerGuard = async (user, after) =>
      user.role === "owner" && user.active && (after.role !== "owner" || after.active === false) && (await store.countActiveOwners()) <= 1;

    app.get("/api/admin/users", limiter, guards.owner, async (req, res) => res.json({ ok: true, users: await store.listUsers() }));

    app.post("/api/admin/users", limiter, guards.owner, json, async (req, res) => {
      const b = req.body || {};
      const email = String(b.email || "").trim().toLowerCase();
      const role = b.role === undefined ? "viewer" : String(b.role);
      if (!EMAIL_RE.test(email) || email.length > 254) return bad(res, 400, "Enter a valid email address.");
      if (!ROLES.includes(role)) return bad(res, 400, "Choose a role.");
      if (await store.getUserByEmail(email)) return bad(res, 409, "That person is already listed.");
      const user = await store.createUser({ email, displayName: b.displayName || "", role });
      await store.audit(actorOf(req), "user_add", `user:${user.id}`, "email,role");
      res.status(201).json({ ok: true, user });
    });

    app.patch("/api/admin/users/:id", limiter, guards.owner, json, async (req, res) => {
      const user = await store.getUserById(req.params.id);
      if (!user) return bad(res, 404, "Not found");
      const b = req.body || {};
      const fields = {};
      if (b.role !== undefined) { if (!ROLES.includes(b.role)) return bad(res, 400, "Choose a role."); fields.role = b.role; }
      if (b.active !== undefined) { if (typeof b.active !== "boolean") return bad(res, 400, "Active must be on or off."); fields.active = b.active; }
      if (b.displayName !== undefined) fields.displayName = String(b.displayName);
      if (await lastOwnerGuard(user, { role: fields.role ?? user.role, active: fields.active ?? user.active })) return bad(res, 409, "There must be at least one active owner.");
      const updated = await store.updateUser(user.id, fields);
      if (fields.active === false) await store.deleteSessionsForUser(user.id);
      await store.audit(actorOf(req), "user_update", `user:${user.id}`, Object.keys(fields).join(","));
      res.json({ ok: true, user: updated });
    });

    app.delete("/api/admin/users/:id", limiter, guards.owner, async (req, res) => {
      const user = await store.getUserById(req.params.id);
      if (!user) return bad(res, 404, "Not found");
      if (await lastOwnerGuard(user, { active: false })) return bad(res, 409, "There must be at least one active owner.");
      await store.deleteUser(user.id);
      await store.audit(actorOf(req), "user_remove", `user:${user.id}`, "");
      res.json({ ok: true });
    });

    app.get("/api/admin/domains", limiter, guards.owner, async (req, res) => res.json({ ok: true, domains: await store.listDomains() }));

    app.post("/api/admin/domains", limiter, guards.owner, json, async (req, res) => {
      const b = req.body || {};
      const domain = String(b.domain || "").trim().toLowerCase();
      const defaultRole = b.defaultRole === undefined ? "viewer" : String(b.defaultRole);
      if (!DOMAIN_RE.test(domain) || domain.length > 253) return bad(res, 400, "Enter a company domain such as example.com.");
      if (PERSONAL_DOMAINS.includes(domain)) return bad(res, 400, "Personal mail domains cannot be allowed. Add people one by one instead.");
      if (!DOMAIN_ROLES.includes(defaultRole)) return bad(res, 400, "The default role must be recruiter or viewer.");
      if (await store.getDomain(domain)) return bad(res, 409, "That domain is already listed.");
      const row = await store.addDomain({ domain, defaultRole, active: b.active !== false });
      await store.audit(actorOf(req), "domain_add", `domain:${domain}`, "domain,defaultRole");
      res.status(201).json({ ok: true, domain: row });
    });

    app.patch("/api/admin/domains/:domain", limiter, guards.owner, json, async (req, res) => {
      const domain = String(req.params.domain).toLowerCase();
      if (!(await store.getDomain(domain))) return bad(res, 404, "Not found");
      const b = req.body || {};
      const fields = {};
      if (b.defaultRole !== undefined) { if (!DOMAIN_ROLES.includes(b.defaultRole)) return bad(res, 400, "The default role must be recruiter or viewer."); fields.defaultRole = b.defaultRole; }
      if (b.active !== undefined) { if (typeof b.active !== "boolean") return bad(res, 400, "Active must be on or off."); fields.active = b.active; }
      const row = await store.updateDomain(domain, fields);
      await store.audit(actorOf(req), "domain_update", `domain:${domain}`, Object.keys(fields).join(","));
      res.json({ ok: true, domain: row });
    });

    app.delete("/api/admin/domains/:domain", limiter, guards.owner, async (req, res) => {
      const domain = String(req.params.domain).toLowerCase();
      if (!(await store.getDomain(domain))) return bad(res, 404, "Not found");
      await store.deleteDomain(domain);
      await store.audit(actorOf(req), "domain_remove", `domain:${domain}`, "");
      res.json({ ok: true });
    });

    app.get("/api/admin/audit", limiter, guards.owner, async (req, res) => res.json({ ok: true, entries: await store.recentAudit(req.query.limit) }));
  }

  return { enabled: true, store, check, currentSession, csrfFor, decide, mount, redirectUri, SESSION_COOKIE };
}

module.exports = { createAdminAuth, SECTIONS, SESSION_COOKIE, OAUTH_COOKIE, SESSION_TTL_MS, parseCookies };