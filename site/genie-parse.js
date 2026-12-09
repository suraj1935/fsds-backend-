/* Reads names, years and CTC out of what a candidate typed or said.
   Used by the careers page (window.FSDSParse) and by the node tests (require). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FSDSParse = factory();
}(this, function () {
  'use strict';
  var UNITS = {
    zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
    fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
    /* Hindi and Hinglish, as typed. "do" and "so" are left out: they are everyday English words. */
    ek: 1, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, chah: 6, saat: 7, aath: 8, nau: 9, das: 10, gyarah: 11, barah: 12, baarah: 12,
    terah: 13, chaudah: 14, pandrah: 15, solah: 16, satrah: 17, atharah: 18, unnis: 19, bees: 20, pachees: 25, pacchis: 25, tees: 30, chalis: 40, pachas: 50
  };
  var TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
  var DECLINE = /prefer\s*not|rather\s*not|not\s*(to\s*)?say|won'?t\s*say|don'?t\s*want\s*to\s*(say|share|tell)|no\s*comment|confidential|nah?i+n?\s*batana/i;
  var has = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };

  function normalise(raw) {
    return String(raw == null ? '' : raw).toLowerCase()
      .replace(/(\d),(?=\d)/g, '$1')
      .replace(/(\d)\s*(lpa|lakhs?|lacs?|l\b|years?|yrs?|months?)/g, '$1 $2')
      .replace(/-/g, ' ').replace(/[^a-z0-9.' ]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  /* Replace every run of number words with digits: "twenty five point five" -> "25.5". */
  function wordsToDigits(t) {
    var w = t.split(' '), out = [], i = 0;
    while (i < w.length) {
      var x = w[i].replace(/\.$/, '');
      if (x === 'dedh') { out.push('1.5'); i++; continue; }
      if (x === 'dhai' || x === 'dhaai') { out.push('2.5'); i++; continue; }
      var n = null;
      if (has(TENS, x)) { n = TENS[x]; i++; if (i < w.length && has(UNITS, w[i]) && UNITS[w[i]] > 0 && UNITS[w[i]] < 10) { n += UNITS[w[i]]; i++; } }
      else if (has(UNITS, x)) { n = UNITS[x]; i++; }
      if (n === null) { out.push(w[i]); i++; continue; }
      if (w[i] === 'hundred') { n *= 100; i++; }
      out.push(String(n));
    }
    var s = out.join(' ');
    s = s.replace(/(\d+) point ((?:\d(?: |$))+)/g, function (_, a, d) { return a + '.' + d.replace(/ /g, '') + ' '; });
    s = s.replace(/\b(?:sade|saade|saadhe|sadhe) (\d+)/g, function (_, a) { return String(Number(a) + 0.5); });
    s = s.replace(/\b(?:sava|sawa) (\d+)/g, function (_, a) { return String(Number(a) + 0.25); });
    s = s.replace(/\bpaune (\d+)/g, function (_, a) { return String(Number(a) - 0.25); });
    s = s.replace(/(\d+)((?: (?:years?|yrs?|lakhs?|lacs?|lpa))?) and (?:a )?half/g, function (_, a, unit) { return (Number(a) + 0.5) + unit; });
    s = s.replace(/(\d+) and (?:a )?half/g, function (_, a) { return String(Number(a) + 0.5); });
    s = s.replace(/\bhalf (?:a )?(year|lakh)/g, '0.5 $1');
    return s.replace(/\s+/g, ' ').trim();
  }

  function numbersIn(raw) {
    var s = wordsToDigits(normalise(raw));
    return { s: s, list: (s.match(/\d+(?:\.\d+)?/g) || []).map(Number) };
  }

  /* Years of experience, or null when no sensible number is there. */
  function years(raw) {
    var r = numbersIn(raw);
    if (/\b(fresher|no experience)\b/.test(r.s)) return 0;
    if (!r.list.length) return null;
    var ym = r.s.match(/(\d+(?:\.\d+)?) (?:years?|yrs?|saal)/), mm = r.s.match(/(\d+) (?:months?|mahine)/);
    var v;
    if (mm) v = (ym ? Number(ym[1]) : 0) + Number(mm[1]) / 12;
    else if (ym) v = Number(ym[1]);
    else v = r.list[0];
    v = Math.round(v * 10) / 10;
    return v >= 0 && v <= 50 ? v : null;
  }

  /* CTC in lakhs per annum: { value: "12" } | { declined: true } | null. */
  // GENIE-RULES-START
var FOUL_SUB = ['fuck','fuk','fck','shit','bitch','bastard','asshole','dickhead','cunt','pussy','whore','slut','wanker','twat','nigg','retard','madarchod','behenchod','bhenchod','chutiya','chutia','gandu','bhosd','lavda','lauda','harami','randi','thevidiya','thevdiya','sunni','pundai','punda','otha','ommala','koothi','gotha','bokka','lanja','nayala','mayiru','myre','dengey','dengu'];
var FOUL_WORD = ['ass','arse','piss','crap','damn','hell','dick','cock','sex','sexy','porn','boob','boobs','penis','vagina','cum','anal','rape','nazi','hitler','pimp','idiot','stupid','dumb','fool','moron','loser','bsdk','mc','bc','mf','wtf','stfu','kutta','kutti','kamina','kamini','lund','loda','lode','gaand','gand','saala','sala','saale','chut','bkl','bhenchod','tatti','poda','podi','naye','pannada'];
var JUNK_ANY = ['test','testing','tester','dummy','fake','demo','sample','anonymous','nobody','somebody','someone','something','anything','nothing','none','null','nil','undefined','unknown','noname','asdf','qwerty','blah','lorem','ipsum','genie','robot','chatgpt','claude','gemini','whatever','myself','yourself','xyz','abc','abcd','idk','nonsense','random','temp'];
var JUNK_FULL = ['na','nan','n a','no','yes','ok','okay','hi','hey','hello','name','user','admin','me','you','i','no name','not telling','dont know','do not know','who cares','your mom','your dad','guess','bot'];
var KEYBOARD = /(asdf|sdfg|dfgh|fghj|ghjk|hjkl|qwer|wert|erty|rtyu|tyui|yuio|uiop|zxcv|xcvb|cvbn|vbnm|lkjh|kjhg|jhgf|hgfd|gfds|poiu|oiuy|iuyt|uytr|ytre|trew|rewq|mnbv|nbvc|bvcx|vcxz)/;
function squash(w) { return w.replace(/(.)\1+/g, '$1'); }
function foulIn(text) {
  var low = String(text || '').toLowerCase();
  var words = low.split(/[^\p{L}\p{M}]+/u).filter(Boolean);
  var all = low.replace(/[^a-z]/g, '');
  for (var i = 0; i < words.length; i++) {
    var w = words[i], q = squash(w);
    if (FOUL_WORD.indexOf(w) !== -1 || FOUL_WORD.indexOf(q) !== -1) return true;
    for (var j = 0; j < FOUL_SUB.length; j++) {
      if (w.indexOf(FOUL_SUB[j]) !== -1 || q.indexOf(FOUL_SUB[j]) !== -1) return true;
    }
  }
  var sq = squash(all);
  for (var k = 0; k < FOUL_SUB.length; k++) {
    if (FOUL_SUB[k].length >= 4 && (all.indexOf(FOUL_SUB[k]) !== -1 || sq.indexOf(FOUL_SUB[k]) !== -1)) return true;
  }
  return false;
}
function checkName(raw) {
  var s = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!s) return { ok: false, reason: 'empty' };
  if (s.length > 40) return { ok: false, reason: 'long' };
  if (/[0-9@_#$%^&*=+<>\/\\|~!?,;:"()\[\]{}]/.test(s)) return { ok: false, reason: 'symbols' };
  var letters = s.replace(/[^\p{L}\p{M}]/gu, '');
  if (letters.length < 2) return { ok: false, reason: 'short' };
  var low = s.toLowerCase();
  var words = low.split(/[ .'-]+/).filter(Boolean);
  if (words.length > 5) return { ok: false, reason: 'long' };
  if (JUNK_FULL.indexOf(low.replace(/\./g, '')) !== -1) return { ok: false, reason: 'junk' };
  if (foulIn(s)) return { ok: false, reason: 'rude' };
  var real = 0;
  for (var i = 0; i < words.length; i++) {
    var w = words[i];
    if (JUNK_ANY.indexOf(w) !== -1) return { ok: false, reason: 'junk' };
    if (w.replace(/[^\p{L}]/gu, '').length >= 2) real++;
    if (/^[a-z]+$/.test(w)) {
      if (/(.)\1\1/.test(w)) return { ok: false, reason: 'junk' };
      if (KEYBOARD.test(w)) return { ok: false, reason: 'junk' };
      if (/^(.{3})\1+$/.test(w) || (w.length >= 5 && /^(lo|ha|he|hi|ho|ja|la|ra|ab|na|ba)\1+.?$/.test(w))) return { ok: false, reason: 'junk' };
      if (w.length >= 2 && !/[aeiouy]/.test(w) && ['ng','md','sk','mk'].indexOf(w) === -1) return { ok: false, reason: 'junk' };
      if (/[^aeiouy]{5,}/.test(w)) return { ok: false, reason: 'junk' };
      if (w.length >= 5 && (w.match(/[aeiouy]/g) || []).length / w.length < 0.2) return { ok: false, reason: 'junk' };
      if (w.length > 22) return { ok: false, reason: 'junk' };
    }
  }
  if (!real) return { ok: false, reason: 'short' };
  return { ok: true };
}
var NOT_AMOUNT = /%|\bper ?cent\b|\bhike\b|\bincrement\b|\bincrease\b|\braise\b|\bhigher\b|\bmore than\b|\bless than\b|\bnegotiable\b|\bdepends\b|\bmarket\b/;
function ctc(raw) {
  if (DECLINE.test(String(raw || ''))) return { declined: true, value: 'Prefer not to say' };
  var t = String(raw || '').toLowerCase();
  if (NOT_AMOUNT.test(t) || foulIn(t) || KEYBOARD.test(t.replace(/[^a-z]/g, ''))) return null;
  var r = numbersIn(raw);
  if (!r.list.length) return null;
  var cr = r.s.match(/(\d+(?:\.\d+)?) (?:crores?|cr)\b/);
  var v = cr ? Number(cr[1]) * 100 : r.list[0];
  if (v >= 100000) v = v / 100000;
  v = Math.round(v * 100) / 100;
  return v > 0 && v <= 500 ? { value: String(v) } : null;
}
// GENIE-RULES-END
  /* "My name is X" and "Mera naam X hai" become X. Returns '' when nothing name-like is left. */
  function name(raw) {
    var v = String(raw || '').replace(/\s+/g, ' ').trim();
    v = v.replace(/^(?:(?:hi|hello|hey|namaste|yes|sure)\b[,!. ]*)+/i, '')
      .replace(/^(?:my (?:full )?name is|my name's|i am|i'm|this is|it is|it's|you can call me|please call me|call me|mera naam|main)\s+/i, '')
      .replace(/\s+(?:hai|hu|hoon|here|please)\s*[.!]*$/i, '').replace(/[.!?,;:]+$/, '');
    v = v.replace(/[^\p{L}\p{M} .'-]+/gu, ' ').replace(/\s+/g, ' ').trim();
    return v.slice(0, 80);
  }
  function first(full) {
    var w = String(full || '').replace(/\./g, ' ').trim().split(/\s+/).filter(Boolean);
    return w.filter(function (x) { return x.length > 1; })[0] || w[0] || '';
  }
  /* What the genie says aloud: at most three words and 30 characters (the server accepts no more). */
  function callName(raw) { return name(raw).split(' ').slice(0, 3).join(' ').slice(0, 30).trim(); }

  /* ---------- a spoken or typed role, compared with the role list. It suggests; only a tap selects. ---------- */
  function roleWords(t) {
    return String(t || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(' ').filter(function (w, i, a) {
      return w.length > 1 && a.indexOf(w) === i && !/^(the|an|role|job|for|wala|wali|with|and|of|in|to|am|applying)$/.test(w);
    });
  }
  function near(a, b) {                       /* the same word, or one letter apart in a longer word */
    if (a === b) return true;
    if (a.length < 5 || Math.abs(a.length - b.length) > 1) return false;
    var i = 0, j = 0, miss = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++miss > 1) return false;
      if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
    }
    return true;
  }
  /* Up to three titles that sound like what was said. A word shared by many titles counts for less. */
  function matchRoles(said, titles) {
    var heard = roleWords(said), uses = {};
    heard = heard.concat(heard.slice(1).map(function (w, i) { return heard[i] + w; }));   /* "sail point" is "sailpoint" */
    titles.forEach(function (t) { roleWords(t).forEach(function (w) { uses[w] = (uses[w] || 0) + 1; }); });
    var scored = titles.map(function (t) {
      return { t: t, s: roleWords(t).reduce(function (sum, w) { return sum + (heard.some(function (h) { return near(h, w); }) ? 1 / uses[w] : 0); }, 0) };
    }).sort(function (a, b) { return b.s - a.s; });
    var best = scored.length ? scored[0].s : 0;
    return best < 0.45 ? [] : scored.filter(function (x) { return x.s >= best * 0.75; }).slice(0, 3).map(function (x) { return x.t; });
  }
  function noneOfThese(said) { return /\bnone\b|general profile|keep my profile|kuch bhi nah?i/i.test(String(said || '')); }
  function yesNo(said) {
    var s = String(said || '');
    if (/\b(no|nope|change|nahi|nahin|different|another)\b/i.test(s)) return 'no';
    return /\b(yes|yeah|yep|correct|right|haan|ha|sure)\b/i.test(s) ? 'yes' : '';
  }

  return { checkName: checkName, years: years, ctc: ctc, name: name, first: first, callName: callName, matchRoles: matchRoles, noneOfThese: noneOfThese, yesNo: yesNo };
}));
