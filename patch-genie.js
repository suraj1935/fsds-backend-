const fs = require('fs');
const F1 = 'site/genie-parse.js', F2 = 'site/genie-profile.js', F3 = 'site/genie-profile-lines.json';
let a = fs.readFileSync(F1, 'utf8'), b = fs.readFileSync(F2, 'utf8'), lines = JSON.parse(fs.readFileSync(F3, 'utf8'));
const NEW = String.raw`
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
`;
function fail(m) { console.error('STOPPED, nothing written: ' + m); process.exit(1); }
const reMark = /\/\/ GENIE-RULES-START[\s\S]*?\/\/ GENIE-RULES-END\s*\n/;
const reEarly = /var BAD_WORDS[\s\S]*?function ctc\(raw\) \{[\s\S]*?\n\s*\}\s*\n/;
const reOrig = /function ctc\(raw\) \{[\s\S]*?\n\s*\}\s*\n/;
const block = NEW.trim() + '\n';
if (reMark.test(a)) a = a.replace(reMark, () => block);
else if (a.indexOf('function checkName(') >= 0 && reEarly.test(a)) a = a.replace(reEarly, () => block);
else if (reOrig.test(a)) a = a.replace(reOrig, () => block);
else fail('ctc() not found in ' + F1);
if (a.indexOf('checkName: checkName') < 0) {
  if (a.indexOf('return { years: years,') < 0) fail('export line not found in ' + F1);
  a = a.replace('return { years: years,', 'return { checkName: checkName, years: years,');
}
if (b.indexOf("retry('R-NAME')") < 0) {
  const oldName = "if (st === 'name') { S.full = P.name(v); fill('name', S.full); }";
  const oldCall = "else if (st === 'call') { S.call = P.callName(v); }";
  if (b.indexOf(oldName) < 0) fail('name handler not found in ' + F2);
  if (b.indexOf(oldCall) < 0) fail('call handler not found in ' + F2);
  b = b.replace(oldName, "if (st === 'name') { var nm = P.name(v); if (!P.checkName(nm).ok) { if (!S.retried) return retry('R-NAME'); nm = ''; } S.full = nm; if (nm) fill('name', nm); }");
  b = b.replace(oldCall, "else if (st === 'call') { var cn = P.callName(v); S.call = P.checkName(cn).ok ? cn : ''; }");
}
const NAME_LINE = 'Sorry, I need your real name, just the name please.';
const CTC_LINE = "Please tell me the number only, like 12 lakhs per annum. A percentage won't work for me.";
if (!('R-CTC' in lines)) fail('R-CTC not found in ' + F3);
const sample = lines['R-CTC'];
if (typeof sample === 'string') lines['R-CTC'] = CTC_LINE;
else if (sample && typeof sample === 'object' && 'text' in sample) sample.text = CTC_LINE;
else fail('unknown shape for R-CTC in ' + F3);
lines['R-NAME'] = typeof sample === 'string' ? NAME_LINE : Object.assign({}, lines['R-CTC'], { text: NAME_LINE });
for (const f of [F1, F2, F3]) if (!fs.existsSync(f + '.bak4dec2')) fs.copyFileSync(f, f + '.bak4dec2');
fs.writeFileSync(F1, a); fs.writeFileSync(F2, b); fs.writeFileSync(F3, JSON.stringify(lines, null, 2) + '\n');
console.log('Patched 3 files. Backups end in .bak4dec2 (original versions kept)');
