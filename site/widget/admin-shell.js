(function () {
  "use strict";

  // Admin shell: who is signed in, which sections to show, the account menu, the sign-in screen,
  // the Careers lead list. All text is set with textContent. Hiding a section here is a convenience:
  // the server enforces the same rule on every route.
  var KEY = "fsds_admin_key";
  var SECTION_FOR_VIEW = { leads: "leads", openings: "careers", talent: "talent", integrations: "integrations", settings: "settings" };
  // Empty when this page is served by the Node server. For a separate host (Vercel frontend, Render/Railway
  // backend), set <meta name="api-base" content="https://your-backend.onrender.com"> in <head>.
  var API_BASE = ((document.querySelector('meta[name="api-base"]') || {}).content || "").replace(/\/$/, "");

  var session = { mode: "", role: "", email: "", csrf: "", googleEnabled: false, emergency: false };
  window.AdminSession = session;

  function getKey() {
    try { return sessionStorage.getItem(KEY) || ""; } catch (e) { return ""; }
  }
  function clearKey() {
    try { sessionStorage.removeItem(KEY); } catch (e) { /* ignore */ }
  }

  function el(tag, className, text) {
    var n = document.createElement(tag);
    if (className) n.className = className;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }
  function byId(id) { return document.getElementById(id); }

  // fetch with the right credentials: the emergency key as Bearer, or the session cookie plus the CSRF header.
  function adminFetch(path, opt) {
    opt = opt || {};
    var headers = {};
    if (session.mode === "key" && getKey()) headers.Authorization = "Bearer " + getKey();
    var method = (opt.method || "GET").toUpperCase();
    if (session.mode === "session" && session.csrf && method !== "GET") headers["X-CSRF-Token"] = session.csrf;
    if (opt.json !== undefined) {
      headers["Content-Type"] = "application/json";
      opt = Object.assign({}, opt, { body: JSON.stringify(opt.json) });
      delete opt.json;
    }
    opt.headers = Object.assign(headers, opt.headers || {});
    if (API_BASE) opt.credentials = opt.credentials || "include";
    return fetch(API_BASE + path, opt).then(function (r) {
      // A rejected emergency key: forget it and send the person back to sign in with one clear message.
      if (r.status === 401 && session.mode === "key" && getKey()) {
        clearKey();
        if (window.AdminLeads && window.AdminLeads.reject) window.AdminLeads.reject();
      }
      return r;
    });
  }
  window.AdminApi = { fetch: adminFetch };

  function fetchMe(key) {
    var headers = key ? { Authorization: "Bearer " + key } : {};
    var opt = { headers: headers };
    if (API_BASE) opt.credentials = "include";
    return fetch(API_BASE + "/api/admin/me", opt).then(function (r) {
      if (r.status === 401) return { status: 401 };
      if (!r.ok) return { status: r.status };
      return r.json().then(function (j) { j.status = 200; return j; });
    });
  }

  // ---- sections and account menu ----
  function allowed(section) {
    return session.sections ? session.sections.indexOf(section) !== -1 : true;
  }

  function applySections() {
    var buttons = document.querySelectorAll(".vw");
    var firstVisible = null;
    for (var i = 0; i < buttons.length; i++) {
      var view = buttons[i].getAttribute("data-view");
      var ok = allowed(SECTION_FOR_VIEW[view] || view);
      buttons[i].style.display = ok ? "" : "none";
      if (ok && !firstVisible) firstVisible = buttons[i];
    }
    if (session.role === "viewer") document.body.classList.add("ro"); else document.body.classList.remove("ro");
    var csv = byId("csv");
    if (csv && !allowed("leads")) csv.style.display = "none";
    return firstVisible;
  }

  function buildAccountMenu() {
    var host = byId("acct");
    if (!host) return;
    while (host.firstChild) host.removeChild(host.firstChild);
    var label = session.emergency ? "Emergency key" : session.email;
    var btn = el("button", "", label);
    btn.type = "button";
    btn.id = "acct-btn";
    btn.setAttribute("aria-haspopup", "true");
    var menu = el("div", "menu");
    menu.id = "acct-menu";
    menu.style.display = "none";
    menu.appendChild(el("p", "", label));
    menu.appendChild(el("span", "role", session.role));
    var out = el("button", "btn btn-primary btn-sm", "Sign out");
    out.type = "button";
    out.id = "acct-signout";
    out.addEventListener("click", signOut);
    menu.appendChild(el("br"));
    menu.appendChild(out);
    btn.addEventListener("click", function () {
      menu.style.display = menu.style.display === "none" ? "block" : "none";
    });
    document.addEventListener("click", function (e) {
      if (!host.contains(e.target)) menu.style.display = "none";
    });
    host.appendChild(btn);
    host.appendChild(menu);
    host.style.display = "inline-block";
    var oldOut = byId("out");
    if (oldOut) oldOut.style.display = "none";
  }

  function signOut() {
    if (session.mode === "session") {
      adminFetch("/api/admin/auth/logout", { method: "POST" }).then(function () { location.reload(); }, function () { location.reload(); });
      return;
    }
    clearKey();
    location.reload();
  }

  function apply(info, mode) {
    session.mode = mode;
    session.role = info.role || "owner";
    session.email = info.email || "";
    session.csrf = info.csrfToken || "";
    session.emergency = Boolean(info.emergency) || mode === "key";
    session.googleEnabled = Boolean(info.googleEnabled);
    session.sections = info.sections || ["leads", "careers", "talent", "integrations", "settings"];
    buildAccountMenu();
    applySections();
  }

  // ---- sign-in screen ----
  function setupGate(googleEnabled) {
    var form = byId("gform");
    if (!form) return;
    var denied = /[?&]signin=denied\b/.test(location.search);
    if (denied) {
      byId("gerr").textContent = "Sign-in was not successful. If you should have access, ask the owner.";
      try { history.replaceState(null, "", location.pathname); } catch (e) { /* ignore */ }
    }
    if (!googleEnabled || byId("gate-sso")) return;
    var keyInput = byId("gkey");
    var keyRow = byId("gkey-row") || keyInput;
    var submit = form.querySelector("button[type=submit]");
    var intro = form.querySelector("p.intro") || form.querySelector("p");
    if (intro) intro.textContent = "Sign in with your work Google account to see leads, careers and talent.";
    var box = el("div", "gate-sso");
    box.id = "gate-sso";
    var google = el("a", "btn btn-primary", "");
    google.href = "/auth/google";
    google.id = "gate-google";
    google.innerHTML = '<svg class="g-ico" viewBox="0 0 24 24"><path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"/><path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"/><path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"/><path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"/></svg><span>Sign in with Google</span>';
    var orRow = el("div", "gate-sso-or", "or");
    var emergency = el("button", "link", "Use emergency key");
    emergency.type = "button";
    emergency.id = "gate-emergency";
    emergency.style.marginTop = "0";
    box.appendChild(google);
    box.appendChild(orRow);
    box.appendChild(emergency);
    form.insertBefore(box, keyRow);
    keyRow.style.display = "none";
    if (submit) submit.style.display = "none";
    emergency.addEventListener("click", function () {
      keyRow.style.display = "";
      if (submit) submit.style.display = "";
      emergency.style.display = "none";
      keyInput.focus();
    });
  }

  // ---- Careers: job openings (existing) plus leads that came from the careers page ----
  var careersBuilt = false;
  function buildCareersLeads() {
    var host = byId("viewOpenings");
    if (!host || careersBuilt) return;
    careersBuilt = true;
    var panel = el("div", "panel");
    panel.id = "careersLeads";
    panel.appendChild(el("h2", "", "Leads from the careers page"));
    var err = el("p", "err");
    err.id = "careersLeadsErr";
    var list = el("div");
    list.id = "careersLeadsList";
    panel.appendChild(err);
    panel.appendChild(list);
    host.appendChild(panel);
  }

  function loadCareersLeads() {
    buildCareersLeads();
    var list = byId("careersLeadsList");
    var err = byId("careersLeadsErr");
    if (!list) return;
    err.textContent = "";
    adminFetch("/api/admin/leads").then(function (r) {
      if (!r.ok) throw new Error("load");
      return r.json();
    }).then(function (j) {
      while (list.firstChild) list.removeChild(list.firstChild);
      var rows = (j.leads || []).filter(function (l) { return l.source === "careers"; });
      if (!rows.length) {
        list.appendChild(el("p", "muted", "No applications from the careers page yet."));
        return;
      }
      rows.forEach(function (l) {
        var row = el("div", "trow");
        var who = el("div", "who", l.name || "Unnamed");
        who.appendChild(el("small", "", (l.query || "General profile") + (l.experience ? " | " + l.experience + " years" : "")));
        row.appendChild(who);
        row.appendChild(el("span", "tag", l.status || "new"));
        row.appendChild(el("span", "muted", l.receivedAt ? String(l.receivedAt).slice(0, 10) : ""));
        list.appendChild(row);
      });
    }).catch(function () {
      err.textContent = "Cannot load the careers leads.";
    });
  }

  // ---- start up ----
  function showView(button) {
    if (button) button.click();
  }

  function startSession(info) {
    apply(info, "session");
    var first = applySections();
    if (window.AdminLeads && window.AdminLeads.start) window.AdminLeads.start();
    var current = document.querySelector(".vw.on");
    if (current && current.style.display === "none") showView(first);
  }

  function init() {
    var nav = document.querySelectorAll(".vw");
    for (var i = 0; i < nav.length; i++) {
      nav[i].addEventListener("click", function () {
        if (this.getAttribute("data-view") === "openings") loadCareersLeads();
        var v = this.getAttribute("data-view");
        var ints = byId("viewIntegrations");
        var sets = byId("viewSettings");
        if (ints) ints.style.display = v === "integrations" ? "" : "none";
        if (sets) sets.style.display = v === "settings" ? "" : "none";
      });
    }

    var form = byId("gform");
    if (form) {
      // After the emergency key is typed, the page's own handler stores it; then learn the role.
      form.addEventListener("submit", function () {
        var k = getKey();
        if (!k) return;
        fetchMe(k).then(function (info) {
          if (info.status === 200 && info.authenticated) apply(info, "key");
          else if (info.status === 404) apply({ role: "owner", emergency: true, googleEnabled: false }, "key");
        }).catch(function () { /* the page shows its own error */ });
      });
    }

    var key = getKey();
    var first = key ? fetchMe(key) : Promise.resolve({ status: 401 });
    first.then(function (info) {
      if (info.status === 429) { // locked out by earlier wrong keys: say so on the sign-in screen instead of a blank panel
        var ge429 = byId("gerr");
        if (ge429) ge429.textContent = "Too many wrong attempts. Wait about 10 minutes, then try again.";
      }
      if (info.status === 200 && info.authenticated) { apply(info, "key"); return null; }
      if (info.status === 404 && key) { apply({ role: "owner", emergency: true, googleEnabled: false }, "key"); return null; }
      if (key && info.status === 401) { // a stale key must not hide a valid session
        clearKey();
        var ge = byId("gerr");
        if (ge) ge.textContent = "Key rejected. Sign in again.";
      }
      return fetchMe("");
    }).then(function (info) {
      if (info === null) return;
      if (info.status === 200 && info.authenticated) { startSession(info); return; }
      setupGate(info.status === 200 && info.googleEnabled);
    }).catch(function () {
      setupGate(false);
    });
  }

  init();
})();
