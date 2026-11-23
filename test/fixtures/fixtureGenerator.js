const fs = require("fs");
const path = require("path");

/**
 * Builds an uncompressed ZIP buffer from an array of file entries.
 * entry: { name: string, content: string | Buffer }
 */
function makeZip(files) {
  const localHeaders = [];
  const cdHeaders = [];
  let offset = 0;

  for (const f of files) {
    const nameBuf = Buffer.from(f.name, "utf8");
    const dataBuf = Buffer.isBuffer(f.content) ? f.content : Buffer.from(f.content, "utf8");
    const size = dataBuf.length;

    // Local file header (30 bytes + name)
    const lh = Buffer.alloc(30 + nameBuf.length);
    lh.writeUInt32LE(0x04034b50, 0); // Signature
    lh.writeUInt16LE(20, 4); // Version needed
    lh.writeUInt16LE(0, 6); // General purpose bit flag
    lh.writeUInt16LE(0, 8); // Compression method: 0 = Store
    lh.writeUInt16LE(0, 10); // Last mod file time
    lh.writeUInt16LE(0, 12); // Last mod file date
    lh.writeUInt32LE(0, 14); // CRC-32 (0 is acceptable for simple stored entries)
    lh.writeUInt32LE(size, 18); // Compressed size
    lh.writeUInt32LE(size, 22); // Uncompressed size
    lh.writeUInt16LE(nameBuf.length, 26); // File name length
    lh.writeUInt16LE(0, 28); // Extra field length
    nameBuf.copy(lh, 30);

    // Central directory file header (46 bytes + name)
    const cdh = Buffer.alloc(46 + nameBuf.length);
    cdh.writeUInt32LE(0x02014b50, 0); // Signature
    cdh.writeUInt16LE(20, 4); // Version made by
    cdh.writeUInt16LE(20, 6); // Version needed
    cdh.writeUInt16LE(0, 8); // Flags
    cdh.writeUInt16LE(0, 10); // Compression method
    cdh.writeUInt16LE(0, 12); // Last mod time
    cdh.writeUInt16LE(0, 14); // Last mod date
    cdh.writeUInt32LE(0, 16); // CRC-32
    cdh.writeUInt32LE(size, 20); // Compressed size
    cdh.writeUInt32LE(size, 24); // Uncompressed size
    cdh.writeUInt16LE(nameBuf.length, 28); // File name length
    cdh.writeUInt16LE(0, 30); // Extra field length
    cdh.writeUInt16LE(0, 32); // File comment length
    cdh.writeUInt16LE(0, 34); // Disk number start
    cdh.writeUInt16LE(0, 36); // Internal file attributes
    cdh.writeUInt32LE(0, 38); // External file attributes
    cdh.writeUInt32LE(offset, 42); // Relative offset of local header
    nameBuf.copy(cdh, 46);

    localHeaders.push(lh, dataBuf);
    cdHeaders.push(cdh);
    offset += lh.length + dataBuf.length;
  }

  const cdOffset = offset;
  const cdBuf = Buffer.concat(cdHeaders);
  const cdSize = cdBuf.length;

  // End of central directory record (22 bytes)
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // Signature
  eocd.writeUInt16LE(0, 4); // Number of this disk
  eocd.writeUInt16LE(0, 6); // Disk with start of CD
  eocd.writeUInt16LE(files.length, 8); // Entries on this disk
  eocd.writeUInt16LE(files.length, 10); // Total entries
  eocd.writeUInt32LE(cdSize, 12); // Size of central directory
  eocd.writeUInt32LE(cdOffset, 16); // Offset of start of central directory
  eocd.writeUInt16LE(0, 20); // Comment length

  return Buffer.concat([...localHeaders, cdBuf, eocd]);
}

/**
 * Creates a valid PDF with > 200 characters and > 100 characters per page.
 */
function createNormalPdf() {
  const line1 = "Senior Full Stack Software Engineer with extensive experience in Node.js, distributed databases, cloud architecture, performance optimization.";
  const line2 = "Proven track record of designing high-throughput REST APIs, implementing microservices, scaling web platforms, and mentoring junior engineers.";
  const content = `BT /F1 12 Tf 50 700 Td (${line1}) Tj T* (${line2}) Tj ET`;
  const streamLen = Buffer.byteLength(content);
  return Buffer.from(
    "%PDF-1.4\n" +
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n" +
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n" +
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >> endobj\n" +
    "4 0 obj << /Length " + streamLen + " >> stream\n" +
    content + "\n" +
    "endstream\nendobj\n" +
    "xref\n0 5\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \n0000000115 00000 n \n0000000214 00000 n \n" +
    "trailer << /Size 5 /Root 1 0 R >>\nstartxref\n320\n%%EOF"
  );
}

/**
 * Creates a valid PDF with 0 characters of text (simulating a scanned image PDF).
 */
function createScannedPdf() {
  const content = "q 100 0 0 100 50 700 cm /Im1 Do Q";
  const streamLen = Buffer.byteLength(content);
  return Buffer.from(
    "%PDF-1.4\n" +
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n" +
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n" +
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >> endobj\n" +
    "4 0 obj << /Length " + streamLen + " >> stream\n" +
    content + "\n" +
    "endstream\nendobj\n" +
    "xref\n0 5\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \n0000000115 00000 n \n0000000214 00000 n \n" +
    "trailer << /Size 5 /Root 1 0 R >>\nstartxref\n320\n%%EOF"
  );
}

/**
 * Creates an encrypted / password-protected PDF.
 */
function createEncryptedPdf() {
  return Buffer.from(
    "%PDF-1.4\n" +
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n" +
    "2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\n" +
    "3 0 obj << /Filter /Standard /V 1 /R 2 /O (12345678901234567890123456789012) /U (12345678901234567890123456789012) /P -44 >> endobj\n" +
    "trailer << /Size 4 /Root 1 0 R /Encrypt 3 0 R /ID [<12345678901234567890123456789012> <12345678901234567890123456789012>] >>\n" +
    "startxref\n180\n%%EOF"
  );
}

/**
 * Creates a valid DOCX archive.
 */
function createNormalDocx() {
  return makeZip([
    {
      name: "[Content_Types].xml",
      content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    },
    {
      name: "_rels/.rels",
      content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    },
    {
      name: "word/document.xml",
      content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Lead Full Stack Engineer with proven track record in Node.js and TypeScript.</w:t></w:r></w:p></w:body></w:document>',
    },
  ]);
}

/**
 * Creates a corrupted DOCX file (starts with PK header but has truncated/invalid bytes).
 */
function createCorruptDocx() {
  return Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0xff, 0xff, 0xaa, 0xbb]);
}

/**
 * Creates a DOCX file that exceeds the 500 entry limit (triggers zip bomb safety check).
 */
function createZipBombDocx() {
  const files = [];
  for (let i = 0; i < 505; i++) {
    files.push({
      name: `word/file_${i}.xml`,
      content: `<root>${i}</root>`,
    });
  }
  return makeZip(files);
}

/**
 * Creates an RTF document.
 */
function createRtf() {
  return Buffer.from("{\\rtf1\\ansi\\deff0 {\\fonttbl{\\f0 Courier;}}\\f0\\fs24 Candidate resume text in RTF format.}");
}

/**
 * Creates a valid PDF with a Link annotation (/Annots with /URI action)
 * where the visible text says only "LinkedIn".
 */
function createPdfWithLinkAnnotation(url = "https://www.linkedin.com/in/suraj-sharma") {
  const line1 = "Senior Full Stack Software Engineer with extensive experience in Node.js, distributed databases, cloud architecture, performance optimization.";
  const line2 = "Proven track record of designing high-throughput REST APIs, implementing microservices, scaling web platforms, and mentoring junior engineers.";
  const line3 = "LinkedIn";
  const content = `BT /F1 12 Tf 50 700 Td (${line1}) Tj T* (${line2}) Tj T* (${line3}) Tj ET`;
  const streamLen = Buffer.byteLength(content);

  const header = "%PDF-1.4\n";
  const obj1 = "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n";
  const obj2 = "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n";
  const obj3 = "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Annots [5 0 R] >> endobj\n";
  const obj4 = `4 0 obj << /Length ${streamLen} >> stream\n${content}\nendstream\nendobj\n`;
  const obj5 = `5 0 obj << /Type /Annot /Subtype /Link /Rect [50 680 150 720] /A << /Type /Action /S /URI /URI (${url}) >> >> endobj\n`;

  const off1 = header.length;
  const off2 = off1 + obj1.length;
  const off3 = off2 + obj2.length;
  const off4 = off3 + obj3.length;
  const off5 = off4 + obj4.length;
  const xrefOff = off5 + obj5.length;

  const pad10 = (n) => String(n).padStart(10, "0");
  const xref =
    "xref\n0 6\n" +
    "0000000000 65535 f \n" +
    `${pad10(off1)} 00000 n \n` +
    `${pad10(off2)} 00000 n \n` +
    `${pad10(off3)} 00000 n \n` +
    `${pad10(off4)} 00000 n \n` +
    `${pad10(off5)} 00000 n \n` +
    `trailer << /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOff}\n%%EOF`;

  return Buffer.from(header + obj1 + obj2 + obj3 + obj4 + obj5 + xref);
}

/**
 * Creates a valid DOCX with a hyperlink whose visible text is "Portfolio".
 */
function createDocxWithHyperlink(url = "https://portfolio.example.com/mywork") {
  return makeZip([
    {
      name: "[Content_Types].xml",
      content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    },
    {
      name: "_rels/.rels",
      content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    },
    {
      name: "word/_rels/document.xml.rels",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${url}" TargetMode="External"/></Relationships>`,
    },
    {
      name: "word/document.xml",
      content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body><w:p><w:hyperlink r:id="rId2"><w:r><w:t>Portfolio</w:t></w:r></w:hyperlink></w:p></w:body></w:document>',
    },
  ]);
}

/**
 * Creates a dummy .doc binary.
 */
function createMockDoc() {
  return Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00, 0x00, 0x00]);
}

module.exports = {
  createNormalPdf,
  createScannedPdf,
  createEncryptedPdf,
  createPdfWithLinkAnnotation,
  createNormalDocx,
  createCorruptDocx,
  createZipBombDocx,
  createDocxWithHyperlink,
  createRtf,
  createMockDoc,
  makeZip,
};
