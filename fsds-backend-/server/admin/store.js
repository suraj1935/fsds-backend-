"use strict";

// Admin users database: open, migrate, and a small store. Separate from the talent database.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { DatabaseSync } = require("node:sqlite");

const ROLES = ["owner", "recruiter", "viewer"];
const DOMAIN_ROLES = ["recruiter", "viewer"];
const MIGRATIONS_DIR = path.join(__dirname, "migrations");

function openAdminDb(dbPath) {
  if (dbPath !== ":memory:") fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  if (dbPath !== ":memory:") db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("CREATE TABLE IF NOT EXISTS admin_schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
  const done = new Set(db.prepare("SELECT name FROM admin_schema_migrations").all().map((r) => r.name));
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files) {
    if (done.has(f)) continue;
    db.exec("BEGIN");
    try {
      db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, f), "utf8"));
      db.prepare("INSERT INTO admin_schema_migrations (name, applied_at) VALUES (?, ?)").run(f, new Date().toISOString());
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  return db;
}

const sha256Hex = (v) => crypto.createHash("sha256").update(String(v)).digest("hex");

const toUser = (r) => !r ? null : ({
  id: r.id, email: r.email, displayName: r.display_name, role: r.role, active: r.active === 1,
  createdAt: r.created_at, lastLoginAt: r.last_login_at || null,
});
const toDomain = (r) => !r ? null : ({ domain: r.domain, defaultRole: r.default_role, active: r.active === 1 });

function createAdminStore(db, { now = () => Date.now() } = {}) {
  const iso = () => new Date(now()).toISOString();

  const store = {
    db,
    close() { try { db.close(); } catch { /* already closed */ } },

    // ---- users ----
    getUserById: (id) => toUser(db.prepare("SELECT * FROM admin_users WHERE id = ?").get(String(id))),
    getUserByEmail: (email) => toUser(db.prepare("SELECT * FROM admin_users WHERE email = ?").get(String(email).toLowerCase())),
    listUsers: () => db.prepare("SELECT * FROM admin_users ORDER BY created_at, email").all().map(toUser),
    countOwners: () => db.prepare("SELECT COUNT(*) AS n FROM admin_users WHERE role = 'owner'").get().n,
    countActiveOwners: () => db.prepare("SELECT COUNT(*) AS n FROM admin_users WHERE role = 'owner' AND active = 1").get().n,
    createUser({ email, displayName = "", role, active = true }) {
      if (!ROLES.includes(role)) throw new Error("bad_role");
      const id = crypto.randomUUID();
      db.prepare("INSERT INTO admin_users (id, email, display_name, role, active, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(id, String(email).toLowerCase(), String(displayName).slice(0, 120), role, active ? 1 : 0, iso());
      return store.getUserById(id);
    },
    updateUser(id, fields) {
      const sets = [];
      const vals = [];
      if (fields.role !== undefined) { if (!ROLES.includes(fields.role)) throw new Error("bad_role"); sets.push("role = ?"); vals.push(fields.role); }
      if (fields.active !== undefined) { sets.push("active = ?"); vals.push(fields.active ? 1 : 0); }
      if (fields.displayName !== undefined) { sets.push("display_name = ?"); vals.push(String(fields.displayName).slice(0, 120)); }
      if (!sets.length) return store.getUserById(id);
      db.prepare(`UPDATE admin_users SET ${sets.join(", ")} WHERE id = ?`).run(...vals, String(id));
      return store.getUserById(id);
    },
    touchLogin(id) { db.prepare("UPDATE admin_users SET last_login_at = ? WHERE id = ?").run(iso(), String(id)); },
    deleteUser(id) { db.prepare("DELETE FROM admin_users WHERE id = ?").run(String(id)); },

    // ---- allowed domains ----
    getDomain: (d) => toDomain(db.prepare("SELECT * FROM allowed_domains WHERE domain = ?").get(String(d).toLowerCase())),
    listDomains: () => db.prepare("SELECT * FROM allowed_domains ORDER BY domain").all().map(toDomain),
    addDomain({ domain, defaultRole = "viewer", active = true }) {
      if (!DOMAIN_ROLES.includes(defaultRole)) throw new Error("bad_role");
      db.prepare("INSERT INTO allowed_domains (domain, default_role, active) VALUES (?, ?, ?)").run(String(domain).toLowerCase(), defaultRole, active ? 1 : 0);
      return store.getDomain(domain);
    },
    updateDomain(domain, fields) {
      const sets = [];
      const vals = [];
      if (fields.defaultRole !== undefined) { if (!DOMAIN_ROLES.includes(fields.defaultRole)) throw new Error("bad_role"); sets.push("default_role = ?"); vals.push(fields.defaultRole); }
      if (fields.active !== undefined) { sets.push("active = ?"); vals.push(fields.active ? 1 : 0); }
      if (sets.length) db.prepare(`UPDATE allowed_domains SET ${sets.join(", ")} WHERE domain = ?`).run(...vals, String(domain).toLowerCase());
      return store.getDomain(domain);
    },
    deleteDomain(domain) { db.prepare("DELETE FROM allowed_domains WHERE domain = ?").run(String(domain).toLowerCase()); },

    // ---- sessions (only the sha256 of the token is stored) ----
    createSession(token, userId, ttlMs) {
      db.prepare("INSERT INTO admin_sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
        .run(sha256Hex(token), String(userId), iso(), new Date(now() + ttlMs).toISOString());
    },
    // Returns { user, session } for a live session of an active user, else null. Expired rows are removed.
    findSession(token) {
      if (!token) return null;
      const h = sha256Hex(token);
      const row = db.prepare("SELECT * FROM admin_sessions WHERE token_hash = ?").get(h);
      if (!row) return null;
      if (Date.parse(row.expires_at) <= now()) { db.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").run(h); return null; }
      const user = store.getUserById(row.user_id);
      if (!user || !user.active) return null;
      return { user, session: { createdAt: row.created_at, expiresAt: row.expires_at } };
    },
    deleteSession(token) { if (token) db.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").run(sha256Hex(token)); },
    deleteSessionsForUser(userId) { db.prepare("DELETE FROM admin_sessions WHERE user_id = ?").run(String(userId)); },
    purgeExpiredSessions() { db.prepare("DELETE FROM admin_sessions WHERE expires_at <= ?").run(iso()); },

    // ---- audit (field names, ids and reason codes only) ----
    audit(actor, action, target = "", reasonCode = "") {
      db.prepare("INSERT INTO admin_audit (time, actor, action, target, reason_code) VALUES (?, ?, ?, ?, ?)")
        .run(iso(), String(actor), String(action), String(target).slice(0, 200), String(reasonCode).slice(0, 200));
    },
    recentAudit(limit = 50) {
      const n = Math.min(Math.max(Number(limit) || 50, 1), 200);
      return db.prepare("SELECT time, actor, action, target, reason_code FROM admin_audit ORDER BY id DESC LIMIT ?").all(n)
        .map((r) => ({ time: r.time, actor: r.actor, action: r.action, target: r.target, reasonCode: r.reason_code }));
    },
  };
  return store;
}

module.exports = { openAdminDb, createAdminStore, sha256Hex, ROLES, DOMAIN_ROLES };
