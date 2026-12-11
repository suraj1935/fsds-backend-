"use strict";

// Supabase-backed version of the admin store (admin users, allowed domains, sessions, audit log).
// Same method contract as server/admin/store.js's createAdminStore(), but every method returns a
// Promise - callers must await. This exists because Render's free tier wipes its local filesystem
// (and therefore the SQLite file store.js uses) on every restart/redeploy, silently deleting any
// admin accounts added since the last deploy.
const crypto = require("crypto");
const { getSupabase } = require("../supabaseClient");

const ROLES = ["owner", "recruiter", "viewer"];
const DOMAIN_ROLES = ["recruiter", "viewer"];

const sha256Hex = (v) => crypto.createHash("sha256").update(String(v)).digest("hex");

const toUser = (r) => !r ? null : ({
  id: r.id, email: r.email, displayName: r.display_name, role: r.role, active: r.active === true,
  createdAt: r.created_at, lastLoginAt: r.last_login_at || null,
});
const toDomain = (r) => !r ? null : ({ domain: r.domain, defaultRole: r.default_role, active: r.active === true });

function createSupabaseAdminStore() {
  const sb = getSupabase();
  if (!sb) return null;

  async function get(table, match) {
    const { data, error } = await sb.from(table).select("*").match(match).maybeSingle();
    if (error) throw new Error(`admin store (${table}): ` + error.message);
    return data;
  }

  const store = {
    kind: "supabase",
    close() {},
    async purgeExpiredSessions() {
      await sb.from("admin_sessions").delete().lt("expires_at", new Date().toISOString());
    },

    // ---- users ----
    async getUserById(id) { return toUser(await get("admin_users", { id: String(id) })); },
    async getUserByEmail(email) { return toUser(await get("admin_users", { email: String(email).toLowerCase() })); },
    async listUsers() {
      const { data, error } = await sb.from("admin_users").select("*").order("created_at").order("email");
      if (error) throw new Error("admin store (listUsers): " + error.message);
      return (data || []).map(toUser);
    },
    async countOwners() {
      const { count, error } = await sb.from("admin_users").select("id", { count: "exact", head: true }).eq("role", "owner");
      if (error) throw new Error("admin store (countOwners): " + error.message);
      return count || 0;
    },
    async countActiveOwners() {
      const { count, error } = await sb.from("admin_users").select("id", { count: "exact", head: true }).eq("role", "owner").eq("active", true);
      if (error) throw new Error("admin store (countActiveOwners): " + error.message);
      return count || 0;
    },
    async createUser({ email, displayName = "", role, active = true }) {
      if (!ROLES.includes(role)) throw new Error("bad_role");
      const id = crypto.randomUUID();
      const { error } = await sb.from("admin_users").insert({
        id, email: String(email).toLowerCase(), display_name: String(displayName).slice(0, 120),
        role, active, created_at: new Date().toISOString(),
      });
      if (error) throw new Error("admin store (createUser): " + error.message);
      return store.getUserById(id);
    },
    async updateUser(id, fields) {
      const row = {};
      if (fields.role !== undefined) { if (!ROLES.includes(fields.role)) throw new Error("bad_role"); row.role = fields.role; }
      if (fields.active !== undefined) row.active = Boolean(fields.active);
      if (fields.displayName !== undefined) row.display_name = String(fields.displayName).slice(0, 120);
      if (!Object.keys(row).length) return store.getUserById(id);
      const { error } = await sb.from("admin_users").update(row).eq("id", String(id));
      if (error) throw new Error("admin store (updateUser): " + error.message);
      return store.getUserById(id);
    },
    async touchLogin(id) {
      await sb.from("admin_users").update({ last_login_at: new Date().toISOString() }).eq("id", String(id));
    },
    async deleteUser(id) { await sb.from("admin_users").delete().eq("id", String(id)); },

    // ---- allowed domains ----
    async getDomain(d) { return toDomain(await get("allowed_domains", { domain: String(d).toLowerCase() })); },
    async listDomains() {
      const { data, error } = await sb.from("allowed_domains").select("*").order("domain");
      if (error) throw new Error("admin store (listDomains): " + error.message);
      return (data || []).map(toDomain);
    },
    async addDomain({ domain, defaultRole = "viewer", active = true }) {
      if (!DOMAIN_ROLES.includes(defaultRole)) throw new Error("bad_role");
      const { error } = await sb.from("allowed_domains").insert({ domain: String(domain).toLowerCase(), default_role: defaultRole, active });
      if (error) throw new Error("admin store (addDomain): " + error.message);
      return store.getDomain(domain);
    },
    async updateDomain(domain, fields) {
      const row = {};
      if (fields.defaultRole !== undefined) { if (!DOMAIN_ROLES.includes(fields.defaultRole)) throw new Error("bad_role"); row.default_role = fields.defaultRole; }
      if (fields.active !== undefined) row.active = Boolean(fields.active);
      if (Object.keys(row).length) {
        const { error } = await sb.from("allowed_domains").update(row).eq("domain", String(domain).toLowerCase());
        if (error) throw new Error("admin store (updateDomain): " + error.message);
      }
      return store.getDomain(domain);
    },
    async deleteDomain(domain) { await sb.from("allowed_domains").delete().eq("domain", String(domain).toLowerCase()); },

    // ---- sessions (only the sha256 of the token is stored) ----
    async createSession(token, userId, ttlMs) {
      const { error } = await sb.from("admin_sessions").insert({
        token_hash: sha256Hex(token), user_id: String(userId),
        created_at: new Date().toISOString(), expires_at: new Date(Date.now() + ttlMs).toISOString(),
      });
      if (error) throw new Error("admin store (createSession): " + error.message);
    },
    async findSession(token) {
      if (!token) return null;
      const h = sha256Hex(token);
      const row = await get("admin_sessions", { token_hash: h });
      if (!row) return null;
      if (Date.parse(row.expires_at) <= Date.now()) { await sb.from("admin_sessions").delete().eq("token_hash", h); return null; }
      const user = await store.getUserById(row.user_id);
      if (!user || !user.active) return null;
      return { user, session: { createdAt: row.created_at, expiresAt: row.expires_at } };
    },
    async deleteSession(token) { if (token) await sb.from("admin_sessions").delete().eq("token_hash", sha256Hex(token)); },
    async deleteSessionsForUser(userId) { await sb.from("admin_sessions").delete().eq("user_id", String(userId)); },

    // ---- audit (field names, ids and reason codes only) ----
    async audit(actor, action, target = "", reasonCode = "") {
      const { error } = await sb.from("admin_audit").insert({
        time: new Date().toISOString(), actor: String(actor), action: String(action),
        target: String(target).slice(0, 200), reason_code: String(reasonCode).slice(0, 200),
      });
      if (error) console.error("admin store (audit):", error.message);
    },
    async recentAudit(limit = 50) {
      const n = Math.min(Math.max(Number(limit) || 50, 1), 200);
      const { data, error } = await sb.from("admin_audit").select("time, actor, action, target, reason_code").order("id", { ascending: false }).limit(n);
      if (error) throw new Error("admin store (recentAudit): " + error.message);
      return (data || []).map((r) => ({ time: r.time, actor: r.actor, action: r.action, target: r.target, reasonCode: r.reason_code }));
    },
  };
  return store;
}

module.exports = { createSupabaseAdminStore };
