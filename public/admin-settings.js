(function () {
  "use strict";

  // Settings (owner only): system status, users and access, allowed domains, recent activity.
  // The AI settings box is mounted into #aiSettingsSlot by talent-ui.js.
  // All text is set with textContent. The server enforces owner-only access on every one of these routes.
  var ROLE_LABEL = { owner: "Owner", recruiter: "Recruiter", viewer: "Viewer" };

  function el(tag, className, text) {
    var n = document.createElement(tag);
    if (className) n.className = className;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }
  function byId(id) { return document.getElementById(id); }
  function clear(node) { while (node && node.firstChild) node.removeChild(node.firstChild); }
  function api(path, opt) { return window.AdminApi.fetch(path, opt); }
  function setError(msg) { var e = byId("seterr"); if (e) e.textContent = msg || ""; }

  function failMessage(r, fallback) {
    return r.json().catch(function () { return {}; }).then(function (j) { return j.error || fallback; });
  }

  function roleSelect(current, roles) {
    var sel = el("select");
    roles.forEach(function (r) {
      var o = el("option", "", ROLE_LABEL[r]);
      o.value = r;
      if (r === current) o.selected = true;
      sel.appendChild(o);
    });
    return sel;
  }

  // ---- system status (booleans and numbers only) ----
  function loadStatus() {
    var host = byId("sysStatus");
    clear(host);
    return api("/api/admin/system-status").then(function (r) {
      if (r.status === 401) { if (window.AdminLeads && window.AdminLeads.reject) window.AdminLeads.reject(); throw new Error("rejected"); }
      if (r.status === 429) throw new Error("limited");
      if (!r.ok) throw new Error("status");
      return r.json();
    }).then(function (s) {
      [["Email sending", s.mail ? "On" : "Off"], ["Lead retention", s.retentionDays + " days"], ["Talent", s.talent ? "On" : "Off"], ["Google sign-in", s.googleSignIn ? "On" : "Off"]]
        .forEach(function (pair) {
          var row = el("div", "sysrow");
          row.appendChild(el("span", "", pair[0]));
          row.appendChild(el("b", "", pair[1]));
          host.appendChild(row);
        });
    }).catch(function (e) {
      var msg = e && e.message === "rejected" ? "Key rejected. Sign in again."
        : e && e.message === "limited" ? "Too many attempts. Wait a few minutes and refresh."
        : "Cannot load the system status.";
      host.appendChild(el("p", "err", msg));
    });
  }

  // ---- users ----
  var removeArmed = null;

  function userRow(u) {
    var row = el("div", "trow");
    var who = el("div", "who", u.displayName || u.email);
    who.appendChild(el("small", "", u.email + (u.lastLoginAt ? " | last sign-in " + String(u.lastLoginAt).slice(0, 10) : " | never signed in")));
    row.appendChild(who);
    var sel = roleSelect(u.role, ["owner", "recruiter", "viewer"]);
    sel.setAttribute("aria-label", "Role for " + u.email);
    sel.addEventListener("change", function () { patchUser(u.id, { role: sel.value }); });
    row.appendChild(sel);
    row.appendChild(el("span", u.active ? "tag on" : "tag", u.active ? "On" : "Off"));
    var toggle = el("button", "btn btn-ghost btn-sm", u.active ? "Switch off" : "Switch on");
    toggle.type = "button";
    toggle.addEventListener("click", function () { patchUser(u.id, { active: !u.active }); });
    row.appendChild(toggle);
    var rm = el("button", "btn btn-danger btn-sm", "Remove");
    rm.type = "button";
    rm.addEventListener("click", function () {
      if (removeArmed !== u.id) {
        removeArmed = u.id;
        rm.textContent = "Click again to remove";
        setTimeout(function () { if (removeArmed === u.id) { removeArmed = null; rm.textContent = "Remove"; } }, 4000);
        return;
      }
      removeArmed = null;
      setError("");
      api("/api/admin/users/" + encodeURIComponent(u.id), { method: "DELETE" }).then(function (r) {
        if (!r.ok) return failMessage(r, "Could not remove that person.").then(setError);
        return loadUsers().then(loadAudit);
      });
    });
    row.appendChild(rm);
    return row;
  }

  function patchUser(id, fields) {
    setError("");
    return api("/api/admin/users/" + encodeURIComponent(id), { method: "PATCH", json: fields }).then(function (r) {
      if (!r.ok) return failMessage(r, "Could not change that person.").then(setError);
      return null;
    }).then(function () { return loadUsers().then(loadAudit); });
  }

  function loadUsers() {
    var list = byId("userList");
    var note = byId("usersNote");
    if (!window.AdminSession.googleEnabled) {
      note.textContent = "Turn on Google sign-in (ADMIN_GOOGLE_ENABLED) to manage people here.";
      byId("userForm").style.display = "none";
      clear(list);
      return Promise.resolve();
    }
    note.textContent = "Owners manage everything. Recruiters use Leads, Careers and Talent. Viewers can only read Leads and Careers.";
    byId("userForm").style.display = "";
    return api("/api/admin/users").then(function (r) {
      if (!r.ok) throw new Error("users");
      return r.json();
    }).then(function (j) {
      clear(list);
      (j.users || []).forEach(function (u) { list.appendChild(userRow(u)); });
    }).catch(function () { clear(list); list.appendChild(el("p", "err", "Cannot load the people list.")); });
  }

  // ---- domains ----
  function domainRow(d) {
    var row = el("div", "trow");
    row.appendChild(el("div", "who", d.domain));
    var sel = roleSelect(d.defaultRole, ["viewer", "recruiter"]);
    sel.setAttribute("aria-label", "Default role for " + d.domain);
    sel.addEventListener("change", function () { patchDomain(d.domain, { defaultRole: sel.value }); });
    row.appendChild(sel);
    row.appendChild(el("span", d.active ? "tag on" : "tag", d.active ? "On" : "Off"));
    var toggle = el("button", "btn btn-ghost btn-sm", d.active ? "Switch off" : "Switch on");
    toggle.type = "button";
    toggle.addEventListener("click", function () { patchDomain(d.domain, { active: !d.active }); });
    row.appendChild(toggle);
    var rm = el("button", "btn btn-danger btn-sm", "Remove");
    rm.type = "button";
    rm.addEventListener("click", function () {
      if (removeArmed !== "d:" + d.domain) {
        removeArmed = "d:" + d.domain;
        rm.textContent = "Click again to remove";
        setTimeout(function () { if (removeArmed === "d:" + d.domain) { removeArmed = null; rm.textContent = "Remove"; } }, 4000);
        return;
      }
      removeArmed = null;
      setError("");
      api("/api/admin/domains/" + encodeURIComponent(d.domain), { method: "DELETE" }).then(function (r) {
        if (!r.ok) return failMessage(r, "Could not remove that domain.").then(setError);
        return loadDomains().then(loadAudit);
      });
    });
    row.appendChild(rm);
    return row;
  }

  function patchDomain(domain, fields) {
    setError("");
    return api("/api/admin/domains/" + encodeURIComponent(domain), { method: "PATCH", json: fields }).then(function (r) {
      if (!r.ok) return failMessage(r, "Could not change that domain.").then(setError);
      return null;
    }).then(function () { return loadDomains().then(loadAudit); });
  }

  function loadDomains() {
    var list = byId("domainList");
    var panel = byId("domainForm");
    if (!window.AdminSession.googleEnabled) {
      panel.style.display = "none";
      clear(list);
      return Promise.resolve();
    }
    panel.style.display = "";
    return api("/api/admin/domains").then(function (r) {
      if (!r.ok) throw new Error("domains");
      return r.json();
    }).then(function (j) {
      clear(list);
      if (!(j.domains || []).length) list.appendChild(el("p", "muted", "No domains allowed yet."));
      (j.domains || []).forEach(function (d) { list.appendChild(domainRow(d)); });
    }).catch(function () { clear(list); list.appendChild(el("p", "err", "Cannot load the domain list.")); });
  }

  // ---- recent activity (read only) ----
  function loadAudit() {
    var list = byId("auditList");
    if (!window.AdminSession.googleEnabled) {
      clear(list);
      list.appendChild(el("p", "muted", "Activity is recorded when Google sign-in is on."));
      return Promise.resolve();
    }
    return api("/api/admin/audit?limit=25").then(function (r) {
      if (!r.ok) throw new Error("audit");
      return r.json();
    }).then(function (j) {
      clear(list);
      if (!(j.entries || []).length) list.appendChild(el("p", "muted", "Nothing recorded yet."));
      (j.entries || []).forEach(function (e) {
        var row = el("div", "trow");
        row.appendChild(el("span", "muted", String(e.time).replace("T", " ").slice(0, 19)));
        row.appendChild(el("b", "", e.action));
        var detail = [e.target, e.reasonCode].filter(Boolean).join(" | ");
        row.appendChild(el("span", "muted", (e.actor === "emergency-key" ? "emergency key" : e.actor === "anonymous" ? "not signed in" : "user") + (detail ? " | " + detail : "")));
        list.appendChild(row);
      });
    }).catch(function () { clear(list); list.appendChild(el("p", "err", "Cannot load recent activity.")); });
  }

  function loadAll() {
    setError("");
    return loadStatus().then(loadUsers).then(loadDomains).then(loadAudit);
  }

  function wire() {
    var uf = byId("userForm");
    var df = byId("domainForm");
    if (!uf || !df) return;
    uf.addEventListener("submit", function (e) {
      e.preventDefault();
      setError("");
      var email = byId("u-email").value.trim();
      if (!email) return;
      api("/api/admin/users", { method: "POST", json: { email: email, role: byId("u-role").value } }).then(function (r) {
        if (!r.ok) return failMessage(r, "Could not add that person.").then(setError);
        byId("u-email").value = "";
        return loadUsers().then(loadAudit);
      });
    });
    df.addEventListener("submit", function (e) {
      e.preventDefault();
      setError("");
      var domain = byId("d-domain").value.trim();
      if (!domain) return;
      api("/api/admin/domains", { method: "POST", json: { domain: domain, defaultRole: byId("d-role").value } }).then(function (r) {
        if (!r.ok) return failMessage(r, "Could not add that domain.").then(setError);
        byId("d-domain").value = "";
        return loadDomains().then(loadAudit);
      });
    });
    var nav = document.querySelectorAll(".vw");
    for (var i = 0; i < nav.length; i++) {
      nav[i].addEventListener("click", function () {
        if (this.getAttribute("data-view") === "settings" && window.AdminSession && window.AdminSession.role === "owner") loadAll();
      });
    }
  }

  wire();
})();
