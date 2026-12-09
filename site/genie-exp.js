/* The /careers/exp experiment: ask first whether to talk or type. Loaded only on that address.
   The four lines are recorded clips; their text matches genie-audio/lines.json exactly. */
(function () {
  'use strict';
  var LINES = {
    'EXP-1': 'Hello, and welcome to FSDS Careers. This is a voice enabled page. Would you like to continue with voice chatting?',
    'EXP-2': 'Wonderful, I can hear you now. May I know your name, please?',
    'EXP-3': 'No problem, we can type instead. May I know your name, please?',
    'EXP-4': "I couldn't reach your microphone, so let's type instead. May I know your name, please?"
  };

  function open(api) {
    var FG = api.FG, el = api.els, chosen = false, asking = false, heard = false;

    var tap = document.createElement('p');
    tap.className = 'gp-tap'; tap.textContent = 'Tap to hear the genie';
    el.qEl.parentNode.insertBefore(tap, el.qEl.nextSibling);

    el.ans.hidden = false; el.stepEl.textContent = ''; el.text.hidden = true; el.next.hidden = true; el.skip.hidden = true;
    [].forEach.call(el.modes.children, function (b) { b.setAttribute('aria-pressed', 'false'); });
    el.roleBox.textContent = '';
    [["Yes, let's talk", 'yes'], ["No, I'll type", 'no']].forEach(function (c) {
      var b = document.createElement('button'); b.type = 'button'; b.textContent = c[0]; b.setAttribute('data-exp', c[1]); el.roleBox.appendChild(b);
    });
    el.roleBox.hidden = false;
    el.qEl.textContent = LINES['EXP-1'];   /* on screen at once */

    /* The genie only speaks while its card is on screen, so this page starts at the card. */
    var band = document.getElementById('gband');
    if (band) band.scrollIntoView({ block: 'center' });

    /* Browsers allow sound only after the visitor does something. The first click, tap or key press speaks. */
    function firstGesture(e) {
      if (heard || chosen) return;
      if (e.type === 'keydown' && /^(Escape|Shift|Control|Alt|Meta)$/.test(e.key)) return;   /* these do not unlock sound */
      if (e.target && e.target.closest && e.target.closest('[data-exp], .gp-modes, #gn-btnVoice')) return;   /* already a choice */
      heard = true; stopListening();
      api.voice(true); if (FG.hush) FG.hush(); FG.say(api.parts(['EXP-1']));
    }
    function stopListening() {
      tap.hidden = true;
      document.removeEventListener('click', firstGesture, true);
      document.removeEventListener('keydown', firstGesture, true);
    }
    document.addEventListener('click', firstGesture, true);
    document.addEventListener('keydown', firstGesture, true);

    /* mode: how the chat goes on. lineId: the genie's answer, spoken once even when the mode is silent. */
    function finish(mode, lineId) {
      if (chosen) return;
      chosen = true; stopListening();
      if (FG.hush) FG.hush();
      var speaks = mode === 'talk' || mode === 'speak', sayOnce = !speaks && lineId !== 'EXP-2';
      api.voice(speaks || sayOnce);
      api.begin(mode, lineId);
      if (!sayOnce) return;
      var began = false, until = Date.now() + 20000;
      var wait = setInterval(function () {
        if (FG.busy()) began = true;
        var moved = api.state().step !== 'name' || api.state().mode !== mode;
        if (!moved && !(began && !FG.busy()) && Date.now() < until) return;
        clearInterval(wait);
        if (api.state().mode === mode) api.voice(false);
      }, 200);
    }

    /* Ask for the microphone now: this click is the gesture. */
    function talk(mode) {
      if (!api.canRecord) return finish('type', 'EXP-4');
      if (asking) return;
      asking = true; stopListening(); if (FG.hush) FG.hush();
      navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
        stream.getTracks().forEach(function (t) { t.stop(); });
        finish(mode, 'EXP-2');
      }).catch(function () { finish('type', 'EXP-4'); });
    }

    el.roleBox.addEventListener('click', function (e) {
      var b = e.target.closest('[data-exp]');
      if (!b || chosen || asking) return;
      if (b.getAttribute('data-exp') === 'yes') talk('talk'); else finish('type', 'EXP-3');
    });
    window.FSDSExp.pick = function (mode) {   /* a mode pill pressed instead of Yes or No */
      if (asking) return;
      if (mode === 'talk' || mode === 'talkread') talk(mode); else finish(mode, 'EXP-3');
    };
  }

  window.FSDSExp = { lines: LINES, open: open, pick: function () {} };
}());
