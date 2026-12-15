(function () {
  "use strict";

  var ADMIN_SESSION_KEY = "fsds_admin_key";
  var TALENT_KEY = "fsds_talent_admin_key";
  // Empty when this page is served by the Node server. For a separate host (Vercel frontend, Render/Railway
  // backend), set <meta name="api-base" content="https://your-backend.onrender.com"> in <head>.
  var API_BASE = ((document.querySelector('meta[name="api-base"]') || {}).content || "").replace(/\/$/, "");
  var safeText = (window.TalentEscape && window.TalentEscape.safeText) || function (v) { return String(v == null ? "" : v); };

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = safeText(text);
    return node;
  }

  function clearEl(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  // Each action (upload, match, AI analysis, erase) shows its own message next to its own button.
  // Starting any action, or reloading the view, clears every earlier action message so a stale error never lingers.
  // The AI settings box has its own messages (t-set-msg, t-models-out). Any new action clears the old ones.
  function clearSettingsMessages() {
    var sm = document.getElementById("t-set-msg");
    if (sm) sm.textContent = "";
    var mo = document.getElementById("t-models-out");
    if (mo) clearEl(mo);
  }

  function clearActionMessages() {
    clearSettingsMessages();
    var old = container ? container.querySelectorAll(".t-action-msg") : [];
    for (var i = old.length - 1; i >= 0; i--) {
      if (old[i].parentNode) old[i].parentNode.removeChild(old[i]);
    }
    var up = document.getElementById("t-upload-err");
    if (up) up.textContent = "";
    var ur = document.getElementById("t-upload-result");
    if (ur) clearEl(ur);
    var ce = document.getElementById("t-cand-err");
    if (ce) ce.textContent = "";
  }

  // Put a message right after the button that started the action. Without a button it goes to the candidates line.
  function showActionMessage(anchor, action, text) {
    var msg = safeText(text);
    if (!anchor || !anchor.parentNode) {
      document.getElementById("t-cand-err").textContent = msg;
      return;
    }
    var p = el("p", "err t-action-msg", msg);
    p.setAttribute("data-action", action);
    p.style.flexBasis = "100%";
    p.style.margin = "4px 0 0";
    anchor.parentNode.insertBefore(p, anchor.nextSibling);
  }

  // keyMode is decided from GET /api/admin/talent/status: "leads" (talent routes accept the leads key),
  // "separate" (a talent key is required) or "" (not known yet).
  var keyMode = "";

  // Signed-in session (Google sign-in): the cookie carries the login, so no key is sent.
  function sessionInfo() {
    var S = window.AdminSession;
    return S && S.mode === "session" ? S : null;
  }

  function getAuthKey() {
    if (sessionInfo()) return "";
    var admin = sessionStorage.getItem(ADMIN_SESSION_KEY) || "";
    var talent = sessionStorage.getItem(TALENT_KEY) || "";
    if (keyMode === "leads") return admin;
    if (keyMode === "separate") return talent;
    return admin || talent;
  }

  function setTalentKey(val) {
    sessionStorage.setItem(TALENT_KEY, String(val || ""));
  }

  function clearTalentKey() {
    sessionStorage.removeItem(TALENT_KEY);
  }

  function tApi(path, opt) {
    opt = opt || {};
    var base = {};
    var key = getAuthKey();
    if (key) base.Authorization = "Bearer " + key;
    var sess = sessionInfo();
    if (sess && sess.csrf && opt.method && opt.method !== "GET") base["X-CSRF-Token"] = sess.csrf;
    var headers = Object.assign(base, opt.headers || {});
    var fullOpt = Object.assign({}, opt, { headers: headers });
    if (API_BASE) fullOpt.credentials = fullOpt.credentials || "include";
    return fetch(API_BASE + path, fullOpt);
  }

  var container = document.getElementById("viewTalent");
  if (!container) return;

  var state = {
    unlocked: false,
    settings: null,
    candidates: [],
    jobs: [],
    selectedCandidateId: null,
    selectedCandidateDetail: null,
    lastMatch: null,
    lastFit: null,
    lastAi: null,
    rankedByJob: {},
    auditEntries: [],
    confirmAction: null,
  };

  function buildSkeleton() {
    clearEl(container);

    var banner = el("div", "sample", "Candidate data. Internal use only.");
    banner.style.display = "block";
    banner.id = "t-banner";
    container.appendChild(banner);

    var gate = el("div", "panel");
    gate.id = "t-gate";
    gate.style.marginTop = "16px";
    gate.style.display = "none";
    var gForm = el("form");
    gForm.id = "t-gate-form";
    gForm.style.display = "none";
    gForm.style.gap = "10px";
    gForm.style.flexWrap = "wrap";
    gForm.style.marginBottom = "10px";
    var gInput = el("input");
    gInput.type = "password";
    gInput.id = "t-gate-input";
    gInput.placeholder = "Talent access key";
    gInput.autocomplete = "off";
    gInput.style.flex = "1";
    gInput.style.minWidth = "220px";
    gInput.style.padding = "10px 14px";
    gInput.style.borderRadius = "12px";
    gInput.style.border = "1.5px solid var(--line)";
    var gBtn = el("button", "btn btn-primary btn-sm", "Unlock Talent");
    gBtn.type = "submit";
    gForm.appendChild(gInput);
    gForm.appendChild(gBtn);
    var gErr = el("p", "err");
    gErr.id = "t-gate-err";
    gErr.setAttribute("role", "alert");
    gate.appendChild(gForm);
    gate.appendChild(gErr);
    container.appendChild(gate);

    var body = el("div");
    body.id = "t-body";
    body.style.display = "none";
    container.appendChild(body);

    // Confirm bar (reusable for erase candidate & remove API key)
    var confBox = el("div", "panel");
    confBox.id = "t-confirm-box";
    confBox.style.display = "none";
    confBox.style.borderLeft = "6px solid var(--people)";
    var confMsg = el("p", "", "");
    confMsg.id = "t-confirm-msg";
    var confActions = el("div");
    confActions.style.display = "flex";
    confActions.style.gap = "10px";
    var confYes = el("button", "btn btn-danger btn-sm", "Confirm");
    confYes.id = "t-confirm-yes";
    confYes.type = "button";
    var confNo = el("button", "btn btn-ghost btn-sm", "Cancel");
    confNo.id = "t-confirm-no";
    confNo.type = "button";
    confActions.appendChild(confYes);
    confActions.appendChild(confNo);
    confBox.appendChild(confMsg);
    confBox.appendChild(confActions);
    body.appendChild(confBox);

    // a. Upload section
    var upPanel = el("div", "panel");
    upPanel.style.marginTop = "16px";
    upPanel.appendChild(el("h2", "", "Upload resume"));
    upPanel.appendChild(el("p", "", "Accepted formats: PDF, DOCX, DOC. Maximum file size: 5 MB."));
    var upForm = el("form");
    upForm.id = "t-upload-form";
    upForm.style.display = "flex";
    upForm.style.gap = "10px";
    upForm.style.flexWrap = "wrap";
    upForm.style.alignItems = "center";
    var upFile = el("input");
    upFile.type = "file";
    upFile.id = "t-upload-file";
    upFile.accept = ".pdf,.docx,.doc";
    var upBtn = el("button", "btn btn-primary btn-sm", "Upload and extract");
    upBtn.type = "submit";
    upBtn.id = "t-upload-btn";
    upForm.appendChild(upFile);
    upForm.appendChild(upBtn);
    var upErr = el("p", "err");
    upErr.id = "t-upload-err";
    var upRes = el("div");
    upRes.id = "t-upload-result";
    upPanel.appendChild(upForm);
    upPanel.appendChild(upErr);
    upPanel.appendChild(upRes);
    body.appendChild(upPanel);

    // Job requirements: what each job from the careers page is scored against
    var reqPanel = el("div", "panel");
    reqPanel.id = "t-req-panel";
    reqPanel.style.marginTop = "16px";
    reqPanel.appendChild(el("h2", "", "Job requirements"));
    var reqIntro = el("p", "", "Every job on the careers page is scored against a list of must-have skills, nice-to-have skills and a minimum number of years. A draft is made from the careers listing. Check it, change what you need, then confirm. Candidates can only be matched to a job after you confirm it.");
    reqIntro.style.cssText = "font-size:.9rem;color:#76748f";
    reqPanel.appendChild(reqIntro);
    var reqSel = el("select");
    reqSel.id = "t-req-select";
    reqSel.style.cssText = "padding:8px 12px;border-radius:10px;border:1.5px solid var(--line);max-width:100%";
    reqSel.addEventListener("change", function () { startRequirementEdit(reqSel.value); });
    reqPanel.appendChild(reqSel);

    // Add a job by hand: paste the JD or upload it. The job is created like any careers opening.
    var addJobBtn = el("button", "btn btn-ghost btn-sm", "+ Add new job");
    addJobBtn.type = "button";
    addJobBtn.id = "t-newjob-btn";
    addJobBtn.style.marginLeft = "10px";
    reqPanel.appendChild(addJobBtn);
    var nj = el("form");
    nj.id = "t-newjob";
    nj.style.cssText = "display:none;margin-top:14px;padding:16px;border:1px solid var(--line);border-radius:14px;background:var(--soft)";
    function njField(label, input) {
      var l = el("label", "f", label);
      l.appendChild(input);
      nj.appendChild(l);
      return input;
    }
    nj.appendChild(el("h3", "", "Add a new job"));
    var njTitle = el("input"); njTitle.id = "nj-title"; njTitle.maxLength = 140; njTitle.placeholder = "e.g. Salesforce Architect";
    njField("Job title *", njTitle);
    var njLoc = el("input"); njLoc.id = "nj-loc"; njLoc.placeholder = "Bangalore, Pune";
    njField("Location (optional, separate with commas)", njLoc);
    var njJd = el("textarea"); njJd.id = "nj-jd"; njJd.rows = 8; njJd.maxLength = 20000; njJd.placeholder = "Paste the job description here";
    njField("Job description", njJd);
    var njFile = el("input"); njFile.type = "file"; njFile.id = "nj-file"; njFile.accept = ".pdf,.docx,.doc";
    njField("Or upload the JD (PDF, DOCX or DOC, 5 MB at most). The text is read into the box above.", njFile);
    var njNote = el("p", "", "The job goes live on the careers page as soon as you create it, the same as a role added in Hiring. Skills are drafted from the description. You check them and confirm below before anyone is matched. Edit, close or delete the job later in Hiring.");
    njNote.style.cssText = "font-size:.85rem;color:#76748f";
    nj.appendChild(njNote);
    var njErr = el("p", "err"); njErr.id = "nj-err"; njErr.setAttribute("role", "alert");
    nj.appendChild(njErr);
    var njBtns = el("div"); njBtns.style.cssText = "display:flex;gap:10px";
    var njSave = el("button", "btn btn-primary btn-sm", "Create job and draft requirements"); njSave.type = "submit"; njSave.id = "nj-save";
    var njCancel = el("button", "btn btn-ghost btn-sm", "Cancel"); njCancel.type = "button";
    njBtns.appendChild(njSave); njBtns.appendChild(njCancel);
    nj.appendChild(njBtns);
    reqPanel.appendChild(nj);
    addJobBtn.addEventListener("click", function () { nj.style.display = nj.style.display === "none" ? "block" : "none"; if (nj.style.display === "block") njTitle.focus(); });
    njCancel.addEventListener("click", function () { nj.style.display = "none"; njErr.textContent = ""; });
    njFile.addEventListener("change", function () {
      if (!njFile.files || !njFile.files[0]) return;
      njErr.textContent = "Reading the file...";
      var fd = new FormData();
      fd.append("jd", njFile.files[0]);
      tApi("/api/admin/jd-text", { method: "POST", body: fd })
        .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
        .then(function (res) {
          if (!res.ok) throw new Error(res.body.error || "Could not read that file.");
          njJd.value = safeText(res.body.text || "");
          njErr.textContent = res.body.text ? "" : "No text could be read from that file. Paste the description instead.";
        })
        .catch(function (err) { njErr.textContent = safeText(err.message); })
        .then(function () { njFile.value = ""; });
    });
    nj.addEventListener("submit", function (e) {
      e.preventDefault();
      createManualJob({ title: njTitle.value.trim(), location: njLoc.value.trim(), jd: njJd.value.trim() }, njErr, njSave, function () {
        nj.style.display = "none"; njTitle.value = ""; njLoc.value = ""; njJd.value = "";
      });
    });
    var reqBox = el("div");
    reqBox.id = "t-req-box";
    reqBox.style.marginTop = "12px";
    reqPanel.appendChild(reqBox);
    body.appendChild(reqPanel);

    // b/c/d. Candidates + Detail + Match + AI + Erase
    var candPanel = el("div", "panel");
    candPanel.style.marginTop = "16px";
    var candHeader = el("div");
    candHeader.style.display = "flex";
    candHeader.style.justifyContent = "space-between";
    candHeader.style.alignItems = "center";
    candHeader.style.flexWrap = "wrap";
    candHeader.style.gap = "10px";
    candHeader.appendChild(el("h2", "", "Candidates"));
    var jobWrap = el("div");
    jobWrap.style.display = "flex";
    jobWrap.style.gap = "8px";
    jobWrap.style.alignItems = "center";
    jobWrap.appendChild(el("span", "", "Job:"));
    var jobSel = el("select");
    jobSel.id = "t-job-select";
    jobSel.style.padding = "8px 12px";
    jobSel.style.borderRadius = "10px";
    jobSel.style.border = "1.5px solid var(--line)";
    jobWrap.appendChild(jobSel);
    candHeader.appendChild(jobWrap);
    candPanel.appendChild(candHeader);

    var candErr = el("p", "err");
    candErr.id = "t-cand-err";
    candPanel.appendChild(candErr);

    var candList = el("div");
    candList.id = "t-cand-list";
    candPanel.appendChild(candList);

    var candDetail = el("div");
    candDetail.id = "t-cand-detail";
    candDetail.style.marginTop = "16px";
    candPanel.appendChild(candDetail);

    var rankedBox = el("div");
    rankedBox.id = "t-ranked-list";
    rankedBox.style.marginTop = "16px";
    candPanel.appendChild(rankedBox);

    body.appendChild(candPanel);

    // d2. Resource pool: anonymized, cross-job view (bench + visible Talent candidates), with JD matching.
    var poolPanel = el("div", "panel");
    poolPanel.style.marginTop = "16px";
    poolPanel.appendChild(el("h2", "", "Resource pool"));
    poolPanel.appendChild(el("p", "", "People available to place across any role: the admin-maintained bench, plus Talent candidates marked visible above. Always anonymized - no names, emails or phone numbers."));
    var poolList = el("div");
    poolList.id = "t-pool-list";
    poolList.style.marginBottom = "14px";
    poolPanel.appendChild(poolList);

    poolPanel.appendChild(el("h3", "", "Find matches for a role"));
    var matchRow = el("div");
    matchRow.style.cssText = "display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:8px";
    var matchJobSel = el("select");
    matchJobSel.id = "t-pool-job-select";
    matchJobSel.style.cssText = "padding:8px 12px;border-radius:10px;border:1.5px solid var(--line);max-width:280px";
    var noJobOpt = el("option", "", "Pick an open, confirmed role (optional)");
    noJobOpt.value = "";
    matchJobSel.appendChild(noJobOpt);
    matchRow.appendChild(matchJobSel);
    poolPanel.appendChild(matchRow);
    var orNote = el("p", "", "Or paste a job description that is not on the careers page:");
    orNote.style.cssText = "font-size:.85rem;color:#76748f;margin:6px 0 4px";
    poolPanel.appendChild(orNote);
    var matchJd = el("textarea");
    matchJd.id = "t-pool-jd";
    matchJd.rows = 5;
    matchJd.maxLength = 8000;
    matchJd.placeholder = "Paste the job description here";
    matchJd.style.cssText = "width:100%";
    poolPanel.appendChild(matchJd);
    var matchBtn = el("button", "btn btn-primary btn-sm", "Find matches");
    matchBtn.type = "button";
    matchBtn.id = "t-pool-match-btn";
    matchBtn.style.marginTop = "8px";
    poolPanel.appendChild(matchBtn);
    var matchErr = el("p", "err");
    matchErr.id = "t-pool-match-err";
    poolPanel.appendChild(matchErr);
    var matchOut = el("div");
    matchOut.id = "t-pool-match-out";
    matchOut.style.marginTop = "10px";
    poolPanel.appendChild(matchOut);

    matchJobSel.addEventListener("change", function () { if (matchJobSel.value) matchJd.value = ""; });
    matchJd.addEventListener("input", function () { if (matchJd.value.trim()) matchJobSel.value = ""; });

    matchBtn.addEventListener("click", function () {
      matchErr.textContent = "";
      clearEl(matchOut);
      var jobId = matchJobSel.value, jdText = matchJd.value.trim();
      if (!jobId && !jdText) { matchErr.textContent = "Pick an open role, or paste a job description."; return; }
      matchBtn.disabled = true;
      matchBtn.textContent = "Matching...";
      var reqBody = jobId ? { jobId: jobId } : { jdText: jdText };
      tApi("/api/admin/talent/pool/match", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(reqBody) })
        .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
        .then(function (res) {
          if (!res.ok) { matchErr.textContent = safeText(res.body.error || "Could not run this match."); return; }
          renderPoolMatch(res.body, matchOut);
        })
        .catch(function () { matchErr.textContent = "Could not reach the server."; })
        .then(function () { matchBtn.disabled = false; matchBtn.textContent = "Find matches"; });
    });

    body.appendChild(poolPanel);

    // e. Settings
    var setPanel = el("div", "panel");
    setPanel.id = "t-ai-panel";
    setPanel.style.marginTop = "16px";
    setPanel.appendChild(el("h2", "", "Talent AI settings"));
    var setForm = el("form");
    setForm.id = "t-settings-form";

    var aiLabel = el("label", "f");
    var aiChk = el("input");
    aiChk.type = "checkbox";
    aiChk.id = "t-set-ai";
    aiChk.style.width = "auto";
    aiChk.style.display = "inline-block";
    aiChk.style.marginRight = "8px";
    aiLabel.appendChild(aiChk);
    aiLabel.appendChild(document.createTextNode("Enable AI analysis (experimental; off by default)"));
    setForm.appendChild(aiLabel);
    var prLabel = el("label", "f");
    var prChk = el("input");
    prChk.type = "checkbox";
    prChk.id = "t-set-primary";
    prChk.style.width = "auto";
    prChk.style.display = "inline-block";
    prChk.style.marginRight = "8px";
    prLabel.appendChild(prChk);
    prLabel.appendChild(document.createTextNode("Use the AI score as the main score (off by default)"));
    setForm.appendChild(prLabel);
    var prNote = el("p", "", "When this is on, every match sends that resume to the AI service, with name, email and phone removed. The company owner must agree to this in writing before it is switched on for real candidates. The AI score stays within 5 points of the rules score and never goes above 93.");
    prNote.style.cssText = "font-size:.82rem;color:#c77d0a;margin:0 0 10px";
    setForm.appendChild(prNote);

    var urlLabel = el("label", "f", "Base URL (https:// allowlisted)");
    var urlInput = el("input");
    urlInput.id = "t-set-url";
    urlInput.placeholder = "https://integrate.api.nvidia.com/v1";
    urlLabel.appendChild(urlInput);
    setForm.appendChild(urlLabel);

    var modelRow = el("div");
    modelRow.style.display = "flex";
    modelRow.style.gap = "10px";
    modelRow.style.alignItems = "flex-end";
    modelRow.style.marginBottom = "14px";
    var modelLabel = el("label", "f", "Model");
    modelLabel.style.flex = "1";
    modelLabel.style.marginBottom = "0";
    var modelInput = el("input");
    modelInput.id = "t-set-model";
    modelLabel.appendChild(modelInput);
    var listModelsBtn = el("button", "btn btn-ghost btn-sm", "List models");
    listModelsBtn.type = "button";
    listModelsBtn.id = "t-list-models";
    modelRow.appendChild(modelLabel);
    modelRow.appendChild(listModelsBtn);
    setForm.appendChild(modelRow);

    var modelsOut = el("div");
    modelsOut.id = "t-models-out";
    modelsOut.style.marginBottom = "12px";
    setForm.appendChild(modelsOut);

    var thinkLabel = el("label", "f");
    var thinkChk = el("input");
    thinkChk.type = "checkbox";
    thinkChk.id = "t-set-thinking";
    thinkChk.style.width = "auto";
    thinkChk.style.display = "inline-block";
    thinkChk.style.marginRight = "8px";
    thinkLabel.appendChild(thinkChk);
    thinkLabel.appendChild(document.createTextNode("Thinking enabled (off by default)"));
    setForm.appendChild(thinkLabel);

    var numRow = el("div", "f2");
    var maxTokLabel = el("label", "f", "Max tokens");
    var maxTokInput = el("input");
    maxTokInput.type = "number";
    maxTokInput.id = "t-set-maxtokens";
    maxTokLabel.appendChild(maxTokInput);
    var timeoutLabel = el("label", "f", "Timeout (ms)");
    var timeoutInput = el("input");
    timeoutInput.type = "number";
    timeoutInput.id = "t-set-timeout";
    timeoutLabel.appendChild(timeoutInput);
    numRow.appendChild(maxTokLabel);
    numRow.appendChild(timeoutLabel);
    setForm.appendChild(numRow);

    var keyStatus = el("p", "", "API key: Not set");
    keyStatus.id = "t-key-status";
    setForm.appendChild(keyStatus);

    var keyLabel = el("label", "f", "New API key (write-only)");
    var keyInput = el("input");
    keyInput.type = "password";
    keyInput.id = "t-set-apikey";
    keyInput.autocomplete = "off";
    keyInput.placeholder = "Leave blank to keep existing key";
    keyLabel.appendChild(keyInput);
    setForm.appendChild(keyLabel);

    var setActions = el("div");
    setActions.style.display = "flex";
    setActions.style.gap = "10px";
    setActions.style.flexWrap = "wrap";
    var saveBtn = el("button", "btn btn-primary btn-sm", "Save settings");
    saveBtn.type = "submit";
    saveBtn.id = "t-save-settings";
    var rmKeyBtn = el("button", "btn btn-danger btn-sm", "Remove key");
    rmKeyBtn.type = "button";
    rmKeyBtn.id = "t-remove-key";
    var testConnBtn = el("button", "btn btn-ghost btn-sm", "Test connection");
    testConnBtn.type = "button";
    testConnBtn.id = "t-test-conn";
    setActions.appendChild(saveBtn);
    setActions.appendChild(rmKeyBtn);
    setActions.appendChild(testConnBtn);
    setForm.appendChild(setActions);

    var tcNote = el("p", "", "Test connection sends made-up text only (never a real resume).");
    tcNote.style.fontSize = "13px";
    tcNote.style.color = "var(--muted)";
    tcNote.style.marginTop = "8px";
    setForm.appendChild(tcNote);

    var setMsg = el("p", "");
    setMsg.id = "t-set-msg";
    setPanel.appendChild(setForm);
    setPanel.appendChild(setMsg);
    var aiSlot = document.getElementById("aiSettingsSlot");
    if (aiSlot) {
      // The AI settings box lives in Settings now. Talent keeps a short pointer.
      var aiNote = el("p", "");
      aiNote.id = "t-ai-note";
      aiSlot.appendChild(aiNote);
      aiSlot.appendChild(setPanel);
      var moved = el("p", "", "AI settings have moved to ");
      var movedLink = el("button", "link", "Settings");
      movedLink.type = "button";
      movedLink.id = "t-ai-link";
      movedLink.addEventListener("click", function () {
        var nav = document.querySelectorAll(".vw");
        for (var i = 0; i < nav.length; i++) if (nav[i].getAttribute("data-view") === "settings") nav[i].click();
      });
      moved.appendChild(movedLink);
      moved.appendChild(document.createTextNode("."));
      body.appendChild(moved);
    } else {
      body.appendChild(setPanel);
    }

    // f. Audit
    var audPanel = el("div", "panel");
    audPanel.style.marginTop = "16px";
    audPanel.appendChild(el("h2", "", "Recent audit log"));
    var audList = el("div");
    audList.id = "t-audit-list";
    audPanel.appendChild(audList);
    body.appendChild(audPanel);

    // Wire events
    gForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var k = gInput.value.trim();
      if (!k) return;
      gInput.value = "";
      setTalentKey(k);
      loadAll();
    });

    confNo.addEventListener("click", function () {
      confBox.style.display = "none";
      state.confirmAction = null;
    });

    confYes.addEventListener("click", function () {
      confBox.style.display = "none";
      var fn = state.confirmAction;
      state.confirmAction = null;
      if (typeof fn === "function") fn();
    });

    upForm.addEventListener("submit", handleUpload);
    setForm.addEventListener("submit", handleSaveSettings);
    rmKeyBtn.addEventListener("click", function () {
      askConfirm("Remove the stored API key? AI analysis will stay off until a new key is saved.", handleRemoveKey);
    });
    testConnBtn.addEventListener("click", handleTestConnection);
    listModelsBtn.addEventListener("click", handleListModels);
    jobSel.addEventListener("change", renderRankedList);
  }

  // ---- Add a job by hand ----
  // Reads skills from the pasted JD using the skill list the server already gave us. Display and suggestion only.
  function draftFromJd(text) {
    var low = " " + String(text || "").toLowerCase() + " ";
    var found = [];
    function tryMatch(term) {
      var n = String(term || "").toLowerCase();
      if (!n) return -1;
      var esc = n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      var m = new RegExp("(^|[^a-z0-9+#.])" + esc + "($|[^a-z0-9+#])").exec(low);
      return m ? m.index : -1;
    }
    (state.skillOptions || []).forEach(function (name) {
      var best = tryMatch(name);
      var aliases = (state.skillAliasMap && state.skillAliasMap[name]) || [];
      aliases.forEach(function (alias) {
        var at = tryMatch(alias);
        if (at !== -1 && (best === -1 || at < best)) best = at;
      });
      if (best !== -1) found.push({ skill: name, at: best });
    });
    found.sort(function (a, b) { return a.at - b.at; });
    var names = found.slice(0, 30).map(function (f) { return f.skill; });
    var ym = /(\d{1,2})\s*\+?\s*(?:years|yrs)/i.exec(String(text || ""));
    return { must: names.slice(0, 3), nice: names.slice(3), years: ym ? Number(ym[1]) : null };
  }

  function createManualJob(f, errEl, btn, onDone) {
    errEl.textContent = "";
    if (f.title.length < 3) { errEl.textContent = "Please give the job a title (at least 3 characters)."; return; }
    var draft = draftFromJd(f.jd);
    var all = draft.must.concat(draft.nice);
    btn.disabled = true;
    tApi("/api/admin/openings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: f.title,
        summary: f.jd.slice(0, 4000),
        experience: draft.years ? draft.years + "+ years" : "",
        locations: f.location,
        skills: all.join(", "),
        category: "other",
        status: "open"
      })
    })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
      .then(function (res) {
        if (!res.ok) throw new Error(res.body.error || "Could not create the job.");
        var id = res.body.opening.id;
        return loadJobsDropdown().then(function () { return loadRequirements(id); }).then(function () {
          var ed = state.reqEdit;
          if (ed && ed.jobId === id) {
            ed.items = draft.must.map(function (n) { return { skill: n, mode: "must" }; }).concat(draft.nice.map(function (n) { return { skill: n, mode: "nice" }; }));
            ed.minYears = draft.years === null ? "" : String(draft.years);
            ed.expSkills = [];
            ed.message = all.length
              ? "Job created. " + all.length + " skills drafted from the description (first 3 as must-have, the rest nice-to-have). Check them, then Save and confirm."
              : "Job created. No skills from the list were found in the description. Add them below, then Save and confirm.";
            renderRequirementEdit();
          }
          var rs = document.getElementById("t-req-select");
          if (rs) rs.value = id;
          onDone();
        });
      })
      .catch(function (err) { errEl.textContent = safeText(err.message); })
      .then(function () { btn.disabled = false; });
  }

  function askConfirm(message, fn) {
    state.confirmAction = fn;
    document.getElementById("t-confirm-msg").textContent = safeText(message);
    var cbox = document.getElementById("t-confirm-box");
    cbox.style.display = "block";
    // The bar sits at the top of the page. Bring it into view so a click on Erase visibly does something.
    try { cbox.scrollIntoView({ behavior: "smooth", block: "center" }); } catch (e) { /* older browser */ }
  }

  function showGate(msg, showPrompt) {
    state.unlocked = false;
    document.getElementById("t-gate").style.display = "block";
    document.getElementById("t-gate-form").style.display = showPrompt ? "flex" : "none";
    document.getElementById("t-body").style.display = "none";
    document.getElementById("t-gate-err").textContent = safeText(msg || "");
  }

  function showBody() {
    state.unlocked = true;
    document.getElementById("t-gate").style.display = "none";
    document.getElementById("t-gate-form").style.display = "none";
    document.getElementById("t-body").style.display = "block";
    document.getElementById("t-gate-err").textContent = "";
  }

  // ---- Job requirements panel ----
  var REQ_STATE_LABEL = { not_set: "not confirmed yet", confirmed: "confirmed", changed: "careers page changed, check again" };

  function loadRequirements(keepJobId) {
    return tApi("/api/admin/talent/jobs")
      .then(function (r) { return r.ok ? r.json() : Promise.reject(new Error("Could not load the jobs.")); })
      .then(function (j) {
        state.reqs = Array.isArray(j.jobs) ? j.jobs : [];
        state.skillOptions = Array.isArray(j.skillOptions) ? j.skillOptions : []; state.skillAliasMap = (j.skillAliasMap && typeof j.skillAliasMap === "object") ? j.skillAliasMap : {};
        var sel = document.getElementById("t-req-select");
        if (!sel) return;
        var current = keepJobId || sel.value || (state.reqs[0] && state.reqs[0].id) || "";
        clearEl(sel);
        state.reqs.forEach(function (job) {
          var opt = el("option", "", job.title + " (" + REQ_STATE_LABEL[job.state] + ")");
          opt.value = job.id;
          sel.appendChild(opt);
        });
        if (!state.reqs.length) {
          var none = el("option", "", "No open jobs on the careers page");
          none.value = "";
          sel.appendChild(none);
        }
        if (current) sel.value = current;
        markJobDropdown();
        startRequirementEdit(sel.value);
      })
      .catch(function (err) {
        var box = document.getElementById("t-req-box");
        if (box) { clearEl(box); box.appendChild(el("p", "err", safeText(err.message))); }
      });
  }

  // Jobs in the match box that have no confirmed requirements say so.
  function markJobDropdown() {
    var sel = document.getElementById("t-job-select");
    if (!sel || !state.reqs) return;
    Array.prototype.forEach.call(sel.options, function (opt) {
      var r = state.reqs.filter(function (x) { return x.id === opt.value; })[0];
      if (!r) return;
      var base = opt.getAttribute("data-title") || opt.textContent;
      opt.setAttribute("data-title", base);
      opt.textContent = r.state === "not_set" ? base + " (set requirements first)" : base;
    });
  }

  function startRequirementEdit(jobId) {
    var job = (state.reqs || []).filter(function (x) { return x.id === jobId; })[0];
    if (!job) { state.reqEdit = null; renderRequirementEdit(); return; }
    var src = job.saved || job.draft;
    var items = [];
    (src.mustHave || []).forEach(function (n) { items.push({ skill: n, mode: "must" }); });
    (src.niceToHave || []).forEach(function (n) { items.push({ skill: n, mode: "nice" }); });
    // Skills the years are counted in. A job saved before this existed starts from the title suggestion, to be saved.
    var savedExp = job.saved && Array.isArray(job.saved.experienceSkills) ? job.saved.experienceSkills : [];
    var suggestedExp = job.draft && Array.isArray(job.draft.experienceSkills) ? job.draft.experienceSkills : [];
    // Once a person has saved the job after this existed, their choice stands, even when they chose no area.
    var useSuggested = !job.saved || (!job.saved.experienceSkillsSet && !savedExp.length);
    var expSkills = (useSuggested ? suggestedExp : savedExp).filter(function (n) { return items.some(function (i) { return i.skill === n; }); });
    state.reqEdit = { jobId: jobId, job: job, items: items, expSkills: expSkills, expSuggested: Boolean(job.saved) && useSuggested && expSkills.length > 0, minYears: src.minYears === null || src.minYears === undefined ? "" : String(src.minYears), fromDraft: !job.saved, message: "", error: "" };
    renderRequirementEdit();
  }

  function renderRequirementEdit() {
    var box = document.getElementById("t-req-box");
    if (!box) return;
    clearEl(box);
    var ed = state.reqEdit;
    if (!ed) return;
    var job = ed.job;

    var info = el("div");
    info.style.cssText = "font-size:.88rem;color:#4b4a68;margin-bottom:8px";
    info.appendChild(el("div", "", "On the careers page: " + (job.experience ? "experience " + safeText(job.experience) + ". " : "") + "Skills: " + ((job.careersSkills || []).map(function (x) { return safeText(x); }).join(", ") || "none listed") + "."));
    if (job.summary) info.appendChild(el("div", "", safeText(job.summary)));
    box.appendChild(info);

    var badge = el("p", "", "Status: " + REQ_STATE_LABEL[job.state] + (job.state !== "not_set" && job.confirmedAt ? " (saved " + safeText(String(job.confirmedAt).slice(0, 10)) + ")" : ""));
    badge.style.cssText = "font-weight:700;margin:6px 0;color:" + (job.state === "confirmed" ? "#1a8f4c" : "#c77d0a");
    box.appendChild(badge);
    if (ed.fromDraft) {
      var dn = el("p", "", "This is a draft made from the careers listing. Skills named on the careers page start as must-have. Check each one before you confirm.");
      dn.style.cssText = "font-size:.85rem;color:#76748f;margin:4px 0 8px";
      box.appendChild(dn);
    }

    var modes = [["must", "Must-have"], ["nice", "Nice-to-have"], ["off", "Not used"]];
    ed.items.forEach(function (it) {
      var row = el("div");
      row.style.cssText = "display:flex;gap:14px;align-items:center;flex-wrap:wrap;padding:6px 0;border-bottom:1px solid #ece9f7";
      var nm = el("span", "", safeText(it.skill));
      nm.style.cssText = "min-width:200px;font-weight:600";
      row.appendChild(nm);
      modes.forEach(function (m) {
        var lab = el("label");
        lab.style.cssText = "font-size:.85rem;display:inline-flex;gap:4px;align-items:center;cursor:pointer";
        var rd = el("input");
        rd.type = "radio";
        rd.name = "req-" + job.id + "-" + it.skill;
        rd.checked = it.mode === m[0];
        rd.addEventListener("change", function () {
          it.mode = m[0];
          if (m[0] === "off") ed.expSkills = (ed.expSkills || []).filter(function (n) { return n !== it.skill; });
          renderRequirementEdit();
        });
        lab.appendChild(rd);
        lab.appendChild(document.createTextNode(m[1]));
        row.appendChild(lab);
      });
      // Takes the skill off this job only. The skill list itself is not touched.
      var rm = el("button", "btn btn-ghost btn-sm", "Remove");
      rm.type = "button";
      rm.title = "Remove this skill from this job's requirements";
      rm.style.marginLeft = "auto";
      rm.addEventListener("click", function () {
        ed.items = ed.items.filter(function (x) { return x !== it; });
        ed.expSkills = (ed.expSkills || []).filter(function (n) { return n !== it.skill; });
        ed.message = "";
        renderRequirementEdit();
      });
      row.appendChild(rm);
      box.appendChild(row);
    });
    if (!ed.items.length) box.appendChild(el("p", "", "No skills yet. Add at least one below."));

    var addRow = el("div");
    addRow.style.cssText = "display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:10px";
    var addSel = el("select");
    addSel.style.cssText = "padding:8px 12px;border-radius:10px;border:1.5px solid var(--line)";
    var first = el("option", "", "Add a skill...");
    first.value = "";
    addSel.appendChild(first);
    (state.skillOptions || []).forEach(function (n) {
      if (ed.items.some(function (it) { return it.skill === n; })) return;
      var o = el("option", "", n);
      o.value = n;
      addSel.appendChild(o);
    });
    var addBtn = el("button", "btn btn-ghost btn-sm", "Add as must-have");
    addBtn.type = "button";
    addBtn.addEventListener("click", function () {
      if (!addSel.value) return;
      ed.items.push({ skill: addSel.value, mode: "must" });
      renderRequirementEdit();
    });
    addRow.appendChild(addSel);
    addRow.appendChild(addBtn);
    box.appendChild(addRow);

    // A skill the list does not have: type it, and it is added to the list and to this job.
    var newRow = el("div");
    newRow.style.cssText = "display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px";
    var newIn = el("input");
    newIn.type = "text";
    newIn.maxLength = 60;
    newIn.placeholder = "Not in the list? Type a new skill";
    newIn.style.cssText = "padding:8px 12px;border-radius:10px;border:1.5px solid var(--line);min-width:240px";
    var newBtn = el("button", "btn btn-ghost btn-sm", "Add new skill");
    newBtn.type = "button";
    var newMsg = el("span", "", "");
    newMsg.style.cssText = "font-size:.85rem;color:#a12d0a";
    var addNew = function () {
      var name = newIn.value.trim();
      if (!name) { newMsg.textContent = "Type the skill name first."; return; }
      newBtn.disabled = true;
      tApi("/api/admin/talent/skills", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: name }) })
        .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
        .then(function (res) {
          if (!res.ok) throw new Error(res.body.error || "Could not add the skill.");
          var n = res.body.name;
          if ((state.skillOptions || []).indexOf(n) < 0) state.skillOptions = (state.skillOptions || []).concat([n]).sort();
          if (!ed.items.some(function (it) { return it.skill === n; })) ed.items.push({ skill: n, mode: "must" });
          ed.message = res.body.alreadyThere ? n + " was already in the list. It is added to this job." : n + " is added to the skill list and to this job. Save to keep it.";
          renderRequirementEdit();
        })
        .catch(function (err) { newMsg.textContent = err.message; newBtn.disabled = false; });
    };
    newBtn.addEventListener("click", addNew);
    newIn.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); addNew(); } });
    newRow.appendChild(newIn);
    newRow.appendChild(newBtn);
    newRow.appendChild(newMsg);
    box.appendChild(newRow);

    var yrRow = el("div");
    yrRow.style.cssText = "display:flex;gap:8px;align-items:center;margin-top:12px";
    yrRow.appendChild(el("span", "", "Minimum years of experience:"));
    var yr = el("input");
    yr.type = "number";
    yr.min = "0";
    yr.max = "40";
    yr.step = "0.5";
    yr.value = ed.minYears;
    yr.style.cssText = "width:90px;padding:8px;border-radius:10px;border:1.5px solid var(--line)";
    yr.addEventListener("input", function () { ed.minYears = yr.value; });
    yrRow.appendChild(yr);
    yrRow.appendChild(el("span", "", "(leave empty for no minimum)"));
    box.appendChild(yrRow);

    var counted = ed.items.filter(function (i) { return i.mode !== "off"; });
    if (counted.length) {
      var exRow = el("div");
      exRow.style.cssText = "margin-top:12px";
      exRow.appendChild(el("div", "", "Count years of experience in (tick the areas of work that matter for this job):"));
      var exList = el("div");
      exList.style.cssText = "display:flex;gap:14px;flex-wrap:wrap;margin-top:6px";
      counted.forEach(function (i) {
        var lab = el("label");
        lab.style.cssText = "font-size:.88rem;display:inline-flex;gap:4px;align-items:center;cursor:pointer";
        var cb = el("input");
        cb.type = "checkbox";
        cb.checked = (ed.expSkills || []).indexOf(i.skill) >= 0;
        cb.addEventListener("change", function () {
          var cur = (ed.expSkills || []).filter(function (n) { return n !== i.skill; });
          if (cb.checked) cur.push(i.skill);
          ed.expSkills = cur;
        });
        lab.appendChild(cb);
        lab.appendChild(document.createTextNode(safeText(i.skill)));
        exList.appendChild(lab);
      });
      exRow.appendChild(exList);
      var exHelp = el("p", "", "The experience score is the average of total years and years in these areas, measured from the dated roles in the resume. Leave all unticked to use total years only." + (ed.expSuggested ? " Ticked from the job title. Save to apply." : ""));
      exHelp.style.cssText = "font-size:.82rem;color:#76748f;margin:6px 0 0";
      exRow.appendChild(exHelp);
      box.appendChild(exRow);
    }

    var save = el("button", "btn btn-primary btn-sm", job.state === "confirmed" ? "Save changes" : "Save and confirm");
    save.type = "button";
    save.style.marginTop = "14px";
    save.addEventListener("click", function () { saveRequirements(save); });
    box.appendChild(save);
    if (ed.message) { var okp = el("p", "", ed.message); okp.style.cssText = "color:#1a8f4c;font-weight:600"; box.appendChild(okp); }
    if (ed.error) box.appendChild(el("p", "err", ed.error));
  }

  function saveRequirements(btn) {
    var ed = state.reqEdit;
    if (!ed) return;
    var must = ed.items.filter(function (i) { return i.mode === "must"; }).map(function (i) { return i.skill; });
    var nice = ed.items.filter(function (i) { return i.mode === "nice"; }).map(function (i) { return i.skill; });
    if (!must.length && !nice.length) { ed.error = "Choose at least one skill as must-have or nice-to-have."; ed.message = ""; renderRequirementEdit(); return; }
    btn.disabled = true;
    tApi("/api/admin/talent/jobs/" + encodeURIComponent(ed.jobId), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mustHave: must, niceToHave: nice, minYears: ed.minYears === "" ? null : Number(ed.minYears), experienceSkills: (ed.expSkills || []).filter(function (n) { return must.indexOf(n) >= 0 || nice.indexOf(n) >= 0; }) })
    })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
      .then(function (res) {
        if (!res.ok) throw new Error(res.body.error || "Could not save.");
        var id = ed.jobId;
        // The saved list changed, so a match shown for this job is out of date.
        var stale = Boolean(state.lastMatch && state.lastMatch.jobId === id);
        if (stale) { state.lastMatch = null; state.lastFit = null; }
        if (state.rankedByJob[id]) { state.rankedByJob[id] = {}; renderRankedList(); }
        renderCandidateDetail();
        return loadRequirements(id).then(function () {
          if (state.reqEdit && state.reqEdit.jobId === id) {
            state.reqEdit.message = "Saved. This job can now be matched. Must-have: " + must.length + ", nice-to-have: " + nice.length + "." + (stale ? " The earlier match for this job was cleared. Click Match again to score with the new list." : "");
            renderRequirementEdit();
          }
          loadAudit();
        });
      })
      .catch(function (err) {
        btn.disabled = false;
        ed.error = safeText(err.message);
        ed.message = "";
        renderRequirementEdit();
      });
  }

  function loadJobsDropdown() {
    return fetch(API_BASE + "/api/openings")
      .then(function (r) { return r.ok ? r.json() : { openings: [] }; })
      .then(function (j) {
        state.jobs = Array.isArray(j.openings) ? j.openings : [];
        var sel = document.getElementById("t-job-select");
        clearEl(sel);
        if (state.jobs.length === 0) {
          var opt = el("option", "", "No jobs available");
          opt.value = "";
          sel.appendChild(opt);
          return;
        }
        state.jobs.forEach(function (job) {
          var opt = el("option", "", job.title || job.id);
          opt.value = job.id;
          sel.appendChild(opt);
        });
      })
      .catch(function () {});
  }

  var MSG_OFF = "The talent screen is switched off on this server. Talent is off (TALENT_ADMIN_ENABLED is not true).";
  var MSG_NO_KEY = "Talent is on but no talent key is configured. Set TALENT_ADMIN_KEY, or set TALENT_ADMIN_USE_LEADS_KEY=true for local testing only.";
  var MSG_NEED_KEY = "A separate talent key is needed. Enter your TALENT_ADMIN_KEY to unlock Talent.";

  function statusRequest(key) {
    return fetch(API_BASE + "/api/admin/talent/status", { headers: key ? { Authorization: "Bearer " + key } : {} });
  }

  // Ask the status route which case applies. Tries the leads key first, then a stored talent key.
  function fetchStatus() {
    if (sessionInfo()) return statusRequest("");
    var admin = sessionStorage.getItem(ADMIN_SESSION_KEY) || "";
    var talent = sessionStorage.getItem(TALENT_KEY) || "";
    return statusRequest(admin).then(function (r) {
      if ((r.status === 401 || r.status === 404) && talent && talent !== admin) return statusRequest(talent);
      return r;
    });
  }

  var MSG_REJECTED = "Key rejected. Sign in again.";
  // Forget the rejected talent key and send the person back to the sign-in screen with one clear message.
  // The leads key itself is cleared by the admin page (AdminLeads.reject); this file never touches it.
  function rejectStoredKey() {
    clearTalentKey();
    showGate(MSG_REJECTED, false);
    if (window.AdminLeads && window.AdminLeads.reject) window.AdminLeads.reject();
  }

  function loadAll() {
    keyMode = "";
    clearActionMessages();
    return fetchStatus()
      .then(function (sr) {
        if (sr.status === 404) {
          showGate(MSG_OFF, false);
          throw 0;
        }
        if (sr.status === 401 || sr.status === 403) {
          // The status route accepts the admin key in every mode, so a refusal here means the stored
          // key itself was rejected (a separate talent key is only asked for after status says so below).
          rejectStoredKey();
          throw 0;
        }
        if (sr.status === 429) {
          showGate("Too many attempts. Wait a few minutes and try again.", false);
          throw 0;
        }
        if (!sr.ok) throw new Error("Cannot read the talent status.");
        return sr.json();
      })
      .then(function (st) {
        if (!st.talentAdminEnabled) {
          showGate(MSG_OFF, false);
          throw 0;
        }
        if (st.authMode === "none") {
          showGate(MSG_NO_KEY, false);
          throw 0;
        }
        if (!st.ready) {
          showGate(st.message || MSG_OFF, false);
          throw 0;
        }
        // The leads key is accepted by the talent routes: open the view, never ask for a second key.
        keyMode = st.authMode === "session" ? "session" : st.leadsKeyAccepted ? "leads" : "separate";
        if (keyMode === "separate" && !getAuthKey()) {
          showGate(MSG_NEED_KEY, true);
          throw 0;
        }
        // AI settings are owner only for signed-in users; recruiters open Talent without loading them.
        var sess = sessionInfo();
        if (sess && sess.role !== "owner") return null;
        return tApi("/api/admin/talent/settings");
      })
      .then(function (r) {
        if (r === null) return { settings: null, skip: true };
        if (r.status === 404) {
          showGate(MSG_OFF, false);
          throw 0;
        }
        if (r.status === 401 || r.status === 403) {
          if (keyMode === "leads") {
            rejectStoredKey();
          } else {
            clearTalentKey();
            showGate(MSG_NEED_KEY, true);
          }
          throw 0;
        }
        if (!r.ok) throw new Error("Could not load settings.");
        return r.json();
      })
      .then(function (j) {
        state.settings = j.settings;
        showBody();
        if (!j.skip) renderSettings();
        return Promise.all([loadJobsDropdown().then(function () { return loadRequirements(); }).then(fillPoolJobSelect), loadCandidates(), loadAudit(), loadPool()]);
      })
      .catch(function (err) {
        if (err !== 0) {
          showGate(err instanceof TypeError || !err || !err.message ? "Cannot reach the server." : err.message);
        }
      });
  }

    function fillPoolJobSelect() {
    var sel = document.getElementById("t-pool-job-select");
    if (!sel) return;
    var current = sel.value;
    while (sel.options.length > 1) sel.remove(1);
    (state.reqs || []).filter(function (j) { return j.state === "confirmed"; }).forEach(function (job) {
      var opt = el("option", "", job.title);
      opt.value = job.id;
      sel.appendChild(opt);
    });
    sel.value = current || "";
  }

  function loadPool() {
    var list = document.getElementById("t-pool-list");
    if (!list) return Promise.resolve();
    return tApi("/api/admin/talent/pool").then(function (r) { return r.ok ? r.json() : Promise.reject(0); })
      .then(function (j) {
        clearEl(list);
        var pool = j.pool || [];
        if (!pool.length) { list.appendChild(el("p", "", "Nobody is in the pool yet.")); return; }
        pool.forEach(function (o) {
          var row = el("div");
          row.style.cssText = "padding:8px 0;border-bottom:1px solid var(--line)";
          var title = (o.role || "Profile") + (o.experience ? " - " + safeText(o.experience) : "");
          row.appendChild(el("div", "", safeText(o.label) + " - " + safeText(title)));
          if ((o.skills || []).length) {
            var sk = el("div", "");
            sk.style.cssText = "font-size:.82rem;color:#76748f";
            sk.textContent = o.skills.join(", ");
            row.appendChild(sk);
          }
          list.appendChild(row);
        });
      })
      .catch(function () { clearEl(list); list.appendChild(el("p", "err", "Could not load the resource pool.")); });
  }

  function renderPoolMatch(data, out) {
    clearEl(out);
    if ((data.detectedSkills || []).length) {
      out.appendChild(el("p", "", "Matching on: " + data.detectedSkills.join(", ")));
    }
    var results = data.results || [];
    if (!results.length) { out.appendChild(el("p", "", "No one in the pool matches yet.")); return; }
    results.forEach(function (r) {
      var row = el("div");
      row.style.cssText = "padding:8px 0;border-bottom:1px solid var(--line)";
      row.appendChild(el("div", "", safeText(r.label) + " - " + (r.score != null ? Math.round(r.score) + "%" : "")));
      if ((r.matched || []).length) {
        var m = el("div", "");
        m.style.cssText = "font-size:.82rem;color:#1a8f4c";
        m.textContent = "Has: " + r.matched.join(", ");
        row.appendChild(m);
      }
      if ((r.missing || []).length) {
        var mi = el("div", "");
        mi.style.cssText = "font-size:.82rem;color:#a12d0a";
        mi.textContent = "Missing: " + r.missing.join(", ");
        row.appendChild(mi);
      }
      out.appendChild(row);
    });
  }

  function loadCandidates() {
    return tApi("/api/admin/talent/candidates")
      .then(function (r) { return r.ok ? r.json() : Promise.reject(new Error("Could not load candidates.")); })
      .then(function (j) {
        state.candidates = j.candidates || [];
        renderCandidates();
        renderRankedList();
      })
      .catch(function (err) {
        document.getElementById("t-cand-err").textContent = safeText(err.message);
      });
  }

  function loadAudit() {
    return tApi("/api/admin/talent/audit?limit=25")
      .then(function (r) { return r.ok ? r.json() : { entries: [] }; })
      .then(function (j) {
        state.auditEntries = j.entries || [];
        renderAudit();
      })
      .catch(function () {});
  }

  function renderSettings() {
    var s = state.settings || {};
    document.getElementById("t-set-ai").checked = Boolean(s.aiEnabled);
    document.getElementById("t-set-primary").checked = Boolean(s.aiPrimary);
    document.getElementById("t-set-url").value = safeText(s.baseUrl || "");
    document.getElementById("t-set-model").value = safeText(s.model || "");
    document.getElementById("t-set-thinking").checked = Boolean(s.thinkingEnabled);
    document.getElementById("t-set-maxtokens").value = String(s.maxTokens || 4000);
    document.getElementById("t-set-timeout").value = String(s.timeoutMs || 120000);
    document.getElementById("t-set-apikey").value = "";
    document.getElementById("t-key-status").textContent = s.apiKeySet
      ? "API key: Set (last 4: " + safeText(s.apiKeyLast4 || "****") + ")"
      : "API key: Not set";
    renderCandidateDetail();
  }

  function renderCandidates() {
    var listEl = document.getElementById("t-cand-list");
    clearEl(listEl);
    if (state.candidates.length === 0) {
      listEl.appendChild(el("p", "", "No candidates uploaded yet."));
      return;
    }

    state.candidates.forEach(function (c) {
      var row = el("div");
      row.style.display = "flex";
      row.style.justifyContent = "space-between";
      row.style.alignItems = "center";
      row.style.padding = "10px 0";
      row.style.borderBottom = "1px solid var(--line)";
      row.style.gap = "10px";
      row.style.flexWrap = "wrap";

      var info = el("div");
      info.appendChild(el("strong", "", safeText(c.pseudonym)));
      info.appendChild(
        el(
          "span",
          "pill",
          "Skills: " + String(c.skillsCount || 0) + " | Years: " + (c.experienceYears != null ? String(c.experienceYears) : "not stated") + " | " + safeText(c.flag || c.resumeStatus)
        )
      );
      info.style.display = "flex";
      info.style.gap = "10px";
      info.style.alignItems = "center";
      info.style.flexWrap = "wrap";

      var btns = el("div");
      btns.style.display = "flex";
      btns.style.gap = "8px";
      btns.style.flexWrap = "wrap";
      var viewBtn = el("button", "btn btn-ghost btn-sm", "Details");
      viewBtn.type = "button";
      viewBtn.addEventListener("click", function () { openCandidate(c.id); });

      var matchBtn = el("button", "btn btn-primary btn-sm", "Match");
      matchBtn.type = "button";
      matchBtn.addEventListener("click", function () { runMatch(c.id, matchBtn); });

      var eraseBtn = el("button", "btn btn-danger btn-sm", "Erase");
      eraseBtn.type = "button";
      eraseBtn.addEventListener("click", function () {
        askConfirm("Erase all personal data and resume files for " + safeText(c.pseudonym) + "?", function () {
          eraseCandidate(c.id, eraseBtn);
        });
      });

      btns.appendChild(viewBtn);
      btns.appendChild(matchBtn);
      btns.appendChild(eraseBtn);
      row.appendChild(info);
      row.appendChild(btns);
      listEl.appendChild(row);
    });
  }

  function openCandidate(id) {
    loadSkillNames();
    state.selectedCandidateId = id;
    state.lastMatch = null;
    state.lastAi = null;
    tApi("/api/admin/talent/candidate/" + encodeURIComponent(id))
      .then(function (r) { return r.ok ? r.json() : Promise.reject(new Error("Could not load candidate.")); })
      .then(function (j) {
        state.selectedCandidateDetail = j.candidate;
        renderCandidateDetail();
      })
      .catch(function (err) {
        document.getElementById("t-cand-err").textContent = safeText(err.message);
      });
  }

  function runMatch(id, btn) {
    clearActionMessages();
    var jobId = document.getElementById("t-job-select").value;
    if (!jobId) {
      showActionMessage(btn, "match", "Please select a job first.");
      return;
    }
    tApi("/api/admin/talent/candidate/" + encodeURIComponent(id) + "/match?job=" + encodeURIComponent(jobId), { method: "POST" })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
      .then(function (res) {
        if (!res.ok) throw new Error(res.body.error === "Job not found." ? "This job has no confirmed requirements yet. Set them in Job requirements above, then match again." : (res.body.error || "Match failed."));
        state.selectedCandidateId = id;
        state.lastMatch = res.body.match;
        if (!state.rankedByJob[jobId]) state.rankedByJob[jobId] = {};
        var cand = state.candidates.find(function (x) { return x.id === id; });
        state.rankedByJob[jobId][id] = {
          pseudonym: cand ? cand.pseudonym : id,
          score: res.body.match.overallScore,
        };
        renderRankedList();
        return tApi("/api/admin/talent/candidate/" + encodeURIComponent(id))
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (j) {
            if (j && j.candidate) state.selectedCandidateDetail = j.candidate;
            renderCandidateDetail();
            if (aiPrimaryOn()) {
              var fb = document.getElementById("t-run-fit-btn");
              if (fb && !fb.disabled) runAiFit(id, jobId, fb, true);
            }
          });
      })
      .catch(function (err) {
        showActionMessage(btn, "match", err.message);
      });
  }

  function rereadSkills(id, btn) {
    clearActionMessages();
    var idleLabel = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Re-reading...";
    var done = function () { btn.disabled = false; btn.textContent = idleLabel; };
    tApi("/api/admin/talent/candidate/" + encodeURIComponent(id) + "/reread", { method: "POST" })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
      .then(function (res) {
        if (!res.ok) throw new Error(res.body.error || "Re-read failed.");
        state.lastReread = res.body;
        return Promise.all([
          tApi("/api/admin/talent/candidate/" + encodeURIComponent(id)).then(function (r) { return r.ok ? r.json() : null; }),
          loadCandidates(),
          loadAudit()
        ]).then(function (out) {
          if (out[0] && out[0].candidate) state.selectedCandidateDetail = out[0].candidate;
          renderCandidateDetail();
        });
      })
      .catch(function (err) {
        done();
        showActionMessage(btn, "reread", err.message);
      });
  }

  function runAiAnalysis(id, btn) {
    clearActionMessages();
    var idleLabel = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Running AI analysis...";
    var done = function () { btn.disabled = false; btn.textContent = idleLabel; };
    tApi("/api/admin/talent/candidate/" + encodeURIComponent(id) + "/ai-analysis", { method: "POST" })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
      .then(function (res) {
        if (!res.ok) throw new Error(res.body.error || "AI analysis failed.");
        state.lastAi = res.body;
        done();
        renderCandidateDetail();
        loadAudit();
      })
      .catch(function (err) {
        done();
        showActionMessage(btn, "ai", err.message);
      });
  }

  function loadSkillNames() {
    if (state.skillNames) return;
    state.skillNames = [];
    tApi("/api/admin/talent/skill-names")
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { if (j && j.skills) { state.skillNames = j.skills; if (state.selectedCandidateDetail) renderCandidateDetail(); } })
      .catch(function () {});
  }

  function afterSkillChange(id, btn) {
    return tApi("/api/admin/talent/candidate/" + encodeURIComponent(id))
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (j && j.candidate) state.selectedCandidateDetail = j.candidate;
        if (state.lastMatch && state.selectedCandidateId === id) { runMatch(id, btn); } else { renderCandidateDetail(); }
        loadAudit();
      });
  }

  function addSkill(id, input, btn) {
    clearActionMessages();
    var name = input.value.trim();
    if (!name) { showActionMessage(btn, "addskill", "Type or pick a skill first."); return; }
    tApi("/api/admin/talent/candidate/" + encodeURIComponent(id) + "/skills", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ skill: name }),
    })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
      .then(function (res) {
        if (!res.ok) throw new Error(res.body.error || "Could not add the skill.");
        return afterSkillChange(id, btn);
      })
      .catch(function (err) { showActionMessage(btn, "addskill", err.message); });
  }

  function removeSkill(id, name, btn) {
    clearActionMessages();
    tApi("/api/admin/talent/candidate/" + encodeURIComponent(id) + "/skills?skill=" + encodeURIComponent(name), { method: "DELETE" })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
      .then(function (res) {
        if (!res.ok) throw new Error(res.body.error || "Could not remove the skill.");
        return afterSkillChange(id, btn);
      })
      .catch(function (err) { showActionMessage(btn, "removeskill", err.message); });
  }

  function aiPrimaryOn() {
    var s = state.settings || {};
    return Boolean(s.aiPrimary && s.aiEnabled && s.apiKeySet && s.baseUrl);
  }

  function noteAiScore(candidateId, jobId, fit) {
    if (!fit || !fit.opinion || typeof fit.opinion.overall !== "number") return;
    if (!state.rankedByJob[jobId]) state.rankedByJob[jobId] = {};
    var row = state.rankedByJob[jobId][candidateId];
    if (!row) {
      var cand = state.candidates.find(function (x) { return x.id === candidateId; });
      row = state.rankedByJob[jobId][candidateId] = { pseudonym: cand ? cand.pseudonym : candidateId, score: fit.opinion.rulesScore };
    }
    row.aiScore = fit.opinion.overall;
    if (typeof fit.opinion.rulesScore === "number") row.score = fit.opinion.rulesScore;
  }

  function runAiFit(id, jobId, btn, auto, refresh) {
    clearActionMessages();
    var idleLabel = btn.textContent;
    btn.disabled = true;
    btn.textContent = auto ? "Getting AI score..." : "Getting AI opinion...";
    var done = function () { btn.disabled = false; btn.textContent = idleLabel; };
    tApi("/api/admin/talent/candidate/" + encodeURIComponent(id) + "/ai-fit?job=" + encodeURIComponent(jobId) + (refresh ? "&refresh=1" : ""), { method: "POST" })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
      .then(function (res) {
        if (!res.ok) throw new Error(res.body.error || "AI fit opinion failed.");
        state.lastFit = res.body;
        noteAiScore(id, jobId, res.body);
        done();
        renderRankedList();
        renderCandidateDetail();
        loadAudit();
      })
      .catch(function (err) {
        done();
        showActionMessage(btn, "fit", err.message);
      });
  }

  function eraseCandidate(id, btn) {
    clearActionMessages();
    tApi("/api/admin/talent/candidate/" + encodeURIComponent(id), { method: "DELETE" })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
      .then(function (res) {
        if (!res.ok) throw new Error(res.body.error || "Erase failed.");
        if (state.selectedCandidateId === id) {
          state.selectedCandidateId = null;
          state.selectedCandidateDetail = null;
          state.lastMatch = null;
          state.lastAi = null;
        }
        return Promise.all([loadCandidates(), loadAudit()]).then(renderCandidateDetail);
      })
      .catch(function (err) {
        showActionMessage(btn, "erase", err.message);
      });
  }

  // ---- Score card helpers (display only, the numbers come from the server unchanged) ----
  function scoreColour(v) {
    if (v === null || v === undefined) return "#76748f";
    return v >= 70 ? "#1a8f4c" : v >= 40 ? "#c77d0a" : "#c93d0b";
  }

  function scoreWord(v) {
    if (v === null || v === undefined) return "Not scored";
    return v >= 70 ? "Strong match" : v >= 40 ? "Partial match" : "Weak match";
  }

  function scoreBar(label, value, note) {
    var row = el("div");
    row.style.margin = "8px 0";
    var top = el("div");
    top.style.display = "flex";
    top.style.justifyContent = "space-between";
    top.style.fontSize = ".9rem";
    top.appendChild(el("span", "", label));
    var num = el("strong", "", value === null || value === undefined ? "not scored" : String(Math.round(Number(value))) + " / 100");
    top.appendChild(num);
    row.appendChild(top);
    var track = el("div");
    track.style.cssText = "height:8px;border-radius:99px;background:#ece9f7;margin:4px 0;overflow:hidden";
    var fill = el("div");
    var pct = value === null || value === undefined ? 0 : Math.max(0, Math.min(100, Number(value)));
    fill.style.cssText = "height:100%;border-radius:99px;width:" + pct + "%;background:" + scoreColour(value === null || value === undefined ? null : Number(value));
    track.appendChild(fill);
    row.appendChild(track);
    if (note) {
      var n = el("div", "", note);
      n.style.cssText = "font-size:.8rem;color:#76748f";
      row.appendChild(n);
    }
    return row;
  }

  function skillChips(title, names, good) {
    var wrap = el("div");
    wrap.style.margin = "8px 0";
    var t = el("div", "", title);
    t.style.cssText = "font-size:.8rem;font-weight:700;color:#76748f;margin-bottom:4px";
    wrap.appendChild(t);
    if (!names || !names.length) {
      var none = el("span", "", "None");
      none.style.cssText = "font-size:.85rem;color:#76748f";
      wrap.appendChild(none);
      return wrap;
    }
    names.forEach(function (n) {
      var c = el("span", "", (good ? "✓ " : "✗ ") + safeText(n));
      c.style.cssText = "display:inline-block;margin:0 6px 6px 0;padding:2px 10px;border-radius:99px;font-size:.82rem;font-weight:600;" +
        (good ? "background:#e6f6ec;color:#1a8f4c" : "background:#fff0ea;color:#c93d0b");
      wrap.appendChild(c);
    });
    return wrap;
  }

  function renderMatchCard(m, d) {
    var box = el("div");
    box.style.cssText = "margin-top:14px;border:1px solid #e7e5f2;border-radius:16px;padding:16px;background:#fff";
    var bd = m.scoreBreakdown || {};
    var overall = m.overallScore === null || m.overallScore === undefined ? null : Number(m.overallScore);

    // Header: big score, word, job
    var head = el("div");
    head.style.cssText = "display:flex;align-items:center;gap:16px;flex-wrap:wrap";
    var pf = state.lastFit;
    var useAi = aiPrimaryOn() && pf && pf.candidateId === d.id && pf.jobId === m.jobId && pf.opinion && typeof pf.opinion.overall === "number" && pf.opinion.primary;
    var shown = useAi ? pf.opinion.overall : overall;
    var big = el("div", "", shown === null ? "-" : String(shown));
    big.style.cssText = "font-size:2.4rem;font-weight:800;line-height:1;color:" + scoreColour(shown);
    head.appendChild(big);
    var hr = el("div");
    var hw = el("div", "", scoreWord(shown) + " for " + safeText(m.jobTitle));
    hw.style.cssText = "font-weight:700";
    hr.appendChild(hw);
    var hs = el("div", "", useAi
      ? "AI score out of 100. A guide for the recruiter, not a decision."
      : aiPrimaryOn()
        ? "The AI score is on its way or not available yet, so the rules score is shown for now. A guide, not a decision."
        : "Rules score out of 100. A guide for the recruiter, not a decision.");
    hs.style.cssText = "font-size:.82rem;color:#76748f";
    hr.appendChild(hs);
    head.appendChild(hr);
    box.appendChild(head);

    // Bars
    var mustTotal = (m.matchedMust || []).length + (m.missingMust || []).length;
    var niceTotal = (m.matchedNice || []).length + (m.missingNice || []).length;
    var ex = m.experience || {};
    var exText = ex.status === "met" ? "meets the requirement"
      : ex.status === "below" ? "below the requirement"
      : ex.status === "not_stated" ? "years not stated in the resume"
      : "no minimum set";
    var fieldNames = (ex.fieldSkills || []).map(function (x) { return safeText(x); }).join(" / ");
    var exNote = (ex.statedYears === null || ex.statedYears === undefined ? "Total years not stated" : ex.statedYears + " years in total") +
      (fieldNames && ex.fieldMeasured ? ", " + ex.fieldYears + " years in " + fieldNames + " roles" : "") +
      " against " + (ex.requiredYears ? ex.requiredYears + "+ years required" : "no minimum") + ", " + exText +
      (fieldNames && ex.fieldMeasured === false ? ". Years in " + fieldNames + " could not be measured from the resume dates, so total years are used" : "");
    var bars = el("div");
    bars.style.marginTop = "12px";
    bars.appendChild(scoreBar("Must-have skills", bd.mustHaveScore, (m.matchedMust || []).length + " of " + mustTotal + " matched"));
    bars.appendChild(scoreBar("Nice-to-have skills", bd.niceToHaveScore, (m.matchedNice || []).length + " of " + niceTotal + " matched"));
    bars.appendChild(scoreBar("Experience", bd.experienceScore, exNote));
    var sim = m.textSimilarity === null || m.textSimilarity === undefined ? null : Math.round(Number(m.textSimilarity) * 100);
    bars.appendChild(scoreBar("Role and wording", sim, "How closely the resume text reads like the job text"));
    if (useAi) {
      var exLine = el("p", "", "Experience: " + exNote + ".");
      exLine.style.cssText = "font-size:.85rem;color:#76748f;margin:10px 0 0";
      box.appendChild(exLine);
    } else {
      box.appendChild(bars);
    }

    // Skill chips
    box.appendChild(skillChips("Must-have skills found", m.matchedMust, true));
    box.appendChild(skillChips("Must-have skills missing", m.missingMust, false));
    if (niceTotal) {
      box.appendChild(skillChips("Nice-to-have skills found", m.matchedNice, true));
      box.appendChild(skillChips("Nice-to-have skills missing", m.missingNice, false));
    }
    if ((m.concerns || []).length) {
      var w = el("p", "", "Warnings: " + (m.concerns || []).join("; "));
      w.style.cssText = "font-size:.85rem;color:#c77d0a;margin:8px 0 0";
      box.appendChild(w);
    }

    // AI fit opinion, shown next to the rules score
    var fitSet = state.settings || {};
    var fitReady = Boolean(fitSet.aiEnabled && fitSet.apiKeySet && fitSet.baseUrl);
    var fitBox = el("div");
    fitBox.style.cssText = "margin-top:14px;padding-top:12px;border-top:1px solid #e7e5f2";
    fitBox.appendChild(el("h4", "", aiPrimaryOn() ? "AI score" : "AI fit opinion (experimental)"));
    var fnote = el("p", "", aiPrimaryOn()
      ? "The AI model reads the resume and gives the score, with reasons. Nobody is accepted or rejected by it. The recruiter decides."
      : "A second opinion from the AI model, with reasons. It does not change the score and nobody is accepted or rejected by it.");
    fnote.style.cssText = "font-size:.85rem;color:#76748f";
    fitBox.appendChild(fnote);
    var fitBtn = el("button", "btn btn-ghost btn-sm", aiPrimaryOn() ? "Score again with AI" : "Get AI fit opinion");
    fitBtn.type = "button";
    fitBtn.id = "t-run-fit-btn";
    fitBtn.disabled = !fitReady;
    fitBtn.addEventListener("click", function () { runAiFit(d.id, m.jobId, fitBtn, false, aiPrimaryOn()); });
    fitBox.appendChild(fitBtn);
    if (!fitReady) fitBox.appendChild(el("p", "err", "Disabled: AI is not set up in Settings."));
    var lf = state.lastFit;
    if (lf && lf.candidateId === d.id && lf.jobId === m.jobId && lf.opinion) {
      var op = lf.opinion;
      if (lf.injectionFlagged) fitBox.appendChild(el("p", "err", safeText(lf.injectionConcern || "Prompt injection warning.")));
      var cmp = el("div");
      cmp.style.cssText = "display:flex;gap:12px;flex-wrap:wrap;margin:10px 0";
      var mk = function (title, val, sub) {
        var t = el("div");
        t.style.cssText = "flex:1;min-width:150px;border:1px solid #e7e5f2;border-radius:12px;padding:10px 12px;background:#f7f5ff";
        var a = el("div", "", title);
        a.style.cssText = "font-size:.78rem;font-weight:700;color:#76748f";
        var b = el("div", "", val === null || val === undefined ? "-" : String(val));
        b.style.cssText = "font-size:1.8rem;font-weight:800;color:" + scoreColour(val === null || val === undefined ? null : Number(val));
        var c = el("div", "", sub);
        c.style.cssText = "font-size:.78rem;color:#76748f";
        t.appendChild(a); t.appendChild(b); t.appendChild(c);
        return t;
      };
      if (op.primary) {
        cmp.appendChild(mk("AI SCORE", op.overall, "Model " + safeText(lf.model || "") + (lf.cached ? ", saved result" : "")));
      } else {
        cmp.appendChild(mk("RULES SCORE", overall, "Used for ranking"));
        cmp.appendChild(mk("AI OPINION", op.overall, "Model " + safeText(lf.model || "")));
      }
      fitBox.appendChild(cmp);
      if (op.capped) {
        var cp = el("p", "", op.capReason === "max"
          ? "The AI first said " + String(op.aiOverallRaw) + ". It is shown as " + String(op.overall) + ", the highest score allowed. A resume alone cannot prove a perfect fit."
          : op.capReason === "band"
          ? "The AI first said " + String(op.aiOverallRaw) + ". It is shown as " + String(op.overall) + ", because the score has to stay in line with the skills and years actually found in the resume."
          : op.capReason === "ceiling"
          ? "The AI first said " + String(op.aiOverallRaw) + ". It is shown as " + String(op.overall) + ", because a resume alone cannot prove a perfect fit. That is decided at the interview."
          : "The AI first said " + String(op.aiOverallRaw) + ". It is held to " + String(op.overall) + " because the rules found less evidence in the resume. The AI score is never above the rules score.");
        cp.style.cssText = "font-size:.85rem;font-weight:600;color:#76748f;margin:6px 0";
        fitBox.appendChild(cp);
      }
      fitBox.appendChild(scoreBar("AI role fit", op.roleFit, ""));
      fitBox.appendChild(scoreBar(op.primary ? "Skills fit (skills matched)" : "Skills fit (from the rules)", op.skillsFit, ""));
      if (ex.requiredYears) {
        fitBox.appendChild(scoreBar("AI experience fit", op.experienceFit, ""));
      } else {
        var na = el("p", "", "AI experience fit: not applicable, this job has no minimum years.");
        na.style.cssText = "font-size:.85rem;color:#76748f;margin:6px 0";
        fitBox.appendChild(na);
      }
      fitBox.appendChild(skillChips("Skills the AI did not see in the resume", (op.missingSkills || []).map(function (x) { return safeText(x); }), false));
      if ((op.unverifiedShown || []).length) {
        var uv = el("p", "", "Check the resume: the AI says these must-have skills are shown, but the rules did not find them: " + op.unverifiedShown.map(function (x) { return safeText(x); }).join(", ") + ". Trust the AI score less for this candidate.");
        uv.style.cssText = "font-size:.85rem;font-weight:600;color:#c77d0a;margin:6px 0";
        fitBox.appendChild(uv);
      }
      var rs = el("p", "", "Reason: " + safeText(op.reason || "No reason given."));
      rs.style.fontSize = ".9rem";
      fitBox.appendChild(rs);
      var cn = el("p", "", op.primary ? "The score comes from the AI reading the resume. It is kept in line with the skills and years found, never goes above 93, and can vary a few points from one run to the next. You decide." : "The AI score can differ from the rules score, but it is never above the rules score and never above 95, and it can vary a few points from one run to the next. The rules score is the one used for ranking. Compare the two and decide yourself.");
      cn.style.cssText = "font-size:.8rem;color:#76748f";
      fitBox.appendChild(cn);
    }
    box.appendChild(fitBox);
    return box;
  }

  function renderCandidateDetail() {
    var box = document.getElementById("t-cand-detail");
    if (!box) return;
    clearEl(box);
    var d = state.selectedCandidateDetail;
    if (!d) return;

    var card = el("div", "panel");
    card.style.background = "var(--soft)";
    card.appendChild(el("h3", "", safeText(d.pseudonym)));
    card.appendChild(
      el(
        "p",
        "",
        "Experience: " +
          (d.experienceYears != null ? String(d.experienceYears) + " years (" + safeText(d.experienceSource || "stated") + ")" : "Not stated")
      )
    );

    var poolLabel = el("label", "f");
    poolLabel.style.cssText = "display:flex;gap:8px;align-items:center;margin:4px 0 10px";
    var poolChk = el("input");
    poolChk.type = "checkbox";
    poolChk.id = "t-pool-visible";
    poolChk.style.width = "auto";
    poolChk.checked = !!d.resourcePoolVisible;
    poolLabel.appendChild(poolChk);
    poolLabel.appendChild(document.createTextNode("Show this person (anonymized) in the Resource pool, for other roles"));
    card.appendChild(poolLabel);
    var poolMsg = el("span", "");
    poolMsg.id = "t-pool-msg";
    poolMsg.style.cssText = "font-size:.82rem;color:#76748f";
    card.appendChild(poolMsg);
    poolChk.addEventListener("change", function () {
      var want = poolChk.checked;
      poolMsg.textContent = "Saving...";
      tApi("/api/admin/talent/candidate/" + encodeURIComponent(d.id) + "/pool", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ visible: want }) })
        .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
        .then(function (res) {
          if (!res.ok) { poolChk.checked = !want; poolMsg.textContent = safeText(res.body.error || "Could not save."); return; }
          d.resourcePoolVisible = want;
          poolMsg.textContent = want ? "Visible in the pool." : "Not in the pool.";
          loadPool();
        })
        .catch(function () { poolChk.checked = !want; poolMsg.textContent = "Could not save."; });
    });

    var skHead = el("div", "", "Skills");
    skHead.style.cssText = "font-size:.8rem;font-weight:700;color:#76748f;margin:8px 0 4px";
    card.appendChild(skHead);
    var skWrap = el("div");
    if (!(d.skills || []).length) skWrap.appendChild(el("span", "", "None"));
    (d.skills || []).forEach(function (sk) {
      var added = sk.levelOfEvidence === "verified_by_recruiter";
      var chip = el("span", "", safeText(sk.skill) + (added ? " (added)" : ""));
      chip.style.cssText = "display:inline-block;margin:0 6px 6px 0;padding:2px 10px;border-radius:99px;font-size:.82rem;font-weight:600;background:" + (added ? "#e8f1ff;color:#1d4ed8" : "#eef0f6;color:#333");
      if (added) {
        var x = el("button", "", "x");
        x.type = "button";
        x.title = "Remove this added skill";
        x.style.cssText = "margin-left:6px;border:0;background:transparent;cursor:pointer;font-weight:800;color:#1d4ed8";
        x.addEventListener("click", function () { removeSkill(d.id, sk.skill, x); });
        chip.appendChild(x);
      }
      skWrap.appendChild(chip);
    });
    card.appendChild(skWrap);
    var addRow = el("div");
    addRow.style.cssText = "display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:6px 0 10px";
    var addIn = el("input");
    addIn.type = "text";
    addIn.id = "t-add-skill";
    addIn.placeholder = "Add a skill the resume reading missed";
    addIn.setAttribute("list", "t-skill-names");
    addIn.style.cssText = "flex:1;min-width:220px";
    var dl = el("datalist");
    dl.id = "t-skill-names";
    (state.skillNames || []).forEach(function (n) { var o = el("option"); o.value = n; dl.appendChild(o); });
    var addBtn = el("button", "btn btn-ghost btn-sm", "Add skill");
    addBtn.type = "button";
    addBtn.id = "t-add-skill-btn";
    addBtn.addEventListener("click", function () { addSkill(d.id, addIn, addBtn); });
    addRow.appendChild(addIn); addRow.appendChild(dl); addRow.appendChild(addBtn);
    card.appendChild(addRow);
    var rereadBtn = el("button", "btn btn-ghost btn-sm", "Re-read skills");
    rereadBtn.type = "button";
    rereadBtn.id = "t-reread-btn";
    rereadBtn.addEventListener("click", function () { rereadSkills(d.id, rereadBtn); });
    card.appendChild(rereadBtn);
    if (state.lastReread && state.lastReread.candidateId === d.id) {
      card.appendChild(el("p", "", "Skills re-read with the current skill list. Before: " + state.lastReread.skillsBefore + ", now: " + state.lastReread.skillsAfter + "."));
    }

    if (state.lastMatch) {
      card.appendChild(renderMatchCard(state.lastMatch, d));
    }

    // AI Analysis (experimental)
    var s = state.settings || {};
    var aiReady = Boolean(s.aiEnabled && s.apiKeySet && s.baseUrl);
    var aiSec = el("div");
    aiSec.style.marginTop = "12px";
    aiSec.appendChild(el("h4", "", "AI analysis (experimental)"));
    aiSec.appendChild(el("p", "", "AI never changes the score."));

    var aiBtn = el("button", "btn btn-ghost btn-sm", "Run AI analysis");
    aiBtn.type = "button";
    aiBtn.id = "t-run-ai-btn";
    aiBtn.disabled = !aiReady;
    aiBtn.addEventListener("click", function () { runAiAnalysis(d.id, aiBtn); });
    aiSec.appendChild(aiBtn);

    if (!aiReady) {
      var reason = !s.aiEnabled ? "AI is switched off in Settings." : !s.apiKeySet ? "No API key is set in Settings." : "Base URL is not set.";
      aiSec.appendChild(el("p", "err", "Disabled: " + reason));
    }

    // Show an AI result only on the candidate it was run for.
    if (state.lastAi && state.lastAi.candidateId === d.id) {
      if (state.lastAi.injectionFlagged) {
        aiSec.appendChild(el("p", "err", safeText(state.lastAi.injectionConcern || "Prompt injection warning.")));
      }
      var sug = state.lastAi.suggestedSkills || [];
      aiSec.appendChild(el("p", "", "AI analysis finished with model " + safeText(state.lastAi.model || "") + ". Suggested: " + sug.length + ". Dropped for no proof in the resume: " + Number(state.lastAi.unsupportedDroppedCount || 0) + "."));
      if (sug.length === 0) {
        aiSec.appendChild(el("p", "", "No additional skills suggested."));
      } else {
        sug.forEach(function (item) {
          aiSec.appendChild(
            el("p", "", safeText(item.skill) + " [suggested, needs review] — Quote: \"" + safeText(item.evidence) + "\"")
          );
        });
      }
    }

    card.appendChild(aiSec);
    box.appendChild(card);
  }

  function renderRankedList() {
    var box = document.getElementById("t-ranked-list");
    if (!box) return;
    clearEl(box);
    var jobId = document.getElementById("t-job-select").value;
    var map = state.rankedByJob[jobId];
    if (!map) return;
    var entries = Object.keys(map)
      .map(function (k) { return map[k]; })
      .sort(function (a, b) {
        var pa = aiPrimaryOn() && typeof a.aiScore === "number" ? a.aiScore : a.score;
        var pb = aiPrimaryOn() && typeof b.aiScore === "number" ? b.aiScore : b.score;
        return pb - pa || b.score - a.score;
      });
    if (entries.length === 0) return;

    box.appendChild(el("h4", "", "Ranked list for selected job"));
    entries.forEach(function (item, idx) {
      var line = aiPrimaryOn() && typeof item.aiScore === "number"
        ? "AI score: " + String(item.aiScore)
        : "Score: " + String(item.score) + (aiPrimaryOn() ? " (AI score not yet available)" : "");
      box.appendChild(el("p", "", "#" + String(idx + 1) + " " + safeText(item.pseudonym) + " — " + line));
    });
  }

  function renderAudit() {
    var box = document.getElementById("t-audit-list");
    clearEl(box);
    if (state.auditEntries.length === 0) {
      box.appendChild(el("p", "", "No audit entries yet."));
      return;
    }
    state.auditEntries.forEach(function (a) {
      box.appendChild(
        el(
          "p",
          "",
          safeText(a.timestamp) + " | " + safeText(a.action) + " | " + safeText(a.entityType) + " (" + safeText(a.entityId) + ")"
        )
      );
    });
  }

  function handleUpload(e) {
    e.preventDefault();
    var fileInput = document.getElementById("t-upload-file");
    var errEl = document.getElementById("t-upload-err");
    var resEl = document.getElementById("t-upload-result");
    clearActionMessages();

    if (!fileInput.files || fileInput.files.length === 0) {
      errEl.textContent = "Please choose a PDF, DOCX, or DOC file.";
      return;
    }

    var fd = new FormData();
    fd.append("resume", fileInput.files[0]);
    tApi("/api/admin/talent/upload", { method: "POST", body: fd })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
      .then(function (res) {
        if (!res.ok) {
          if (res.body && res.body.candidateId) {
            errEl.textContent = safeText(res.body.error || "Duplicate resume.");
            var viewBtn = el("button", "btn-secondary", "View " + safeText(res.body.pseudonym || "candidate"));
            viewBtn.type = "button";
            viewBtn.addEventListener("click", function () {
              openCandidate(res.body.candidateId);
              var detailEl = document.getElementById("t-cand-detail");
              if (detailEl && typeof detailEl.scrollIntoView === "function") {
                detailEl.scrollIntoView({ behavior: "smooth" });
              }
            });
            resEl.appendChild(viewBtn);
            loadAudit();
            return;
          }
          var code = res.body && res.body.reasonCode ? " (" + res.body.reasonCode + ")" : "";
          throw new Error((res.body && res.body.error ? res.body.error : "Upload failed.") + code);
        }
        fileInput.value = "";
        resEl.appendChild(
          el(
            "p",
            "",
            "Uploaded " + safeText(res.body.pseudonym) + " | Status: " + safeText(res.body.flag || res.body.resumeStatus) + " | Skills found: " + String(res.body.skillsCount)
          )
        );
        return Promise.all([loadCandidates(), loadAudit()]).then(function () {
          openCandidate(res.body.candidateId);
        });
      })
      .catch(function (err) {
        errEl.textContent = safeText(err.message);
      });
  }

  function handleSaveSettings(e) {
    e.preventDefault();
    clearSettingsMessages();
    var msgEl = document.getElementById("t-set-msg");
    var payload = {
      aiEnabled: document.getElementById("t-set-ai").checked,
      aiPrimary: document.getElementById("t-set-primary").checked,
      baseUrl: document.getElementById("t-set-url").value.trim(),
      model: document.getElementById("t-set-model").value.trim(),
      thinkingEnabled: document.getElementById("t-set-thinking").checked,
      maxTokens: Number(document.getElementById("t-set-maxtokens").value),
      timeoutMs: Number(document.getElementById("t-set-timeout").value),
    };
    var newKey = document.getElementById("t-set-apikey").value.trim();
    if (newKey) payload.apiKey = newKey;

    tApi("/api/admin/talent/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
      .then(function (res) {
        if (!res.ok) throw new Error(res.body.error || "Could not save settings.");
        state.settings = res.body.settings;
        renderSettings();
        msgEl.textContent = "Settings saved.";
        loadAudit();
      })
      .catch(function (err) {
        msgEl.textContent = safeText(err.message);
      });
  }

  function handleRemoveKey() {
    clearSettingsMessages();
    var msgEl = document.getElementById("t-set-msg");
    tApi("/api/admin/talent/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ removeApiKey: true }),
    })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
      .then(function (res) {
        if (!res.ok) throw new Error(res.body.error || "Could not remove key.");
        state.settings = res.body.settings;
        renderSettings();
        msgEl.textContent = "API key removed.";
        loadAudit();
      })
      .catch(function (err) {
        msgEl.textContent = safeText(err.message);
      });
  }

  function handleTestConnection() {
    clearSettingsMessages();
    var msgEl = document.getElementById("t-set-msg");
    // The result is shown here, in Settings, and nowhere in the Candidates area.
    msgEl.textContent = "Testing connection (made-up text only)...";
    tApi("/api/admin/talent/settings/test-connection", { method: "POST" })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
      .then(function (res) {
        if (!res.ok) throw new Error(res.body.error || "Connection test failed.");
        msgEl.textContent = "Connected (" + String(res.body.latencyMs) + " ms).";
      })
      .catch(function (err) {
        msgEl.textContent = safeText(err.message);
      });
  }

  function handleListModels() {
    clearSettingsMessages();
    var out = document.getElementById("t-models-out");
    tApi("/api/admin/talent/models")
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
      .then(function (res) {
        if (!res.ok) throw new Error(res.body.error || "Could not list models.");
        var models = res.body.models || [];
        out.appendChild(el("p", "", "Available models (" + String(models.length) + "): " + models.slice(0, 10).join(", ")));
      })
      .catch(function (err) {
        out.appendChild(el("p", "err", safeText(err.message)));
      });
  }

  buildSkeleton();

  // Show the AI settings box in Settings only when Talent is available to this person.
  function refreshAiSlot() {
    var panel = document.getElementById("t-ai-panel");
    var note = document.getElementById("t-ai-note");
    if (!panel || !note) return;
    var ok = state.unlocked && state.settings;
    panel.style.display = ok ? "" : "none";
    note.textContent = ok ? "" : safeText(document.getElementById("t-gate-err").textContent || "AI settings are not available.");
  }
  window.TalentUI = { loadForSettings: function () { return loadAll().then(refreshAiSlot); } };

  var outBtn = document.getElementById("out");
  if (outBtn) {
    outBtn.addEventListener("click", function () {
      clearTalentKey();
      showGate("", false);
    });
  }

  // Hook into nav view switching
  document.querySelectorAll(".vw").forEach(function (b) {
    b.addEventListener("click", function () {
      var v = b.getAttribute("data-view");
      container.style.display = v === "talent" ? "" : "none";
      if (v === "talent") {
        loadAll();
      }
      if (v === "settings" && document.getElementById("t-ai-panel")) {
        var sess = sessionInfo();
        if (!sess || sess.role === "owner") window.TalentUI.loadForSettings();
      }
    });
  });
})();
