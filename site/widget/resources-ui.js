(function () {
  "use strict";

  var ADMIN_SESSION_KEY = "fsds_admin_key";
  var safeText = (window.TalentEscape && window.TalentEscape.safeText) || function (v) { return String(v == null ? "" : v); };

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = safeText(text);
    return node;
  }
  function clearEl(node) { while (node.firstChild) node.removeChild(node.firstChild); }

  function rApi(path, opt) {
    opt = opt || {};
    var h = {};
    var k = sessionStorage.getItem(ADMIN_SESSION_KEY);
    if (k) h.Authorization = "Bearer " + k;
    var S = window.AdminSession;
    if (S && S.mode === "session" && S.csrf && opt.method && opt.method !== "GET") h["X-CSRF-Token"] = S.csrf;
    opt.headers = Object.assign(h, opt.headers || {});
    return fetch(path, opt);
  }

  var container = document.getElementById("viewResources");
  if (!container) return;

  var LABELS = {
    availability: { available: "Available", placed: "Placed", "on-bench": "On bench" },
    category: { salesforce: "Salesforce", marketing: "Marketing", "data-ai": "Data & AI", security: "Security", erp: "ERP", other: "Other" },
  };

  var state = { loaded: false, resources: [], options: { availability: [], categories: [] }, editingId: null };

  function buildSkeleton() {
    clearEl(container);

    var intro = el("div", "panel");
    intro.appendChild(el("h2", "", "Resources bench"));
    intro.appendChild(el("p", "", "People available to place, shown on the public Resources page when marked Available. Not candidate resumes, just a role, experience level and skill list. No names or contact details."));
    container.appendChild(intro);

    var formPanel = el("div", "panel");
    formPanel.id = "r-form-panel";
    formPanel.style.marginTop = "16px";
    formPanel.appendChild(el("h2", "", "Add a profile"));
    formPanel.id = "r-form-panel";

    var form = el("form");
    form.id = "r-form";

    function field(label, input) {
      var l = el("label", "f", label);
      l.appendChild(input);
      form.appendChild(l);
      return input;
    }

    var role = el("input"); role.id = "r-role"; role.maxLength = 140; role.placeholder = "e.g. Salesforce Vlocity Developer";
    field("Role / profile title *", role);

    var experience = el("input"); experience.id = "r-experience"; experience.maxLength = 40; experience.placeholder = "e.g. 5+ years";
    field("Experience *", experience);

    var location = el("input"); location.id = "r-location"; location.maxLength = 80; location.placeholder = "e.g. Bengaluru";
    field("Location", location);

    var skills = el("input"); skills.id = "r-skills"; skills.placeholder = "Comma-separated, e.g. Apex, Vlocity, OmniStudio";
    field("Skills", skills);

    var summary = el("textarea"); summary.id = "r-summary"; summary.rows = 3; summary.maxLength = 400; summary.placeholder = "A short line or two about this profile";
    field("Summary", summary);

    var row = el("div", "f2");
    var catSel = el("select"); catSel.id = "r-category";
    var catLabel = el("label", "f", "Category"); catLabel.appendChild(catSel);
    var availSel = el("select"); availSel.id = "r-availability";
    var availLabel = el("label", "f", "Availability"); availLabel.appendChild(availSel);
    row.appendChild(catLabel); row.appendChild(availLabel);
    form.appendChild(row);

    var notice = el("input"); notice.id = "r-notice"; notice.maxLength = 40; notice.placeholder = "e.g. 30 days";
    field("Notice period", notice);

    var actions = el("div");
    actions.style.cssText = "display:flex;gap:10px;flex-wrap:wrap;margin-top:6px";
    var saveBtn = el("button", "btn btn-primary btn-sm", "Save profile");
    saveBtn.type = "submit"; saveBtn.id = "r-save";
    var cancelBtn = el("button", "btn btn-ghost btn-sm", "Cancel edit");
    cancelBtn.type = "button"; cancelBtn.id = "r-cancel"; cancelBtn.style.display = "none";
    actions.appendChild(saveBtn); actions.appendChild(cancelBtn);
    form.appendChild(actions);

    var err = el("p", "err"); err.id = "r-form-err"; err.setAttribute("role", "alert");
    form.appendChild(err);

    formPanel.appendChild(form);
    container.appendChild(formPanel);

    var listPanel = el("div", "panel");
    listPanel.style.marginTop = "16px";
    listPanel.appendChild(el("h2", "", "Current profiles"));
    var listErr = el("p", "err"); listErr.id = "r-list-err";
    listPanel.appendChild(listErr);
    var list = el("div"); list.id = "r-list";
    listPanel.appendChild(list);
    container.appendChild(listPanel);

    form.addEventListener("submit", handleSave);
    cancelBtn.addEventListener("click", function () { resetForm(); });
  }

  function fillSelect(sel, values, labelMap) {
    clearEl(sel);
    values.forEach(function (v) {
      var o = el("option", "", (labelMap && labelMap[v]) || v);
      o.value = v;
      sel.appendChild(o);
    });
  }

  function resetForm() {
    state.editingId = null;
    document.getElementById("r-role").value = "";
    document.getElementById("r-experience").value = "";
    document.getElementById("r-location").value = "";
    document.getElementById("r-skills").value = "";
    document.getElementById("r-summary").value = "";
    document.getElementById("r-notice").value = "";
    document.getElementById("r-category").value = "other";
    document.getElementById("r-availability").value = "available";
    document.getElementById("r-save").textContent = "Save profile";
    document.getElementById("r-cancel").style.display = "none";
    document.getElementById("r-form-err").textContent = "";
  }

  function startEdit(o) {
    state.editingId = o.id;
    document.getElementById("r-role").value = o.role || "";
    document.getElementById("r-experience").value = o.experience || "";
    document.getElementById("r-location").value = o.location || "";
    document.getElementById("r-skills").value = (o.skills || []).join(", ");
    document.getElementById("r-summary").value = o.summary || "";
    document.getElementById("r-notice").value = o.noticePeriod || "";
    document.getElementById("r-category").value = o.category || "other";
    document.getElementById("r-availability").value = o.availability || "available";
    document.getElementById("r-save").textContent = "Save changes";
    document.getElementById("r-cancel").style.display = "";
    document.getElementById("r-form-err").textContent = "";
    document.getElementById("r-form-panel").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function handleSave(e) {
    e.preventDefault();
    var errEl = document.getElementById("r-form-err");
    errEl.textContent = "";
    var body = {
      role: document.getElementById("r-role").value.trim(),
      experience: document.getElementById("r-experience").value.trim(),
      location: document.getElementById("r-location").value.trim(),
      skills: document.getElementById("r-skills").value,
      summary: document.getElementById("r-summary").value.trim(),
      noticePeriod: document.getElementById("r-notice").value.trim(),
      category: document.getElementById("r-category").value,
      availability: document.getElementById("r-availability").value,
    };
    if (!body.role || body.role.length < 2) { errEl.textContent = "Please give the role/profile a name (at least 2 characters)."; return; }
    if (!body.experience) { errEl.textContent = "Please add the experience level (e.g. \"3 years\")."; return; }
    var saveBtn = document.getElementById("r-save");
    saveBtn.disabled = true;
    var method = state.editingId ? "PUT" : "POST";
    var url = state.editingId ? "/api/admin/resources/" + encodeURIComponent(state.editingId) : "/api/admin/resources";
    rApi(url, { method: method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
      .then(function (res) {
        if (!res.ok) throw new Error(res.body.error || "Could not save this profile.");
        resetForm();
        return loadResources();
      })
      .catch(function (err) { errEl.textContent = safeText(err.message); })
      .then(function () { saveBtn.disabled = false; });
  }

  function removeResource(o) {
    if (!window.confirm("Remove this profile (" + o.role + ")? This cannot be undone.")) return;
    rApi("/api/admin/resources/" + encodeURIComponent(o.id), { method: "DELETE" })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
      .then(function (res) {
        if (!res.ok) throw new Error(res.body.error || "Could not delete this profile.");
        return loadResources();
      })
      .catch(function (err) { document.getElementById("r-list-err").textContent = safeText(err.message); });
  }

  function renderList() {
    var listEl = document.getElementById("r-list");
    if (!listEl) return;
    clearEl(listEl);
    if (!state.resources.length) {
      listEl.appendChild(el("p", "", "No profiles yet. Add one above."));
      return;
    }
    state.resources.forEach(function (o) {
      var row = el("div");
      row.style.cssText = "display:flex;justify-content:space-between;align-items:center;padding:10px 0;border-bottom:1px solid var(--line);gap:10px;flex-wrap:wrap";

      var info = el("div");
      info.appendChild(el("strong", "", safeText(o.role)));
      var metaBits = [o.experience, o.location, (LABELS.category[o.category] || o.category), (LABELS.availability[o.availability] || o.availability)].filter(Boolean);
      info.appendChild(el("span", "pill", metaBits.join(" | ")));
      if ((o.skills || []).length) info.appendChild(el("div", "achips", (o.skills || []).join(", ")));
      info.style.display = "flex"; info.style.flexDirection = "column"; info.style.gap = "4px";

      var btns = el("div");
      btns.style.cssText = "display:flex;gap:8px;flex-wrap:wrap";
      var editBtn = el("button", "btn btn-ghost btn-sm", "Edit");
      editBtn.type = "button";
      editBtn.addEventListener("click", function () { startEdit(o); });
      var delBtn = el("button", "btn btn-danger btn-sm", "Remove");
      delBtn.type = "button";
      delBtn.addEventListener("click", function () { removeResource(o); });
      btns.appendChild(editBtn); btns.appendChild(delBtn);

      row.appendChild(info); row.appendChild(btns);
      listEl.appendChild(row);
    });
  }

  function loadResources() {
    return rApi("/api/admin/resources")
      .then(function (r) {
        if (r.status === 401 || r.status === 403) { container.innerHTML = ""; container.appendChild(el("p", "err", "Sign in again to manage resources.")); throw 0; }
        if (!r.ok) throw new Error("Could not load the resources bench.");
        return r.json();
      })
      .then(function (j) {
        state.resources = j.resources || [];
        var opts = j.options || {};
        state.options.availability = opts.availability || ["available", "placed", "on-bench"];
        state.options.categories = opts.categories || ["salesforce", "marketing", "data-ai", "security", "erp", "other"];
        fillSelect(document.getElementById("r-category"), state.options.categories, LABELS.category);
        fillSelect(document.getElementById("r-availability"), state.options.availability, LABELS.availability);
        renderList();
      })
      .catch(function (err) {
        if (err === 0) return;
        var listErr = document.getElementById("r-list-err");
        if (listErr) listErr.textContent = safeText(err.message || "Could not load the resources bench.");
      });
  }

  function loadAll() {
    buildSkeleton();
    resetForm();
    loadResources();
  }

  document.querySelectorAll(".vw").forEach(function (b) {
    b.addEventListener("click", function () {
      if (b.getAttribute("data-view") === "resources") {
        container.style.display = "";
        if (!state.loaded) { state.loaded = true; loadAll(); }
      } else {
        container.style.display = "none";
      }
    });
  });
})();
