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

  // ---- voice settings (owner): what the careers genie may do with sound and the microphone ----
  var VOICE_MODES = [["type", "Type"], ["typeHear", "Type + hear"], ["talk", "Talk"], ["talkRead", "Talk + read"]];

  function buildVoicePanel() {
    var panel = el("div", "panel");
    panel.id = "panelVoice";
    panel.appendChild(el("h2", "", "Voice settings"));
    panel.appendChild(el("p", "muted", "Choose how visitors can talk with the careers genie. Typing always works. Changes apply to new visits."));

    function sw(id, label) {
      var l = el("label", "f");
      l.style.cssText = "display:flex;gap:10px;align-items:center;margin-bottom:8px";
      var c = el("input"); c.type = "checkbox"; c.id = id; c.style.cssText = "width:auto;margin:0";
      l.appendChild(c); l.appendChild(document.createTextNode(label));
      panel.appendChild(l);
      return c;
    }
    var master = sw("v-master", "Voice on (off means no sound and no microphone anywhere; the genie keeps working in text)");
    panel.appendChild(el("h3", "", "Options visitors can pick"));
    var talk = sw("v-talk", "Talk: speak, and hear the genie");
    var talkRead = sw("v-talkread", "Talk + read: speak, and read the reply");
    var typeHear = sw("v-typehear", "Type + hear: type, and hear the reply");
    var typeOnly = sw("v-type", "Type: always available");
    typeOnly.checked = true; typeOnly.disabled = true;
    var exp = sw("v-exp", "Ask the opening voice question on the experiment page (/careers/exp)");

    var dl = el("label", "f", "Default option for a new visitor");
    var def = el("select"); def.id = "v-default";
    VOICE_MODES.forEach(function (m) { var o = el("option", "", m[1]); o.value = m[0]; def.appendChild(o); });
    dl.appendChild(def); panel.appendChild(dl);

    var vl = el("label", "f", "Voice for live lines (lines with a name in them)");
    var vsel = el("select"); vsel.id = "v-voice";
    vl.appendChild(vsel); panel.appendChild(vl);
    var row = el("div"); row.style.cssText = "display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:6px 0 12px";
    var test = el("button", "btn btn-ghost btn-sm", "Test this voice"); test.type = "button";
    var testMsg = el("span", "muted", "");
    row.appendChild(test); row.appendChild(testMsg); panel.appendChild(row);

    var now = el("p", "", ""); now.id = "v-now"; now.style.cssText = "font-weight:700";
    panel.appendChild(now);
    panel.appendChild(el("p", "muted", "If the chosen voice is not available for a visitor, that visitor's browser default voice is used. If the browser has no voice, the genie shows text only. Recorded lines always use the recorded clips."));

    var save = el("button", "btn btn-primary btn-sm", "Save voice settings"); save.type = "button";
    var msg = el("p", "", ""); msg.id = "v-msg"; msg.style.fontWeight = "600";
    panel.appendChild(save); panel.appendChild(msg);

    function fillVoices(selected) {
      clear(vsel);
      var add = function (v, label) { var o = el("option", "", label); o.value = v; vsel.appendChild(o); };
      add("browser-default|", "Browser default voice");
      add("chatterbox|", "My voice (Chatterbox, needs the local voice service)");
      var list = (window.speechSynthesis && window.speechSynthesis.getVoices) ? window.speechSynthesis.getVoices() : [];
      list.filter(function (v) { return /^en/i.test(v.lang); }).forEach(function (v) { add("browser|" + v.name, v.name + " (" + v.lang + ", this browser)"); });
      vsel.value = selected || "browser-default|";
      if (vsel.value !== (selected || "browser-default|")) {
        // A saved browser voice that this browser does not have: keep it in the list so it is not lost.
        var parts = String(selected).split("|");
        add(selected, (parts[1] || "Saved voice") + " (not in this browser)");
        vsel.value = selected;
      }
    }
    function summary() {
      var on = master.checked;
      [talk, talkRead, typeHear, exp, def, vsel, test].forEach(function (c) { c.disabled = !on; });
      if (!on) { now.textContent = "Right now visitors get text only. No sound, no microphone."; return; }
      var v = String(vsel.value).split("|");
      var voice = v[0] === "chatterbox" ? "your own voice (Chatterbox), with the browser default if it is offline"
        : v[0] === "browser" ? v[1] + ", with the browser default if a visitor's browser does not have it"
        : "each visitor's browser default voice";
      var opts = ["Type"].concat(VOICE_MODES.filter(function (m) { return ({ talk: talk, talkRead: talkRead, typeHear: typeHear })[m[0]] && ({ talk: talk, talkRead: talkRead, typeHear: typeHear })[m[0]].checked; }).map(function (m) { return m[1]; }));
      now.textContent = "Right now visitors can use: " + opts.join(", ") + ". Live lines are spoken in " + voice + ".";
    }
    [master, talk, talkRead, typeHear, exp].forEach(function (c) { c.addEventListener("change", summary); });
    vsel.addEventListener("change", summary);
    test.addEventListener("click", function () {
      var v = String(vsel.value).split("|");
      if (v[0] === "chatterbox") { testMsg.textContent = "Your own voice is tested from the careers page, not here."; return; }
      if (!window.speechSynthesis) { testMsg.textContent = "This browser cannot speak."; return; }
      var u = new SpeechSynthesisUtterance("Hello, and welcome to FSDS Careers.");
      if (v[0] === "browser") {
        var m = window.speechSynthesis.getVoices().filter(function (x) { return x.name === v[1]; })[0];
        if (m) u.voice = m; else testMsg.textContent = "That voice is not in this browser. The default will play.";
      }
      window.speechSynthesis.cancel(); window.speechSynthesis.speak(u);
    });
    if (window.speechSynthesis) window.speechSynthesis.addEventListener("voiceschanged", function () { fillVoices(vsel.value); summary(); });
    save.addEventListener("click", function () {
      msg.style.color = "";
      var chosen = { talk: talk.checked, talkRead: talkRead.checked, typeHear: typeHear.checked };
      if (master.checked && def.value !== "type" && !chosen[def.value]) { msg.textContent = "The default option is switched off. Pick another default or switch it on."; msg.style.color = "#a12d0a"; return; }
      var v = String(vsel.value).split("|");
      var body = { enabled: master.checked, modes: chosen, expQuestion: exp.checked, defaultMode: def.value, voice: { kind: v[0], name: v[1] || "" } };
      save.disabled = true; msg.textContent = "Saving...";
      api("/api/admin/voice-settings", { method: "PUT", json: body }).then(function (r) {
        if (!r.ok) return failMessage(r, "Could not save.").then(function (m) { msg.textContent = m; msg.style.color = "#a12d0a"; });
        msg.textContent = "Saved. New visits use this."; msg.style.color = "#1a8f4c";
        return loadAudit();
      }).catch(function () { msg.textContent = "Could not save."; msg.style.color = "#a12d0a"; }).then(function () { save.disabled = false; });
    });
    panel._apply = function (cfg) {
      master.checked = cfg.enabled !== false;
      talk.checked = !!(cfg.modes && cfg.modes.talk);
      talkRead.checked = !!(cfg.modes && cfg.modes.talkRead);
      typeHear.checked = !!(cfg.modes && cfg.modes.typeHear);
      exp.checked = cfg.expQuestion !== false;
      def.value = cfg.defaultMode || "type";
      var vo = cfg.voice || {};
      fillVoices((vo.kind || "browser-default") + "|" + (vo.name || ""));
      summary();
    };
    return panel;
  }

  function loadVoice() {
    var p = byId("panelVoice");
    if (!p) return Promise.resolve();
    return api("/api/admin/voice-settings").then(function (r) {
      if (!r.ok) throw new Error("voice");
      return r.json();
    }).then(function (j) { p._apply(j.settings || {}); })
      .catch(function () { var m = byId("v-msg"); if (m) { m.textContent = "Cannot load the voice settings."; m.style.color = "#a12d0a"; } });
  }

  // ---- interview agent (owner): whether the careers chat may ask an AI-written follow-up question ----
  function buildInterviewAgentPanel() {
    var panel = el("div", "panel");
    panel.id = "panelInterviewAgent";
    panel.appendChild(el("h2", "", "AI interview follow-ups"));
    panel.appendChild(el("p", "muted", "When on, the careers chat may ask one AI-written follow-up question after a vague answer. When off, it only uses the fixed questions."));
    var l = el("label", "f");
    l.style.cssText = "display:flex;gap:10px;align-items:center;margin-bottom:8px";
    var c = el("input"); c.type = "checkbox"; c.id = "ia-on"; c.style.cssText = "width:auto;margin:0";
    l.appendChild(c); l.appendChild(document.createTextNode("Let the interview chat ask AI follow-up questions"));
    panel.appendChild(l);
    var save = el("button", "btn btn-primary btn-sm", "Save"); save.type = "button";
    var msg = el("p", "", ""); msg.id = "ia-msg"; msg.style.fontWeight = "600";
    panel.appendChild(save); panel.appendChild(msg);
    save.addEventListener("click", function () {
      msg.style.color = "";
      save.disabled = true; msg.textContent = "Saving...";
      api("/api/admin/interview-agent-settings", { method: "PUT", json: { aiFollowUpsEnabled: c.checked } }).then(function (r) {
        if (!r.ok) return failMessage(r, "Could not save.").then(function (m) { msg.textContent = m; msg.style.color = "#a12d0a"; });
        msg.textContent = "Saved."; msg.style.color = "#1a8f4c";
        return loadAudit();
      }).catch(function () { msg.textContent = "Could not save."; msg.style.color = "#a12d0a"; }).then(function () { save.disabled = false; });
    });
    panel._apply = function (cfg) { c.checked = !!(cfg && cfg.aiFollowUpsEnabled); };
    return panel;
  }

  function loadInterviewAgent() {
    var p = byId("panelInterviewAgent");
    if (!p) return Promise.resolve();
    return api("/api/admin/interview-agent-settings").then(function (r) {
      if (!r.ok) throw new Error("interview-agent");
      return r.json();
    }).then(function (j) { p._apply(j.settings || {}); })
      .catch(function () { var m = byId("ia-msg"); if (m) { m.textContent = "Cannot load this setting."; m.style.color = "#a12d0a"; } });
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
    return loadStatus().then(loadUsers).then(loadDomains).then(loadVoice).then(loadInterviewAgent).then(loadAudit);
  }

  function wire() {
    var uf = byId("userForm");
    var df = byId("domainForm");
    if (!uf || !df) return;
    var aiPanel = byId("panelAi");
    if (aiPanel && !byId("panelVoice")) aiPanel.parentNode.insertBefore(buildVoicePanel(), aiPanel);
    if (aiPanel && !byId("panelInterviewAgent")) aiPanel.parentNode.insertBefore(buildInterviewAgentPanel(), aiPanel);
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
