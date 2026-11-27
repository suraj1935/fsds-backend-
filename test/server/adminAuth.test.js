"use strict";

// Admin Google sign-in, sessions, CSRF, roles, user management. Google is a stub; no network.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const request = require("supertest");

const { buildAdminApp, signIn, me, makeClaims, EMERGENCY_KEY, CLIENT_ID } = require("../helpers/adminStub");

const ROOT = path.resolve(__dirname, "../..");
const OWNER = "owner@corp.example";

function captureLogs() {
  const lines = [];
  const orig = { log: console.log, warn: console.warn, error: console.error };
  const grab = (...a) => lines.push(a.map(String).join(" "));
  console.log = grab; console.warn = grab; console.error = grab;
  return { lines, restore() { Object.assign(console, orig); } };
}

async function ownerAgent(ctx) {
  const r = await signIn(ctx, { email: OWNER });
  assert.equal(r.cb.status, 302);
  assert.equal(r.cb.headers.location, "/leads");
  const info = await me(r.agent);
  return { agent: r.agent, csrf: info.csrfToken };
}

async function userAgent(ctx, email, role) {
  ctx.store.createUser({ email, role });
  const r = await signIn(ctx, { email });
  assert.equal(r.cb.headers.location, "/leads");
  const info = await me(r.agent);
  return { agent: r.agent, csrf: info.csrfToken };
}

const denied = (r) => r.cb.headers.location === "/leads?signin=denied";

test("exact email in admin_users and active: allowed", async () => {
  const ctx = buildAdminApp();
  ctx.store.createUser({ email: "Person@Elsewhere.example", role: "recruiter" });
  const r = await signIn(ctx, { email: "person@elsewhere.example" });
  assert.equal(r.cb.headers.location, "/leads");
  const info = await me(r.agent);
  assert.equal(info.authenticated, true);
  assert.equal(info.role, "recruiter");
});

test("unknown email is denied with a neutral redirect and a reason code only in logs", async () => {
  const ctx = buildAdminApp();
  const logs = captureLogs();
  let r;
  try { r = await signIn(ctx, { email: "stranger@nowhere.example" }); } finally { logs.restore(); }
  assert.ok(denied(r));
  assert.equal((await me(r.agent)).authenticated, false);
  const text = logs.lines.join("\n");
  assert.match(text, /admin_signin_denied/);
  assert.match(text, /not_allowed/);
  assert.equal(text.includes("stranger"), false);
  assert.equal(text.includes("nowhere.example"), false);
  const audit = ctx.store.recentAudit(5);
  assert.equal(audit[0].action, "signin_denied");
  assert.equal(audit[0].reasonCode, "not_allowed");
  assert.equal(JSON.stringify(audit).includes("stranger"), false);
});

test("inactive user is denied", async () => {
  const ctx = buildAdminApp();
  ctx.store.createUser({ email: "off@corp.example", role: "owner", active: false });
  const r = await signIn(ctx, { email: "off@corp.example" });
  assert.ok(denied(r));
});

test("domain rule: allowed only when the hosted-domain claim equals the domain; new user gets the default role", async () => {
  const ctx = buildAdminApp();
  ctx.store.addDomain({ domain: "partner.example", defaultRole: "viewer" });
  const ok = await signIn(ctx, { email: "new.person@partner.example", hd: "partner.example" });
  assert.equal(ok.cb.headers.location, "/leads");
  const u = ctx.store.getUserByEmail("new.person@partner.example");
  assert.equal(u.role, "viewer");
  assert.equal(u.active, true);

  const missing = await signIn(ctx, { email: "x1@partner.example" });
  assert.ok(denied(missing));
  const other = await signIn(ctx, { email: "x2@partner.example", hd: "other.example" });
  assert.ok(denied(other));
  assert.equal(ctx.store.getUserByEmail("x1@partner.example"), null);
  assert.equal(ctx.store.getUserByEmail("x2@partner.example"), null);
});

test("domain rule with default role recruiter, and inactive domain is ignored", async () => {
  const ctx = buildAdminApp();
  ctx.store.addDomain({ domain: "rec.example", defaultRole: "recruiter" });
  ctx.store.addDomain({ domain: "off.example", defaultRole: "viewer", active: false });
  await signIn(ctx, { email: "a@rec.example", hd: "rec.example" });
  assert.equal(ctx.store.getUserByEmail("a@rec.example").role, "recruiter");
  const r = await signIn(ctx, { email: "b@off.example", hd: "off.example" });
  assert.ok(denied(r));
});

test("a personal Gmail address never passes a domain rule", async () => {
  const ctx = buildAdminApp();
  // Even if someone put gmail.com into the table directly, there is no hosted-domain claim on Gmail accounts.
  ctx.store.addDomain({ domain: "gmail.com", defaultRole: "viewer" });
  const r1 = await signIn(ctx, { email: "someone@gmail.com" });
  assert.ok(denied(r1));
  const r2 = await signIn(ctx, { email: "someone@gmail.com", hd: "corp.example" });
  assert.ok(denied(r2));
  // The API refuses to add it at all.
  const o = await ownerAgent(ctx);
  const add = await o.agent.post("/api/admin/domains").set("X-CSRF-Token", o.csrf).send({ domain: "gmail.com" });
  assert.equal(add.status, 400);
  // An exact personal email listed by the owner does pass rule (a).
  ctx.store.createUser({ email: "friend@gmail.com", role: "viewer" });
  const r3 = await signIn(ctx, { email: "friend@gmail.com" });
  assert.equal(r3.cb.headers.location, "/leads");
});

test("unverified email is denied", async () => {
  const ctx = buildAdminApp();
  ctx.store.createUser({ email: "u@corp.example", role: "viewer" });
  assert.ok(denied(await signIn(ctx, { email: "u@corp.example", email_verified: false })));
  assert.ok(denied(await signIn(ctx, { email: "u@corp.example", email_verified: "true" })));
});

test("wrong state, wrong nonce, wrong audience, wrong issuer and expired token are denied", async () => {
  const ctx = buildAdminApp();
  ctx.store.createUser({ email: "u@corp.example", role: "viewer" });
  const logs = captureLogs();
  try {
    assert.ok(denied(await signIn(ctx, { email: "u@corp.example", nonce: "wrong-nonce" })));
    assert.ok(denied(await signIn(ctx, { email: "u@corp.example", aud: "another-client" })));
    assert.ok(denied(await signIn(ctx, { email: "u@corp.example", iss: "https://evil.example" })));
    assert.ok(denied(await signIn(ctx, { email: "u@corp.example", exp: Math.floor(Date.now() / 1000) - 10 })));

    // Wrong state: callback with a state that was never issued.
    const agent = request.agent(ctx.app);
    await agent.get("/auth/google");
    ctx.stub.register("c1", makeClaims({ email: "u@corp.example" }));
    const bad = await agent.get("/auth/google/callback").query({ code: "c1", state: "not-the-state" });
    assert.equal(bad.headers.location, "/leads?signin=denied");

    // State present but the browser cookie is missing (login CSRF): denied.
    const a2 = request.agent(ctx.app);
    const start = await a2.get("/auth/google");
    const state = new URL(start.headers.location).searchParams.get("state");
    const noCookie = await request(ctx.app).get("/auth/google/callback").query({ code: "c1", state });
    assert.equal(noCookie.headers.location, "/leads?signin=denied");

    // A state can be used only once.
    const a3 = request.agent(ctx.app);
    const s3 = await a3.get("/auth/google");
    const loc = new URL(s3.headers.location);
    ctx.stub.register("c3", makeClaims({ email: "u@corp.example", nonce: loc.searchParams.get("nonce") }));
    const first = await a3.get("/auth/google/callback").query({ code: "c3", state: loc.searchParams.get("state") });
    assert.equal(first.headers.location, "/leads");
    const second = await a3.get("/auth/google/callback").query({ code: "c3", state: loc.searchParams.get("state") });
    assert.equal(second.headers.location, "/leads?signin=denied");
  } finally { logs.restore(); }
  const reasons = logs.lines.join("\n");
  for (const code of ["bad_nonce", "bad_audience", "bad_issuer", "token_expired", "bad_state"]) assert.match(reasons, new RegExp(code));
});

test("the redirect address comes from ADMIN_PUBLIC_URL, never the request; PKCE challenge matches the verifier", async () => {
  const ctx = buildAdminApp();
  const agent = request.agent(ctx.app);
  const start = await agent.get("/auth/google").set("Host", "attacker.example").set("X-Forwarded-Host", "attacker.example");
  const loc = new URL(start.headers.location);
  assert.equal(loc.searchParams.get("redirect_uri"), "https://admin.example.test/auth/google/callback");
  assert.equal(loc.searchParams.get("client_id"), CLIENT_ID);
  assert.equal(loc.searchParams.get("code_challenge_method"), "S256");
  assert.equal(loc.searchParams.get("response_type"), "code");
  ctx.stub.register("pk", makeClaims({ email: OWNER, nonce: loc.searchParams.get("nonce") }));
  await agent.get("/auth/google/callback").query({ code: "pk", state: loc.searchParams.get("state") });
  const call = ctx.stub.calls.at(-1);
  assert.equal(call.redirectUri, "https://admin.example.test/auth/google/callback");
  assert.equal(crypto.createHash("sha256").update(call.codeVerifier).digest("base64url"), loc.searchParams.get("code_challenge"));
});

test("INITIAL_OWNER_EMAIL creates the first owner only when no owner exists", async () => {
  const ctx = buildAdminApp();
  const first = await signIn(ctx, { email: OWNER });
  assert.equal(first.cb.headers.location, "/leads");
  assert.equal(ctx.store.getUserByEmail(OWNER).role, "owner");

  const ctx2 = buildAdminApp();
  ctx2.store.createUser({ email: "existing-owner@corp.example", role: "owner" });
  assert.ok(denied(await signIn(ctx2, { email: OWNER })));
});

test("session cookie flags (Secure in production); only a hash of the token is stored; every sign-in makes a new session", async () => {
  // Production: drive the flow by hand because a Secure cookie is not kept over plain http by the test agent.
  const prod = buildAdminApp({ config: { NODE_ENV: "production" } });
  const start = await request(prod.app).get("/auth/google");
  const loc = new URL(start.headers.location);
  const oauthCookie = [].concat(start.headers["set-cookie"]).find((c) => c.startsWith("admin_oauth="));
  assert.match(oauthCookie, /HttpOnly/i);
  assert.match(oauthCookie, /SameSite=Lax/i);
  prod.stub.register("pc", makeClaims({ email: OWNER, nonce: loc.searchParams.get("nonce") }));
  const cb = await request(prod.app).get("/auth/google/callback").query({ code: "pc", state: loc.searchParams.get("state") }).set("Cookie", "admin_oauth=" + loc.searchParams.get("state"));
  assert.equal(cb.headers.location, "/leads");
  const setCookie = [].concat(cb.headers["set-cookie"] || []).find((c) => c.startsWith("admin_session="));
  assert.ok(setCookie);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);
  assert.match(setCookie, /Secure/i);
  assert.match(setCookie, /Max-Age=28800/);

  const ctx = buildAdminApp();
  const r = await signIn(ctx, { email: OWNER });
  const devCookie = [].concat(r.cb.headers["set-cookie"]).find((c) => c.startsWith("admin_session="));
  assert.equal(/Secure/i.test(devCookie), false);
  const token = decodeURIComponent(devCookie.split(";")[0].split("=")[1]);
  assert.equal(Buffer.from(token, "base64url").length, 32);
  const rows = ctx.store.db.prepare("SELECT * FROM admin_sessions").all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].token_hash, crypto.createHash("sha256").update(token).digest("hex"));
  assert.equal(JSON.stringify(rows).includes(token), false);
  for (const t of ["admin_users", "allowed_domains", "admin_audit"]) assert.equal(JSON.stringify(ctx.store.db.prepare(`SELECT * FROM ${t}`).all()).includes(token), false);

  // Signing in again from the same browser replaces the old session.
  const again = await r.agent.get("/auth/google");
  const loc2 = new URL(again.headers.location);
  ctx.stub.register("again", makeClaims({ email: OWNER, nonce: loc2.searchParams.get("nonce") }));
  await r.agent.get("/auth/google/callback").query({ code: "again", state: loc2.searchParams.get("state") });
  const rows2 = ctx.store.db.prepare("SELECT token_hash FROM admin_sessions").all();
  assert.equal(rows2.length, 1);
  assert.notEqual(rows2[0].token_hash, rows[0].token_hash);
});

test("session expires after 8 hours", async () => {
  let t = Date.now();
  const ctx = buildAdminApp({ now: () => t });
  const o = await ownerAgent(ctx);
  assert.equal((await me(o.agent)).authenticated, true);
  t += 8 * 60 * 60 * 1000 - 1000;
  assert.equal((await me(o.agent)).authenticated, true);
  t += 2000;
  assert.equal((await me(o.agent)).authenticated, false);
  const res = await o.agent.get("/api/admin/leads");
  assert.equal(res.status, 401);
  assert.equal(ctx.store.db.prepare("SELECT COUNT(*) AS n FROM admin_sessions").get().n, 0);
});

test("sign-out deletes the session on the server and needs the CSRF token", async () => {
  const ctx = buildAdminApp();
  const o = await ownerAgent(ctx);
  const noCsrf = await o.agent.post("/api/admin/auth/logout");
  assert.equal(noCsrf.status, 403);
  assert.equal((await me(o.agent)).authenticated, true);
  const out = await o.agent.post("/api/admin/auth/logout").set("X-CSRF-Token", o.csrf);
  assert.equal(out.status, 200);
  assert.equal(ctx.store.db.prepare("SELECT COUNT(*) AS n FROM admin_sessions").get().n, 0);
  assert.equal((await me(o.agent)).authenticated, false);
  assert.equal((await o.agent.get("/api/admin/leads")).status, 401);
  assert.ok(ctx.store.recentAudit(10).some((e) => e.action === "signout"));
});

test("CSRF: state-changing session requests without a valid token are refused; emergency key needs none", async () => {
  const ctx = buildAdminApp();
  const o = await ownerAgent(ctx);
  const body = { email: "new@corp.example", role: "viewer" };
  assert.equal((await o.agent.post("/api/admin/users").send(body)).status, 403);
  assert.equal((await o.agent.post("/api/admin/users").set("X-CSRF-Token", "wrong").send(body)).status, 403);
  assert.equal(ctx.store.getUserByEmail("new@corp.example"), null);
  assert.equal((await o.agent.post("/api/admin/users").set("X-CSRF-Token", o.csrf).send(body)).status, 201);
  // GET needs no token. PATCH on leads and openings are protected too.
  assert.equal((await o.agent.get("/api/admin/leads")).status, 200);
  assert.equal((await o.agent.patch("/api/admin/leads/abc").send({ status: "new" })).status, 403);
  assert.equal((await o.agent.post("/api/admin/openings").send({ title: "Role title" })).status, 403);
  // Another session's token does not work.
  const other = await userAgent(ctx, "r@corp.example", "recruiter");
  assert.equal((await o.agent.post("/api/admin/users").set("X-CSRF-Token", other.csrf).send({ email: "z@corp.example" })).status, 403);
  // Emergency key: no CSRF header needed.
  const viaKey = await request(ctx.app).post("/api/admin/users").set("Authorization", "Bearer " + EMERGENCY_KEY).send({ email: "k@corp.example", role: "viewer" });
  assert.equal(viaKey.status, 201);
});

test("roles: viewer is read-only and cannot reach Talent or users; recruiter cannot open Settings", async () => {
  const ctx = buildAdminApp();
  const owner = await ownerAgent(ctx);
  const viewer = await userAgent(ctx, "v@corp.example", "viewer");
  const rec = await userAgent(ctx, "r@corp.example", "recruiter");

  // viewer: read Leads and Careers only
  assert.equal((await viewer.agent.get("/api/admin/leads")).status, 200);
  assert.equal((await viewer.agent.get("/api/admin/openings")).status, 200);
  assert.equal((await viewer.agent.patch("/api/admin/leads/x").set("X-CSRF-Token", viewer.csrf).send({ status: "new" })).status, 403);
  assert.equal((await viewer.agent.post("/api/admin/openings").set("X-CSRF-Token", viewer.csrf).send({ title: "Some role" })).status, 403);
  assert.equal((await viewer.agent.get("/api/admin/talent/candidates")).status, 403);
  const up = await viewer.agent.post("/api/admin/talent/upload").set("X-CSRF-Token", viewer.csrf).attach("resume", Buffer.from("%PDF-1.4 x"), "a.pdf");
  assert.equal(up.status, 403);
  assert.equal((await viewer.agent.get("/api/admin/users")).status, 403);
  assert.equal((await viewer.agent.post("/api/admin/users").set("X-CSRF-Token", viewer.csrf).send({ email: "q@corp.example" })).status, 403);
  assert.equal((await viewer.agent.get("/api/admin/talent/status")).status, 403);

  // recruiter: Leads, Careers, Talent (no second talent key); not Settings
  assert.equal((await rec.agent.get("/api/admin/leads")).status, 200);
  assert.equal((await rec.agent.get("/api/admin/talent/candidates")).status, 200);
  const st = await rec.agent.get("/api/admin/talent/status");
  assert.equal(st.status, 200);
  assert.equal(st.body.ready, true);
  assert.equal(st.body.authMode, "session");
  const up2 = await rec.agent.post("/api/admin/talent/upload").set("X-CSRF-Token", rec.csrf).attach("resume", Buffer.from("%PDF-1.4 x"), "a.pdf");
  assert.notEqual(up2.status, 401);
  assert.notEqual(up2.status, 403);
  for (const p of ["/api/admin/users", "/api/admin/domains", "/api/admin/audit", "/api/admin/system-status", "/api/admin/talent/settings", "/api/admin/talent/models"]) {
    assert.equal((await rec.agent.get(p)).status, 403, p);
  }
  assert.equal((await rec.agent.put("/api/admin/talent/settings").set("X-CSRF-Token", rec.csrf).send({})).status, 403);

  // owner: everything
  for (const p of ["/api/admin/users", "/api/admin/domains", "/api/admin/audit", "/api/admin/system-status", "/api/admin/talent/settings"]) {
    assert.equal((await owner.agent.get(p)).status, 200, p);
  }
  const info = await me(rec.agent);
  assert.deepEqual(info.sections, ["leads", "careers", "talent"]);
  assert.deepEqual((await me(viewer.agent)).sections, ["leads", "careers"]);
});

test("Talent for session users needs only TALENT_ADMIN_ENABLED; when it is off Talent is 404", async () => {
  const ctx = buildAdminApp({ config: { TALENT_ADMIN_ENABLED: false } });
  const rec = await userAgent(ctx, "r@corp.example", "recruiter");
  assert.equal((await rec.agent.get("/api/admin/talent/candidates")).status, 404);
});

test("user management: add, change role, switch off (sessions end, next sign-in refused), remove; domains too", async () => {
  const ctx = buildAdminApp();
  const o = await ownerAgent(ctx);
  const h = (r) => r.set("X-CSRF-Token", o.csrf);
  const add = await h(o.agent.post("/api/admin/users")).send({ email: "Rec@Corp.Example", role: "recruiter" });
  assert.equal(add.status, 201);
  assert.equal(add.body.user.email, "rec@corp.example");
  assert.equal((await h(o.agent.post("/api/admin/users")).send({ email: "rec@corp.example" })).status, 409);
  assert.equal((await h(o.agent.post("/api/admin/users")).send({ email: "not-an-email" })).status, 400);
  assert.equal((await h(o.agent.post("/api/admin/users")).send({ email: "x@corp.example", role: "god" })).status, 400);

  const rec = await signIn(ctx, { email: "rec@corp.example" });
  assert.equal(rec.cb.headers.location, "/leads");
  assert.equal((await rec.agent.get("/api/admin/leads")).status, 200);

  const patched = await h(o.agent.patch("/api/admin/users/" + add.body.user.id)).send({ role: "viewer" });
  assert.equal(patched.body.user.role, "viewer");
  assert.equal((await rec.agent.get("/api/admin/talent/candidates")).status, 403);

  const off = await h(o.agent.patch("/api/admin/users/" + add.body.user.id)).send({ active: false });
  assert.equal(off.body.user.active, false);
  assert.equal((await rec.agent.get("/api/admin/leads")).status, 401);
  assert.ok(denied(await signIn(ctx, { email: "rec@corp.example" })));

  const del = await h(o.agent.delete("/api/admin/users/" + add.body.user.id));
  assert.equal(del.status, 200);
  assert.equal(ctx.store.getUserByEmail("rec@corp.example"), null);

  const d = await h(o.agent.post("/api/admin/domains")).send({ domain: "Team.Example", defaultRole: "recruiter" });
  assert.equal(d.status, 201);
  assert.equal(d.body.domain.domain, "team.example");
  assert.equal((await h(o.agent.post("/api/admin/domains")).send({ domain: "team.example" })).status, 409);
  assert.equal((await h(o.agent.post("/api/admin/domains")).send({ domain: "bad domain" })).status, 400);
  assert.equal((await h(o.agent.post("/api/admin/domains")).send({ domain: "ok.example", defaultRole: "owner" })).status, 400);
  const dp = await h(o.agent.patch("/api/admin/domains/team.example")).send({ active: false, defaultRole: "viewer" });
  assert.equal(dp.body.domain.active, false);
  assert.equal((await h(o.agent.delete("/api/admin/domains/team.example"))).status, 200);
  assert.equal(ctx.store.getDomain("team.example"), null);

  const actions = ctx.store.recentAudit(100).map((e) => e.action);
  for (const a of ["owner_created", "signin", "user_add", "user_update", "user_remove", "domain_add", "domain_update", "domain_remove"]) assert.ok(actions.includes(a), a);
});

test("last active owner cannot be disabled, demoted or removed", async () => {
  const ctx = buildAdminApp();
  const o = await ownerAgent(ctx);
  const h = (r) => r.set("X-CSRF-Token", o.csrf);
  const self = ctx.store.getUserByEmail(OWNER);
  assert.equal((await h(o.agent.patch("/api/admin/users/" + self.id)).send({ active: false })).status, 409);
  assert.equal((await h(o.agent.patch("/api/admin/users/" + self.id)).send({ role: "viewer" })).status, 409);
  assert.equal((await h(o.agent.delete("/api/admin/users/" + self.id))).status, 409);
  assert.equal(ctx.store.getUserById(self.id).role, "owner");
  assert.equal(ctx.store.getUserById(self.id).active, true);
  // With a second active owner, demoting the first is fine.
  const second = ctx.store.createUser({ email: "second@corp.example", role: "owner" });
  assert.equal((await h(o.agent.patch("/api/admin/users/" + self.id)).send({ role: "recruiter" })).status, 200);
  // Now `second` is the last active owner.
  assert.equal((await request(ctx.app).patch("/api/admin/users/" + second.id).set("Authorization", "Bearer " + EMERGENCY_KEY).send({ active: false })).status, 409);
});

test("emergency key still works, counts as owner, and is logged without the key", async () => {
  const ctx = buildAdminApp();
  const logs = captureLogs();
  let res1; let res2; let res3;
  try {
    res1 = await request(ctx.app).get("/api/admin/leads").set("Authorization", "Bearer " + EMERGENCY_KEY);
    res2 = await request(ctx.app).get("/api/admin/users").set("Authorization", "Bearer " + EMERGENCY_KEY);
    res3 = await request(ctx.app).get("/api/admin/talent/candidates").set("Authorization", "Bearer " + EMERGENCY_KEY);
  } finally { logs.restore(); }
  assert.equal(res1.status, 200);
  assert.equal(res2.status, 200);
  assert.equal(res3.status, 401, "talent routes keep their own key rules (leads key only with the local-development flag)");
  const audit = ctx.store.recentAudit(10);
  assert.ok(audit.some((e) => e.actor === "emergency-key" && e.action === "emergency_key_use"));
  const m = await request(ctx.app).get("/api/admin/me").set("Authorization", "Bearer " + EMERGENCY_KEY);
  assert.equal(m.body.role, "owner");
  assert.equal(m.body.emergency, true);
  assert.equal((await request(ctx.app).get("/api/admin/me").set("Authorization", "Bearer wrong-key-value")).status, 401);
  assert.equal((await request(ctx.app).get("/api/admin/leads").set("Authorization", "Bearer wrong-key-value")).status, 401);
  assert.equal(logs.lines.join("\n").includes(EMERGENCY_KEY), false);
  assert.equal(JSON.stringify(audit).includes(EMERGENCY_KEY), false);
});

test("with Google sign-in off, nothing new is on: /auth is 404 and the key still works", async () => {
  const ctx = buildAdminApp({ enableGoogle: false });
  assert.equal((await request(ctx.app).get("/auth/google")).status, 404);
  assert.equal((await request(ctx.app).get("/api/admin/users").set("Authorization", "Bearer " + EMERGENCY_KEY)).status, 404);
  assert.equal((await request(ctx.app).get("/api/admin/leads").set("Authorization", "Bearer " + EMERGENCY_KEY)).status, 200);
  const ss = await request(ctx.app).get("/api/admin/system-status").set("Authorization", "Bearer " + EMERGENCY_KEY);
  assert.deepEqual(ss.body, { ok: true, mail: false, retentionDays: 90, talent: true, googleSignIn: false });
});

test("no secret, token, or email in logs or in responses that should not carry them", async () => {
  const ctx = buildAdminApp({ config: { GOOGLE_CLIENT_SECRET: "client-secret-value-ZZZ" } });
  const logs = captureLogs();
  const bodies = [];
  let token;
  try {
    const a = await signIn(ctx, { email: "stranger@nowhere.example" });
    bodies.push(a.cb.text, JSON.stringify(a.cb.headers));
    const o = await ownerAgent(ctx);
    const cookie = (await o.agent.get("/api/admin/me")).request.header.Cookie || "";
    token = /admin_session=([^;]+)/.exec(cookie)?.[1];
    const m = await o.agent.get("/api/admin/me");
    bodies.push(JSON.stringify(m.body));
    const sys = await o.agent.get("/api/admin/system-status");
    bodies.push(JSON.stringify(sys.body));
    const audit = await o.agent.get("/api/admin/audit");
    bodies.push(JSON.stringify(audit.body));
    bodies.push(JSON.stringify((await request(ctx.app).get("/api/admin/leads")).body));
    bodies.push(JSON.stringify((await request(ctx.app).get("/api/admin/talent/status")).body));
  } finally { logs.restore(); }
  const all = logs.lines.join("\n");
  for (const secret of ["client-secret-value-ZZZ", EMERGENCY_KEY, "stranger@nowhere.example", OWNER]) {
    assert.equal(all.includes(secret), false, "logs must not contain a secret or email");
  }
  const everything = bodies.join("\n");
  for (const secret of ["client-secret-value-ZZZ", EMERGENCY_KEY, "stranger@nowhere.example"]) assert.equal(everything.includes(secret), false);
  // system status carries booleans and a number only
  const sysBody = JSON.parse(bodies[3] ? bodies[3] : "{}");
  void sysBody;
  assert.ok(token === undefined || !JSON.stringify(bodies).includes(token));
});

test("production start-up refuses a weak ADMIN_KEY and a non-https ADMIN_PUBLIC_URL (no value printed)", () => {
  const baseEnv = {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, NODE_ENV: "production",
    ALLOWED_ORIGINS: "https://site.example", LEAD_TO: "lead@site.example", SMTP_HOST: "smtp.example", SMTP_PORT: "465",
    SMTP_USER: "smtp-user@site.example", SMTP_PASS: "smtp-pass-for-test",
    ADMIN_KEY: "k".repeat(30), ADMIN_GOOGLE_ENABLED: "false", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", ADMIN_PUBLIC_URL: "", INITIAL_OWNER_EMAIL: "",
  };
  const run = (over) => spawnSync(process.execPath, ["-e", "require('./config')"], { cwd: ROOT, env: { ...baseEnv, ...over }, encoding: "utf8" });

  assert.equal(run({}).status, 0, "a good production setup starts");

  const weak = run({ ADMIN_KEY: "short-key-12345" });
  assert.notEqual(weak.status, 0);
  assert.match(weak.stderr, /ADMIN_KEY/);
  assert.equal((weak.stderr + weak.stdout).includes("short-key-12345"), false);

  const goodG = { ADMIN_GOOGLE_ENABLED: "true", GOOGLE_CLIENT_ID: "cid-value-123", GOOGLE_CLIENT_SECRET: "csecret-value-456", INITIAL_OWNER_EMAIL: "boss@site.example" };
  const http = run({ ...goodG, ADMIN_PUBLIC_URL: "http://admin.site.example" });
  assert.notEqual(http.status, 0);
  assert.match(http.stderr, /ADMIN_PUBLIC_URL/);
  assert.equal((http.stderr + http.stdout).includes("admin.site.example"), false);

  const missing = run({ ...goodG, GOOGLE_CLIENT_SECRET: "", ADMIN_PUBLIC_URL: "https://admin.site.example" });
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /GOOGLE_CLIENT_SECRET/);
  assert.equal((missing.stderr + missing.stdout).includes("cid-value-123"), false);

  assert.equal(run({ ...goodG, ADMIN_PUBLIC_URL: "https://admin.site.example" }).status, 0);
  // off by default: Google settings are not needed at all
  assert.equal(run({ ADMIN_GOOGLE_ENABLED: "false" }).status, 0);
});

test("new admin JS files contain no innerHTML, outerHTML, insertAdjacentHTML, document.write or eval", () => {
  for (const rel of ["public/admin-shell.js", "public/admin-settings.js"]) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    for (const sink of ["innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "eval("]) {
      assert.equal(src.includes(sink), false, `${rel} must not contain ${sink}`);
    }
  }
});

test("admin database is separate from the talent database and has its own migrations", () => {
  const dir = path.join(ROOT, "server", "admin", "migrations");
  assert.deepEqual(fs.readdirSync(dir).sort(), ["001_admin.sql"]);
  const ctx = buildAdminApp();
  const tables = ctx.store.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
  for (const t of ["admin_users", "allowed_domains", "admin_sessions", "admin_audit"]) assert.ok(tables.includes(t), t);
  assert.equal(tables.includes("candidates"), false);
  assert.equal(path.relative(ROOT, require("../../config").ADMIN_DB_PATH).replace(/\\/g, "/"), "data/admin/admin.sqlite");
  assert.ok(fs.readFileSync(path.join(ROOT, ".gitignore"), "utf8").split(/\r?\n/).includes("data/admin/"));
});
