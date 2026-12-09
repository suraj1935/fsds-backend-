/* Careers genie "profile" flow (GENIE_FLOW=profile): name, experience and CTC, then the form, the resume
   check and one of the endings. It only talks to the genie through FG.say and the existing "Voice on" button.
   Every answer is optional and the application form works without any of them. */
(function () {
  'use strict';
  var LIVE_WAIT_MS = 20000;   // a line that is not ready by then is shown as text only

  window.FSDSProfile = function (ctx) {
    var form = ctx.form, FG = ctx.FG, API = ctx.API, config = ctx.config, P = window.FSDSParse;
    var $ = function (id) { return document.getElementById(id); };
    var qEl = $('gdText'), ans = $('g-ans'), stepEl = $('g-step'), text = $('g-text'), next = $('g-next'), skip = $('g-skip'),
        done = $('g-done'), redo = $('g-redo'), note = $('gdNote'), btnVoice = $('gn-btnVoice'), bubble = qEl.parentNode,
        roleBox = $('g-roles'), roleSel = form.elements.role, NONE = 'None of these fit, keep my profile';
    var lines = {}, S = null, started = false, token = '', snapshot = null;
    var EXP = window.FSDSExp || null;   /* set only on /careers/exp, by genie-exp.js */
    function micMode(m) { return m === 'talk' || m === 'talkread'; }
    function voiceMode(m) { return m === 'talk' || m === 'speak'; }

    /* ---------- the two CTC fields of the form ---------- */
    var ctcRow = $('f-ctcrow');
    if (ctcRow) { ctcRow.style.display = ''; [].forEach.call(ctcRow.querySelectorAll('input'), function (i) { i.disabled = false; }); }
    var css = document.createElement('link'); css.rel = 'stylesheet'; css.href = '/genie-profile.css'; document.head.appendChild(css);
    var linesReady = fetch('/genie-profile-lines.json', { cache: 'no-cache' }).then(function (r) { return r.json(); }).then(function (j) { lines = j; });

    function fresh() { return { step: 'name', full: '', call: '', total: null, roleYears: null, ctc: '', exp: '', retried: false, mode: S ? S.mode : 'type', current: [], pick: '', endRole: null, tok: 0, filled: {} }; }
    S = fresh();

    /* ---------- wording ---------- */
    function who() { return P.callName(S.call) || P.callName(P.first(S.full)); }
    function lineText(id) {
      var n = who(), t = (!n && S.nameSkipped && lines[id + '-S']) || (!n && lines[id + '-N']) || lines[id] || '';
      var role = /^END/.test(id) && S.endRole !== null ? S.endRole : roleSel.value;   /* an ending is about the role that was sent */
      return t.replace(/\{name\}/g, n).replace(/\{role\}/g, role || 'selected');
    }
    function parts(ids) {
      return ids.map(function (id) { var t = lineText(id); return { id: FG.idByText(t), text: t }; });
    }

    /* ---------- the owner's voice for lines that have no recording ---------- */
    var audioCache = {};
    function liveVoice(t) {
      if (!audioCache[t]) {
        var ctl = window.AbortController ? new AbortController() : null;
        var timer = setTimeout(function () { if (ctl) ctl.abort(); }, LIVE_WAIT_MS);
        audioCache[t] = fetch(API + '/api/genie/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: t }), signal: ctl ? ctl.signal : undefined })
          .then(function (r) { if (!r.ok) throw 0; return r.blob(); })
          .then(function (b) { return URL.createObjectURL(b); })
          .catch(function () { delete audioCache[t]; return null; })          // text only, nothing else speaks
          .then(function (u) { clearTimeout(timer); return u; });
      }
      return audioCache[t];
    }
    if (config.tts) FG.liveVoice = liveVoice;
    function prefetch(ids) {
      if (!config.tts || !voiceMode(S.mode)) return;
      parts(ids).forEach(function (p) { if (!p.id) liveVoice(p.text); });
    }

    /* ---------- speaking, with a short typing indicator ---------- */
    var typing = document.createElement('div');
    typing.className = 'gp-typing'; typing.hidden = true; typing.innerHTML = '<i></i><i></i><i></i>';
    bubble.insertBefore(typing, qEl);
    var calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    function say(ids, after) {
      var tok = ++S.tok;
      S.current = ids;
      var go = function () {
        if (tok !== S.tok) return;
        typing.hidden = true; bubble.classList.remove('gp-wait');
        FG.say(parts(ids));
        if (after) after();
      };
      if (calm) return go();
      typing.hidden = false; bubble.classList.add('gp-wait');
      setTimeout(go, 500);
    }

    /* ---------- the questions ---------- */
    var STEPS = {
      name:  { n: 'Step 1', ph: 'Your full name', ids: ['G-1'] },
      call:  { n: 'Step 2', ph: 'What should I call you?', ids: ['G-2'] },
      pick:  { n: 'Step 3', ph: 'Say the role you want' },
      total: { n: 'Step 4', ph: 'Total years, for example 6 or 5.5', ids: ['G-4'] },
      role:  { n: 'Step 5', ph: 'Years in this role, for example 3' },
      ctc:   { n: 'Step 6', ph: 'For example 12 LPA, or prefer not to say', ids: ['G-6'] },
      exp:   { n: 'Step 7', ph: 'For example 18 LPA, or prefer not to say', ids: ['G-7'] }
    };
    var ORDER = ['name', 'call', 'pick', 'total', 'role', 'ctc', 'exp', 'form'];

    function idsFor(step) {
      if (step === 'form') return ['G-8'];
      if (step === 'name' && S.nameLine) return [S.nameLine];
      if (step === 'pick') return ['G-3', roleSel.value ? 'G-3R-confirm' : 'G-3R'];
      if (step === 'role') return [roleSel.value ? 'G-5' : 'G-5-G'];
      return STEPS[step].ids;
    }

    function goTo(name) {
      S.step = name; S.retried = false; cancelMic();
      done.hidden = true;
      closeRoles();
      if (name === 'form') { ans.hidden = true; say(['G-8']); return; }
      if (name === 'pick') return showPick(roleSel.value ? 'confirm' : 'list', true);
      var s = STEPS[name];
      ans.hidden = false; stepEl.textContent = s.n; text.value = ''; text.rows = 1; text.placeholder = s.ph;
      next.textContent = 'Send'; next.hidden = false; skip.hidden = false; hint.hidden = true;
      showMic();
      say(idsFor(name));
    }
    function advance() {
      var to = ORDER[ORDER.indexOf(S.step) + 1];
      goTo(to);
      var after = ORDER[ORDER.indexOf(to) + 1];
      if (after) setTimeout(function () { if (S.step === to) prefetch(idsFor(after)); }, 1500);
    }
    function retry(id) { S.retried = true; text.value = ''; hint.hidden = true; showMic(); say([id]); }

    /* ---------- the role step. The form's own dropdown is the role list and the answer. ---------- */
    function openRoles() { return [].filter.call(roleSel.options, function (o) { return o.value; }).map(function (o) { return o.value; }); }
    function roleButton(label, act, value) {
      var b = document.createElement('button'); b.type = 'button'; b.textContent = label;
      b.setAttribute('data-act', act); if (value !== undefined) b.setAttribute('data-r', value);
      roleBox.appendChild(b);
    }
    function closeRoles() { roleBox.hidden = true; roleBox.textContent = ''; text.hidden = false; }
    function showPick(variant, withGreeting) {
      S.step = 'pick'; S.pick = variant;
      ans.hidden = false; done.hidden = true; stepEl.textContent = STEPS.pick.n; text.value = ''; text.rows = 1; text.placeholder = STEPS.pick.ph;
      next.textContent = 'Send'; skip.hidden = false; hint.hidden = true;
      roleBox.textContent = '';
      if (variant === 'confirm') { roleButton('Yes', 'yes'); roleButton('Change', 'change'); }
      else { openRoles().forEach(function (t) { roleButton(t, 'role', t); }); roleButton(NONE, 'role', ''); }
      roleBox.hidden = false;
      showMic();
      var id = variant === 'confirm' ? 'G-3R-confirm' : 'G-3R';
      say(withGreeting ? ['G-3', id] : [id]);
    }
    /* the answer box is only needed for speaking; otherwise the buttons are the answer */
    function pickControls() {
      if (S.step !== 'pick') return;
      text.hidden = !micMode(S.mode); next.hidden = !micMode(S.mode);
    }
    function chooseRole(value) {
      if (value !== undefined) roleSel.value = value;
      advance();
    }
    function suggestRole(said) {
      var buttons = [].slice.call(roleBox.children), found = [], msg;
      var mark = function (test) { buttons.forEach(function (b) { if (test(b)) { b.classList.add('gp-match'); found.push(b.textContent); } }); };
      buttons.forEach(function (b) { b.classList.remove('gp-match'); });
      if (S.pick === 'confirm') {
        var yn = P.yesNo(said);
        mark(function (b) { return b.getAttribute('data-act') === (yn === 'yes' ? 'yes' : yn === 'no' ? 'change' : ''); });
        msg = found.length ? 'Tap ' + found[0] + ' to confirm.' : 'Please tap Yes or Change.';
      } else {
        if (P.noneOfThese(said)) mark(function (b) { return b.getAttribute('data-r') === ''; });
        else { var m = P.matchRoles(said, openRoles()); mark(function (b) { return m.indexOf(b.getAttribute('data-r')) > -1; }); }
        msg = !found.length ? 'I could not match that to a role. Please tap one below.'
          : found.length === 1 ? 'Did you mean "' + found[0] + '"? Tap it to confirm, or choose another.' : 'A few roles sound like that. Tap the right one.';
      }
      hint.textContent = msg; hint.hidden = false;
    }
    roleBox.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-act]');
      if (!started || !b || S.step !== 'pick') return;
      var act = b.getAttribute('data-act');
      if (act === 'yes') chooseRole();
      else if (act === 'change') showPick('list');
      else chooseRole(b.getAttribute('data-r'));
    });
    /* the dropdown (or a role card's Apply button) and the chat always match */
    function roleChanged() {
      if (!started) return;
      if (S.step === 'pick') showPick(roleSel.value ? 'confirm' : 'list');
      else if (S.step === 'role') say(idsFor('role'));
    }
    roleSel.addEventListener('change', roleChanged);
    var roleCards = $('roleList');
    if (roleCards) roleCards.addEventListener('click', function (e) { if (e.target.closest('[data-apply]')) setTimeout(roleChanged, 0); });

    /* Fill a form field from the chat, never over something the candidate typed there. */
    function fill(field, value) {
      var el = form.elements[field];
      if (!el || !value) return;
      if (el.value.trim() && el.value !== S.filled[field]) return;
      el.value = value; S.filled[field] = value;
    }

    function answer(skipped) {
      if (ans.hidden) return;
      var v = skipped ? '' : text.value.trim();
      if (S.step === 'pick') { if (skipped) chooseRole(''); else if (v) suggestRole(v); return; }   /* skipped = General profile */
      if (!skipped && !v) { text.focus(); return; }
      var st = S.step, n, c;
      if (v) {
        if (st === 'name') { var nm = P.name(v); if (!P.checkName(nm).ok) { S.nameTries = (S.nameTries || 0) + 1; if (S.nameTries < 3) return retry('R-NAME'); nm = ''; S.nameSkipped = true; } S.full = nm; if (nm) { fill('name', nm); prefetch(['G-3', roleSel.value ? 'G-3R-confirm' : 'G-3R']); } }
        else if (st === 'call') { var cn = P.callName(v); S.call = P.checkName(cn).ok ? cn : ''; if (S.call) prefetch(['G-3', roleSel.value ? 'G-3R-confirm' : 'G-3R']); }
        else if (st === 'total' || st === 'role') {
          n = P.years(v);
          if (n === null && !S.retried) return retry('R-NUM');
          if (st === 'role' && n !== null && S.total !== null && n > S.total) { if (!S.retried) return retry('R-ROLE'); n = null; }
          if (st === 'total') { S.total = n; if (n !== null) fill('experience', String(n)); }
          else S.roleYears = n;
        } else if (st === 'ctc' || st === 'exp') {
          c = P.ctc(v);
          if (c === null && !S.retried) return retry('R-CTC');
          if (c) { S[st] = c.value; fill(st === 'ctc' ? 'currentCtc' : 'expectedCtc', c.value); }
        }
      }
      advance();
    }

    /* ---------- controls added to the card ---------- */
    var canRecord = !!(config.stt && navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder && (window.OfflineAudioContext || window.webkitOfflineAudioContext));
    var modes = document.createElement('div');
    modes.className = 'gp-modes'; modes.setAttribute('role', 'group'); modes.setAttribute('aria-label', 'How to chat');
    var choices = EXP ? [['talk', 'Talk'], ['talkread', 'Talk + read'], ['speak', 'Type + hear'], ['type', 'Type']] : [['talk', 'Talk'], ['speak', 'Type + hear'], ['type', 'Type']];
    modes.innerHTML = choices.map(function (m) {
      return '<button type="button" class="gd-voice" data-mode="' + m[0] + '" aria-pressed="' + (m[0] === 'type') + '">' + m[1] + '</button>';
    }).join('');
    var mic = document.createElement('div');
    mic.className = 'gp-mic'; mic.hidden = true;
    mic.innerHTML = '<button type="button" class="gp-micbtn"><span class="gp-dot"></span><span class="gp-miclabel"></span></button><p class="gp-micnote">The mic is used only to turn speech into text. Recordings are not stored.</p>';
    var micBtn = mic.querySelector('button'), micLabel = mic.querySelector('.gp-miclabel');
    var hint = document.createElement('p');
    hint.className = 'gp-hint'; hint.hidden = true; hint.setAttribute('aria-live', 'polite');

    function mountControls() {
      bubble.querySelector('.gd-bh').appendChild(modes);
      if (!canRecord) [].forEach.call(modes.querySelectorAll('[data-mode^=talk]'), function (b) { b.hidden = true; });
      text.parentNode.insertBefore(mic, text);
      text.parentNode.insertBefore(hint, text.nextSibling);
      var pills = $('gdPills'); if (pills) pills.hidden = true;
      $('g-nw').hidden = true;
      redo.textContent = 'Apply again';
      note.textContent = 'We ask a few quick questions about you and the role you pick. Your answers are sent with your application. They are optional, including CTC.';
      note.hidden = false;
    }

    function voiceIsOn() { return btnVoice.getAttribute('aria-pressed') === 'true'; }
    function markMode(m) {
      S.mode = m;
      [].forEach.call(modes.children, function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-mode') === m)); });
      showMic();
    }
    function setMode(m) {
      if (micMode(m) && !canRecord) m = 'type';
      cancelMic();
      markMode(m);
      if (voiceMode(m) !== voiceIsOn()) btnVoice.click();          /* the existing control, as if pressed */
    }
    modes.addEventListener('click', function (e) {
      var b = e.target.closest('[data-mode]'); if (!b) return;
      if (S.step === 'opening') return EXP.pick(b.getAttribute('data-mode'));
      setMode(b.getAttribute('data-mode'));
      if (voiceMode(S.mode) && S.current.length) { if (FG.hush) FG.hush(); FG.say(parts(S.current)); }   /* takes the place of the queued "Voice is on" line */
    });
    /* Pressing "Voice on" itself keeps the picker in step, and the question on screen stays. */
    btnVoice.addEventListener('click', function () {
      if (S.step === 'opening' || S.hold) return;
      setTimeout(function () {
        if (voiceIsOn() && !voiceMode(S.mode)) { markMode(S.mode === 'type' ? 'speak' : 'talk'); if (S.current.length) FG.say(parts(S.current)); }
        else if (!voiceIsOn() && voiceMode(S.mode)) { cancelMic(); markMode(EXP && S.mode === 'talk' ? 'talkread' : 'type'); }
      }, 0);
    });

    /* ---------- push to talk ---------- */
    var rec = null, stream = null, clock = null, micRun = 0;
    function micState(state, label) { mic.setAttribute('data-state', state); micBtn.disabled = state === 'transcribing' || state === 'starting'; micLabel.textContent = label; }
    function showMic() {
      mic.hidden = !micMode(S.mode) || ans.hidden;
      pickControls();
      if (!rec) micState('idle', 'Tap to speak');
    }
    function releaseMic() {
      clearInterval(clock);
      if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
      stream = null; rec = null;
    }
    function cancelMic() {
      micRun++;
      if (rec) { rec.onstop = null; try { rec.stop(); } catch (e) {} }
      releaseMic();
      micState('idle', 'Tap to speak');
    }
    function giveUp() { cancelMic(); setMode('type'); }   /* mic refused or speech to text failed: carry on by typing */

    function startRecording() {
      var run = ++micRun, chunks = [], secs = 0, max = config.maxSeconds || 20;
      if (FG.hush) FG.hush();                              /* do not record the genie's own voice */
      micState('starting', 'Starting the mic…');
      navigator.mediaDevices.getUserMedia({ audio: true }).then(function (s) {
        if (run !== micRun) { s.getTracks().forEach(function (t) { t.stop(); }); return; }
        stream = s;
        rec = new MediaRecorder(s);
        rec.ondataavailable = function (e) { if (e.data.size) chunks.push(e.data); };
        rec.onstop = function () {
          var type = rec.mimeType;
          releaseMic();
          if (run !== micRun) return;
          micState('transcribing', 'Turning speech into text…');
          transcribe(new Blob(chunks, { type: type })).then(function (heard) {
            chunks = [];
            if (run !== micRun) return;
            if (!heard) throw 0;
            text.value = heard;                           /* shown for checking, never sent by itself */
            micState('confirm', 'Record again');
            if (S.step === 'pick') suggestRole(heard);
            else { hint.textContent = S.step === 'name' || S.step === 'call' ? 'Did I get that right? Edit if needed, then press Send.' : 'Check this, edit if needed, then press Send.'; hint.hidden = false; }
            text.focus({ preventScroll: true });
          }).catch(function () { chunks = []; if (run === micRun) giveUp(); });
        };
        rec.start();
        var tick = function () { micState('listening', 'Listening 0:' + String(secs).padStart(2, '0') + ' / 0:' + String(max).padStart(2, '0') + ' · tap to stop'); };
        tick();
        clock = setInterval(function () { secs++; if (secs >= max) { clearInterval(clock); if (rec) rec.stop(); } else tick(); }, 1000);
      }).catch(function () { if (run === micRun) giveUp(); });
    }
    micBtn.addEventListener('click', function () {
      if (rec) { clearInterval(clock); rec.stop(); return; }
      text.value = ''; hint.hidden = true; startRecording();
    });

    /* The server takes 16 kHz mono WAV, which also lets it check the length. */
    function transcribe(blob) {
      var AC = window.AudioContext || window.webkitAudioContext, OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      var ac = new AC();
      return blob.arrayBuffer().then(function (b) { return ac.decodeAudioData(b); }).then(function (decoded) {
        ac.close();
        var seconds = Math.min(decoded.duration, config.maxSeconds || 20), off = new OAC(1, Math.max(1, Math.floor(seconds * 16000)), 16000);
        var src = off.createBufferSource(); src.buffer = decoded; src.connect(off.destination); src.start();
        return off.startRendering();
      }).then(function (mono) {
        var data = mono.getChannelData(0), view = new DataView(new ArrayBuffer(44 + data.length * 2));
        var str = function (o, s) { for (var i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i)); };
        str(0, 'RIFF'); view.setUint32(4, 36 + data.length * 2, true); str(8, 'WAVEfmt '); view.setUint32(16, 16, true);
        view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, 16000, true); view.setUint32(28, 32000, true);
        view.setUint16(32, 2, true); view.setUint16(34, 16, true); str(36, 'data'); view.setUint32(40, data.length * 2, true);
        for (var i = 0; i < data.length; i++) view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, data[i])) * 32767, true);
        var body = new FormData(); body.append('audio', new Blob([view], { type: 'audio/wav' }), 'speech.wav');
        return fetch(API + '/api/genie/stt', { method: 'POST', body: body });
      }).then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (j) { return (j && j.text) || ''; });
    }

    next.addEventListener('click', function () { if (started) answer(false); });
    skip.addEventListener('click', function () { if (started) answer(true); });
    text.addEventListener('keydown', function (e) { if (started && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); answer(false); } });

    redo.addEventListener('click', function () {
      if (!started) return;
      if (snapshot) Object.keys(snapshot).forEach(function (k) { if (form.elements[k]) form.elements[k].value = snapshot[k]; });
      var box = $('f-msgbox'); box.className = 'form-msg'; box.textContent = '';
      var card = $('f-score'); if (card) card.hidden = true;
      done.hidden = true;
      S.step = 'form'; S.endRole = null; say(['G-8']);
      if (form.elements.resume) form.elements.resume.focus({ preventScroll: true });   /* stay with the genie while it speaks */
    });

    /* /careers/exp: the opening question comes first and is shown at once; the flow then runs as usual. */
    function voice(on) {          /* the existing Voice control, as if pressed, without changing the chosen mode */
      if (voiceIsOn() === on) return;
      S.hold = true; btnVoice.click(); S.hold = false;
    }
    if (EXP) linesReady.then(function () {
      Object.keys(EXP.lines).forEach(function (k) { lines[k] = EXP.lines[k]; });
      mountControls(); started = true;
      S.step = 'opening';
      EXP.open({
        FG: FG, canRecord: canRecord, voice: voice, parts: parts, state: function () { return S; },
        els: { ans: ans, text: text, next: next, skip: skip, stepEl: stepEl, qEl: qEl, roleBox: roleBox, modes: modes },
        begin: function (mode, lineId) {   /* the choice is made: ask the name with that path's line */
          S.nameLine = lineId; markMode(mode); closeRoles(); goTo('name');
        }
      });
    });

    return {
      start: function () {
        if (EXP) return;          /* already on screen */
        linesReady.then(function () {
          if (!started) { mountControls(); started = true; }
          goTo('name');
        });
      },
      who: function () { return lines['G-1'] ? who() : ''; },
      /* just before the form is sent */
      sending: function (body) {
        if (token) body.append('applicationToken', token);
        var g = { callMe: who(), roleExperience: S.roleYears === null ? '' : String(S.roleYears) };
        if (g.callMe || g.roleExperience) body.append('genie', JSON.stringify(g));
        snapshot = {};
        ['name', 'email', 'phone', 'experience', 'currentCtc', 'expectedCtc', 'role', 'message'].forEach(function (k) { if (form.elements[k]) snapshot[k] = form.elements[k].value; });
        S.endRole = snapshot.role;
        if (!started) return;
        cancelMic(); closeRoles(); ans.hidden = true; done.hidden = true; mic.hidden = true;
        S.step = 'checking';
        say(['G-9']);
        /* The genie only talks while its card is on screen, and Submit is far below it: bring it back for the answer. */
        var band = $('gband');
        if (band) band.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'center' });
      },
      /* the server's answer */
      submitted: function (j) {
        if (j.token) token = j.token;
        if (!started) return;
        S.step = 'ended';
        var id = j.limit ? 'END-LIMIT' : { low: S.endRole ? 'END-LOW' : 'END-LOW-G', excellent: 'END-EXCELLENT', good: 'END-GOOD' }[j.ending] || 'END-NONE';
        say([id], function () { done.hidden = !!j.limit; });
      },
      failed: function () { if (started) { S.step = 'form'; done.hidden = true; say(['G-8']); } }
    };
  };
})();
