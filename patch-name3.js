const fs = require('fs');
const F2 = 'site/genie-profile.js', F3 = 'site/genie-profile-lines.json';
let b = fs.readFileSync(F2, 'utf8'), lines = JSON.parse(fs.readFileSync(F3, 'utf8'));
const o1 = "if (st === 'name') { var nm = P.name(v); if (!P.checkName(nm).ok) { if (!S.retried) return retry('R-NAME'); nm = ''; } S.full = nm; if (nm) fill('name', nm); }";
const n1 = "if (st === 'name') { var nm = P.name(v); if (!P.checkName(nm).ok) { S.nameTries = (S.nameTries || 0) + 1; if (S.nameTries < 3) return retry('R-NAME'); nm = ''; S.nameSkipped = true; } S.full = nm; if (nm) fill('name', nm); }";
const o2 = "var n = who(), t = (!n && lines[id + '-N']) || lines[id] || '';";
const n2 = "var n = who(), t = (!n && S.nameSkipped && lines[id + '-S']) || (!n && lines[id + '-N']) || lines[id] || '';";
if (b.indexOf(o1) < 0) { console.error('STOPPED: name handler not in the expected form'); process.exit(1); }
if (b.indexOf(o2) < 0) { console.error('STOPPED: lineText line not found'); process.exit(1); }
lines['G-3-S'] = 'No problem, I will leave your name blank. You can type it in the form below.';
for (const f of [F2, F3]) if (!fs.existsSync(f + '.bak4dec4')) fs.copyFileSync(f, f + '.bak4dec4');
fs.writeFileSync(F2, b.replace(o1, n1).replace(o2, n2));
fs.writeFileSync(F3, JSON.stringify(lines, null, 2) + '\n');
console.log('Done. Name now gets 3 tries, then a clear name-left-blank line. Backups end in .bak4dec4');
