/* Page-specific Genie flow for the Hiring and Resources page. Reuses the exact
   same genie animation engine, markup and CSS as careers.html; only this script
   and the form it fills are specific to this page. No backend endpoint is
   required — everything runs client-side and simply fills the enquiry form below. */
(function () {
  'use strict';
  var FG = window.FSDSGenie = window.FSDSGenie || { mode: null, ready: false, started: false };
  FG.L = FG.L || function (id, fb) { return { id: null, text: fb }; };
  FG.mode = 'interview';

  FG.startInterview = function () {
    var form = document.getElementById('eqForm');
    var ans = document.getElementById('g-ans'), stepEl = document.getElementById('g-step'),
        rolesBox = document.getElementById('g-roles'), text = document.getElementById('g-text'),
        nextBtn = document.getElementById('g-next'), skipBtn = document.getElementById('g-skip'),
        nwBtn = document.getElementById('g-nw'), doneBox = document.getElementById('g-done'),
        redoBtn = document.getElementById('g-redo');
    var state = {};
    function fill(t) { return (t || '').replace(/\{name\}/g, state.name || 'there'); }

    var STEPS = {
      start: { n: 'Step 1', ph: 'Your full name', prompt: 'Hello, and welcome to FSDS Resources. May I know your name, please?', next: 'looking',
        apply: function (v) { if (v) state.name = v; } },
      looking: { n: 'Step 2', prompt: 'Thanks, {name}. Are you looking to bring in a resource for your team?',
        options: [
          { label: 'Yes, looking to hire', next: 'which_area' },
          { label: 'Just exploring', next: 'browse_end' }
        ] },
      browse_end: { end: true, closeLine: 'No problem, {name} — come back whenever you are ready to talk resourcing.' },
      which_area: { n: 'Step 3', prompt: 'Which area do you need, {name}?',
        options: [
          { label: 'AI', next: 'level_std', area: 'AI' },
          { label: 'CRM / Salesforce', next: 'level_std', area: 'CRM - Salesforce' },
          { label: 'ERP', next: 'level_erp', area: 'ERP' },
          { label: 'Cybersecurity', next: 'avail', area: 'Cybersecurity', value: 'Cybersecurity - IAM (Identity & Access Management)' },
          { label: 'Data', next: 'level_data', area: 'Data' },
          { label: 'Something else', next: 'other_need' }
        ],
        apply: function (opt) { state.area = opt.area; if (opt.value) state.resValue = opt.value; } },
      other_need: { n: 'Step 4', ph: 'For example: DevOps engineer, UI/UX designer, QA automation',
        prompt: 'No problem, {name}. What kind of resource or skill are you looking for?', next: 'avail',
        apply: function (v) { if (!v) return; state.resValue = 'Other / not listed'; var f = form.querySelector('#e-msg'); if (f) f.value = 'Looking for: ' + v + (f.value ? ('\n' + f.value) : ''); } },
      level_std: { n: 'Step 4', prompt: 'Developer or Architect level?',
        options: [
          { label: 'Developer', next: 'avail', suffix: 'Developer' },
          { label: 'Architect', next: 'avail', suffix: 'Architect' }
        ],
        apply: function (opt) { state.resValue = state.area + ' - ' + opt.suffix; } },
      level_erp: { n: 'Step 4', prompt: 'SAP or Oracle, and Developer or Architect?',
        options: [
          { label: 'SAP - Developer', next: 'avail', value: 'ERP - SAP - Developer' },
          { label: 'SAP - Architect', next: 'avail', value: 'ERP - SAP - Architect' },
          { label: 'Oracle - Developer', next: 'avail', value: 'ERP - Oracle - Developer' },
          { label: 'Oracle - Architect', next: 'avail', value: 'ERP - Oracle - Architect' }
        ],
        apply: function (opt) { state.resValue = opt.value; } },
      level_data: { n: 'Step 4', prompt: 'Which platform, {name}, and Architect or Engineer?',
        options: [
          { label: 'Azure Databricks - Architect', next: 'avail', value: 'Data - Data Architect - Azure Databricks' },
          { label: 'Azure Databricks - Engineer', next: 'avail', value: 'Data - Data Engineer - Azure Databricks' },
          { label: 'Apache Kafka - Architect', next: 'avail', value: 'Data - Data Architect - Apache Kafka' },
          { label: 'Apache Kafka - Engineer', next: 'avail', value: 'Data - Data Engineer - Apache Kafka' },
          { label: 'Snowflake - Architect', next: 'avail', value: 'Data - Data Architect - Snowflake' },
          { label: 'Snowflake - Engineer', next: 'avail', value: 'Data - Data Engineer - Snowflake' }
        ],
        apply: function (opt) { state.resValue = opt.value; } },
      avail: { n: 'Step 5', ph: 'For example: start in 2 weeks, for 3 months',
        prompt: function () { return 'Good. We keep a bench of ' + (state.resValue || state.area) + ' profiles ready to brief. When do you need them to start, and for roughly how long?'; },
        next: 'doc',
        apply: function (v) { if (!v) return; var f = form.querySelector('#e-msg'); if (f) f.value = (f.value ? f.value + '\n' : '') + v; } },
      doc: { end: true, closeLine: 'Thank you, {name}. I have filled in the form below — if you have a JD or requirement note, attach it there, then press "Send enquiry".',
        apply: function () {
          var f = form.querySelector('#e-res');
          if (f && state.resValue) { for (var i = 0; i < f.options.length; i++) { if (f.options[i].value === state.resValue) { f.selectedIndex = i; break; } } }
        } }
    };

    function render(key) {
      var node = STEPS[key];
      if (!node) { finishFlow(); return; }
      ans.hidden = false; doneBox.hidden = true;
      stepEl.textContent = node.n || '';
      rolesBox.hidden = true; rolesBox.innerHTML = ''; text.hidden = true; nwBtn.hidden = true; nextBtn.hidden = true; skipBtn.hidden = false;
      var promptText = typeof node.prompt === 'function' ? node.prompt() : node.prompt;
      FG.say(fill(promptText));
      if (node.options) {
        rolesBox.hidden = false;
        node.options.forEach(function (opt) {
          var b = document.createElement('button'); b.type = 'button'; b.textContent = opt.label;
          b.onclick = function () { if (node.apply) node.apply(opt); render(opt.next); };
          rolesBox.appendChild(b);
        });
        skipBtn.hidden = true;
      } else if (node.end) {
        if (node.apply) node.apply(null);
        finishFlow(node.closeLine);
      } else {
        text.hidden = false; text.rows = 3; text.value = ''; text.placeholder = node.ph || 'Type your answer here';
        nextBtn.hidden = false; nextBtn.textContent = 'Send';
        if (!window.matchMedia || !matchMedia('(prefers-reduced-motion: reduce)').matches) {
          setTimeout(function () { try { text.focus({ preventScroll: true }); } catch (e) {} }, 50);
        }
        nextBtn.onclick = function () { if (node.apply) node.apply(text.value.trim()); render(node.next); };
        skipBtn.onclick = function () { render(node.next); };
      }
    }

    function finishFlow(closeLine) {
      ans.hidden = true; doneBox.hidden = false;
      FG.say(fill(closeLine || 'Thank you, {name}. I have filled in the form below — check it over and press "Send enquiry".'));
      var nameField = form.querySelector('#e-name');
      if (nameField && state.name && !nameField.value) nameField.value = state.name;
      form.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    redoBtn.textContent = 'Start over';
    redoBtn.onclick = function () { render('start'); };
    render('start');
  };
})();
