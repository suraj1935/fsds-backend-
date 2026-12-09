/* Page-specific Genie flow for the Projects enquiry page. Reuses the exact same
   genie animation engine, markup and CSS as careers.html; only this script and
   the form it fills are specific to this page. No backend endpoint is required —
   everything runs client-side and simply fills the enquiry form below. */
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
      start: { n: 'Step 1', ph: 'Your full name', prompt: 'Hello, and welcome to FSDS Projects. May I know your name, please?', next: 'area',
        apply: function (v) { if (v) state.name = v; } },
      area: { n: 'Step 2', prompt: 'Thanks, {name}. What are you here for today?',
        options: [
          { label: 'Start a new project', next: 'which_area' },
          { label: 'Just browsing', next: 'browse_end' }
        ] },
      browse_end: { end: true, closeLine: 'No rush at all, {name} — have a look around and come back whenever you are ready.' },
      which_area: { n: 'Step 3', prompt: 'Good. Which area is this about, {name}?',
        apply: function (opt) { var f = form.querySelector('#e-area'); if (f) f.value = opt.value; },
        options: [
          { label: 'CRM', value: 'CRM', next: 'need' },
          { label: 'ERP', value: 'ERP', next: 'need' },
          { label: 'Data and AI', value: 'Data and AI', next: 'need' },
          { label: 'Cybersecurity', value: 'Cybersecurity', next: 'need' },
          { label: 'Not sure yet', value: 'Not sure yet', next: 'need' }
        ] },
      need: { n: 'Step 4', ph: 'A line or two is enough', prompt: 'In a line or two, what are you trying to build or fix, {name}?', next: 'timeline',
        apply: function (v) { if (!v) return; var f = form.querySelector('#e-msg'); if (f) f.value = (f.value ? f.value + '\n' : '') + v; } },
      timeline: { n: 'Step 5', ph: 'Optional', prompt: 'Any timeline or budget range we should have in mind? This one is optional.', next: 'doc',
        apply: function (v) { if (!v) return; var f = form.querySelector('#e-msg'); if (f) f.value = (f.value ? f.value + '\n' : '') + v; } },
      doc: { end: true, closeLine: 'Thank you, {name}. I have filled in the form below — if you have a requirements note, attach it there, then press "Send enquiry".' }
    };

    function render(key) {
      var node = STEPS[key];
      if (!node) { finishFlow(); return; }
      ans.hidden = false; doneBox.hidden = true;
      stepEl.textContent = node.n || '';
      rolesBox.hidden = true; rolesBox.innerHTML = ''; text.hidden = true; nwBtn.hidden = true; nextBtn.hidden = true; skipBtn.hidden = false;
      FG.say(fill(node.prompt));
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
