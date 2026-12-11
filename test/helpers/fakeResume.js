// A tiny one-page PDF with the given lines of text. Fake content only.
function pdf(lines) {
  const esc = (s) => String(s).replace(/[\\()]/g, "\\$&");
  const stream = "BT /F1 10 Tf 40 800 Td 12 TL\n" + lines.map((l) => `(${esc(l)}) Tj T*`).join("\n") + "\nET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ];
  let out = "%PDF-1.4\n";
  const at = objects.map((o, i) => { const n = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return n; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + at.map((n) => String(n).padStart(10, "0") + " 00000 n \n").join("");
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, "latin1");
}

const filler = Array(20).fill("Delivered work for clients and improved processes with the team over many releases.");
// strong: names every asked skill. weak: names none and states no years.
const strongResume = () => pdf(["Test Person  test.person@example.com  9000000000", "Skills: Python, SQL, Machine Learning, NLP, Data Science", "Experience: 6 years of experience in Python.", ...filler, "Projects: sample", "Education: sample"]);
const weakResume = () => pdf(["Test Person  test.person@example.com  9000000000", "Skills: cooking, gardening", ...filler, "Projects: sample", "Education: sample"]);

module.exports = { pdf, strongResume, weakResume };
