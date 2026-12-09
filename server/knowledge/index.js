// Finds the passages that best match a question, from the .md / .txt files in data/knowledge.
// It runs on this server with no AI call and no cost (BM25 keyword ranking).
// Swap this file for a vector database later: keep the same two things, `enabled` and `search(question, k)`.
const fs = require("fs");
const path = require("path");

const STOP = new Set(("a an and are as at be by can do does for from has have how i in is it its me my of on or our so that the their " +
  "this to us was we what when where which who why will with you your please tell about any there than then them they").split(" "));

function tokens(s) {
  return (String(s).toLowerCase().match(/[a-z0-9][a-z0-9+#.]*[a-z0-9+#]|[a-z0-9]/g) || [])
    .map((t) => t.replace(/\.+$/, ""))
    .map((t) => (t.length > 3 && t.endsWith("s") && !t.endsWith("ss") ? t.slice(0, -1) : t))
    .filter((t) => t && !STOP.has(t));
}

function parseFile(text, file) {
  let title = path.basename(file, path.extname(file)).replace(/[-_]+/g, " ");
  let url = "";
  let body = text.replace(/\r\n/g, "\n");
  const sep = body.indexOf("\n---\n");
  if (sep > -1 && sep < 400) {
    const head = body.slice(0, sep);
    body = body.slice(sep + 5);
    for (const line of head.split("\n")) {
      const m = /^(title|url):\s*(.+)$/i.exec(line.trim());
      if (m && m[1].toLowerCase() === "title") title = m[2].trim().slice(0, 120);
      if (m && m[1].toLowerCase() === "url" && /^https?:\/\//i.test(m[2].trim())) url = m[2].trim();
    }
  }
  return { title, url, body };
}

// Split into passages of up to about 700 characters, keeping the nearest heading with each.
function chunk(body, title) {
  const out = [];
  let heading = title, buf = "";
  const flush = () => { const t = buf.trim(); if (t) out.push({ heading, text: t }); buf = ""; };
  for (const block of body.split(/\n\s*\n/)) {
    const b = block.trim();
    if (!b) continue;
    const h = /^#{1,4}\s+(.+)$/m.exec(b);
    if (h && b.startsWith("#")) { flush(); heading = h[1].trim(); const rest = b.replace(/^#{1,4}\s+.+\n?/, "").trim(); if (rest) buf = rest; continue; }
    if (buf && (buf.length + b.length) > 700) flush();
    buf += (buf ? "\n\n" : "") + b;
  }
  flush();
  return out;
}

function createKnowledge({ dir }) {
  const docs = [];
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => /\.(md|txt)$/i.test(f) && !/^readme\.md$/i.test(f)); } catch { /* folder missing: knowledge is off */ }
  for (const f of files.sort()) {
    try {
      const { title, url, body } = parseFile(fs.readFileSync(path.join(dir, f), "utf8"), f);
      for (const c of chunk(body, title)) {
        const toks = tokens(c.heading + " " + c.text);
        if (toks.length) docs.push({ title, url, heading: c.heading, text: c.text, toks, tf: toks.reduce((m, t) => m.set(t, (m.get(t) || 0) + 1), new Map()) });
      }
    } catch (e) { console.warn("[knowledge] skipped", f + ":", e.message); }
  }

  const N = docs.length;
  const avg = N ? docs.reduce((s, d) => s + d.toks.length, 0) / N : 0;
  const df = new Map();
  docs.forEach((d) => d.tf.forEach((_, t) => df.set(t, (df.get(t) || 0) + 1)));
  const idf = (t) => Math.log(1 + (N - (df.get(t) || 0) + 0.5) / ((df.get(t) || 0) + 0.5));

  return {
    enabled: N > 0,
    size: N,
    // Returns up to k passages: { title, url, heading, text, score, coverage }.
    // coverage is the share of the question's words found in the passage (0 to 1).
    search(question, k = 3) {
      if (!N) return [];
      const q = [...new Set(tokens(question))];
      if (!q.length) return [];
      const k1 = 1.5, b = 0.75;
      return docs.map((d) => {
        let score = 0, hit = 0;
        for (const t of q) {
          const f = d.tf.get(t) || 0;
          if (!f) continue;
          hit++;
          score += idf(t) * ((f * (k1 + 1)) / (f + k1 * (1 - b + b * (d.toks.length / avg))));
        }
        return { title: d.title, url: d.url, heading: d.heading, text: d.text, score, coverage: hit / q.length };
      }).filter((r) => r.score > 0).sort((a, b2) => b2.score - a.score).slice(0, k);
    },
  };
}

module.exports = { createKnowledge, tokens };
