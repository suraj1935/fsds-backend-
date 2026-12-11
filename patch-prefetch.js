const fs = require('fs'); const F = 'site/genie-profile.js';
let b = fs.readFileSync(F, 'utf8');
const o1 = "S.full = nm; if (nm) fill('name', nm); }";
const n1 = "S.full = nm; if (nm) { fill('name', nm); prefetch(['G-3', roleSel.value ? 'G-3R-confirm' : 'G-3R']); } }";
const o2 = "S.call = P.checkName(cn).ok ? cn : ''; }";
const n2 = "S.call = P.checkName(cn).ok ? cn : ''; if (S.call) prefetch(['G-3', roleSel.value ? 'G-3R-confirm' : 'G-3R']); }";
if (b.indexOf(o1) < 0 || b.indexOf(o2) < 0) { console.error('STOPPED: expected lines not found, nothing changed'); process.exit(1); }
if (!fs.existsSync(F + '.bak4dec5')) fs.copyFileSync(F, F + '.bak4dec5');
fs.writeFileSync(F, b.replace(o1, n1).replace(o2, n2));
console.log('Done. Backup: ' + F + '.bak4dec5');
