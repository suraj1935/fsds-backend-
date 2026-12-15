/* Page-specific Genie flow for the homepage. Reuses the exact same genie
 animation engine, markup and CSS as careers.html / resources.html / projects.html;
 only this script is specific to the homepage. It asks what the visitor is here
 for and routes them to the right page - no form to fill, no backend call. */
(function () {
 'use strict';
 var FG = window.FSDSGenie = window.FSDSGenie || { mode: null, ready: false, started: false };
 FG.L = FG.L || function (id, fb) { return { id: null, text: fb }; };
 FG.mode = 'interview';

 FG.startInterview = function () {
 var ans = document.getElementById('g-ans'), stepEl = document.getElementById('g-step'),
 rolesBox = document.getElementById('g-roles'), text = document.getElementById('g-text'),
 nextBtn = document.getElementById('g-next'), skipBtn = document.getElementById('g-skip'),
 doneBox = document.getElementById('g-done'), redoBtn = document.getElementById('g-redo');
 var state = {};
 function fill(t) { return (t || '').replace(/\{name\}/g, state.name || 'there'); }

 var STEPS = {
 start: { n: 'Step 1', ph: 'Your name (optional)', prompt: 'Hello, and welcome to FSDS. May I know your name?', next: 'ask',
 apply: function (v) { if (v) state.name = v; } },
 ask: { n: 'Step 2', prompt: 'A pleasure, {name}. What brings you here today?',
 options: [
 { label: 'I have a project', next: 'go_projects' },
 { label: 'I need to hire', next: 'go_resources' },
 { label: 'I am looking for a role', next: 'go_careers' },
 { label: 'I just want to talk', next: 'go_contact' }
 ] },
 go_projects: { end: true, closeLine: 'Wonderful, {name}. Allow me to take you to our Projects page.', go: '/projects' },
 go_resources: { end: true, closeLine: 'Of course, {name}. Allow me to take you to our Hiring and Resources page.', go: '/resources' },
 go_careers: { end: true, closeLine: 'Excellent, {name}. Allow me to show you our open roles.', go: '/careers' },
 go_contact: { end: true, closeLine: 'Certainly, {name}. Let us talk - I shall bring you to our contact details.', go: '#contact' }
 };

 function render(key) {
 var node = STEPS[key];
 if (!node) return;
 ans.hidden = false; doneBox.hidden = true;
 stepEl.textContent = node.n || '';
 rolesBox.hidden = true; rolesBox.innerHTML = ''; text.hidden = true; nextBtn.hidden = true; skipBtn.hidden = false;
 FG.say(fill(node.prompt));
 if (node.options) {
 rolesBox.hidden = false;
 node.options.forEach(function (opt) {
 var b = document.createElement('button'); b.type = 'button'; b.textContent = opt.label;
 b.onclick = function () { render(opt.next); };
 rolesBox.appendChild(b);
 });
 skipBtn.hidden = true;
 } else if (node.end) {
 finishFlow(node);
 } else {
 text.hidden = false; text.rows = 2; text.value = ''; text.placeholder = node.ph || 'Type your answer here';
 nextBtn.hidden = false; nextBtn.textContent = 'Send';
 if (!window.matchMedia || !matchMedia('(prefers-reduced-motion: reduce)').matches) {
 setTimeout(function () { try { text.focus({ preventScroll: true }); } catch (e) {} }, 50);
 }
 nextBtn.onclick = function () { if (node.apply) node.apply(text.value.trim()); render(node.next); };
 skipBtn.onclick = function () { if (node.apply) node.apply(''); render(node.next); };
 }
 }

 function finishFlow(node) {
 ans.hidden = true; doneBox.hidden = false;
 FG.say(fill(node.closeLine));
 if (node.go) {
 setTimeout(function () {
 if (node.go.charAt(0) === '#') {
 var target = document.querySelector(node.go);
 if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
 } else {
 window.location.href = node.go;
 }
 }, 1800);
 }
 }

 redoBtn.textContent = 'Start over';
 redoBtn.onclick = function () { render('start'); };
 render('start');
 };
})();