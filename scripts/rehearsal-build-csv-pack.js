#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { makeZip } = require("../test/fixtures/fixtureGenerator");
const { parseResumeSections, extractCandidateProfile } = require("../server/talent/extraction/profileExtractor");
const { getDefaultTaxonomy } = require("../server/talent/extraction/processResumeProfile");
const { buildKnownTermsSet, extractSkillSectionTokens } = require("./talent-skill-gaps");

function createPrng(seed = 42) {
  let s = (seed >>> 0) || 1;
  return function nextFloat() {
    let t = (s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function parseCsv(content) {
  const records = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < content.length; i++) {
    const c = content[i];
    if (c === '"') {
      if (inQuotes && content[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (c === "," && !inQuotes) {
      row.push(field);
      field = "";
    } else if ((c === "\r" || c === "\n") && !inQuotes) {
      if (c === "\r" && content[i + 1] === "\n") {
        i++;
      }
      row.push(field);
      field = "";
      if (row.length > 1) {
        records.push(row);
      }
      row = [];
    } else {
      field += c;
    }
  }
  if (field || row.length > 0) {
    row.push(field);
    if (row.length > 1) records.push(row);
  }
  return records;
}

function formatResumeText(rawText) {
  return rawText
    .replace(
      /[ \t]{2,}(Skills|Highlights|Technical Skills|Core Competencies|Experience|Work Experience|Education|Certifications|Summary|Professional Summary)[ \t]{2,}/gi,
      "\n\n$1\n\n"
    )
    .replace(/[ \t]{3,}/g, "  ");
}

function scrubResumeText(text, index) {
  const padIndex = String(index).padStart(2, "0");
  const scrubbedEmail = `sample${padIndex}@example.com`;
  const scrubbedPhone = `+9198765432${padIndex}`;

  let scrubbed = formatResumeText(text)
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, scrubbedEmail)
    .replace(/(?:\+?\d{1,3}[\s.-]?)?\(?\d{2,5}\)?[\s.-]?\d{2,5}[\s.-]?\d{3,6}/g, scrubbedPhone)
    .replace(/https?:\/\/[^\s]+/g, "https://example.com/portfolio")
    .replace(/www\.[^\s]+/g, "https://example.com/portfolio");

  const header = `Candidate Sample ${padIndex}\nEmail: ${scrubbedEmail}\nPhone: ${scrubbedPhone}\n\n`;
  return header + scrubbed;
}

function escapePdf(str) {
  return str.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function renderPdf(text) {
  const rawLines = text.split("\n");
  const lines = [];
  for (const l of rawLines) {
    const trimmed = l.trim();
    if (!trimmed) continue;
    for (let i = 0; i < trimmed.length; i += 90) {
      lines.push(trimmed.slice(i, i + 90));
    }
  }

  const streamLines = lines.map((line) => `(${escapePdf(line)}) Tj T*`);
  const content = `BT /F1 10 Tf 50 750 Td 12 TL\n` + streamLines.join("\n") + `\nET`;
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

function escapeXml(str) {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function renderDocx(text) {
  const lines = text.split("\n").filter((l) => l.trim().length > 0);
  const bodyXml = lines
    .map((line) => `<w:p><w:r><w:t>${escapeXml(line)}</w:t></w:r></w:p>`)
    .join("");

  return makeZip([
    {
      name: "[Content_Types].xml",
      content:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    },
    {
      name: "_rels/.rels",
      content:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    },
    {
      name: "word/document.xml",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${bodyXml}</w:body></w:document>`,
    },
  ]);
}

function parseCsvLine(line) {
  const fields = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (c === "," && !inQuotes) {
      fields.push(current);
      current = "";
    } else {
      current += c;
    }
  }
  fields.push(current);
  return fields;
}

function extractLackingSkillsFrom1200(dataset1200Path, knownTerms) {
  if (!fs.existsSync(dataset1200Path)) return [];
  const content = fs.readFileSync(dataset1200Path, "utf8");
  const lines = content.split("\n");
  if (lines.length < 2) return [];
  const header = parseCsvLine(lines[0]);
  const skillsIdx = header.indexOf("Skills");
  if (skillsIdx === -1) return [];

  const missingMap = new Map();
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const cols = parseCsvLine(line);
    const skillsStr = cols[skillsIdx] || "";
    const items = skillsStr.split(",").map((s) => s.trim()).filter(Boolean);
    for (const item of items) {
      if (item.toLowerCase() === "none") continue;
      if (!knownTerms.has(item.toLowerCase())) {
        missingMap.set(item, (missingMap.get(item) || 0) + 1);
      }
    }
  }

  return Array.from(missingMap.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([skill, count]) => ({ skill, count }));
}

async function buildCsvPack(options = {}, { logger = console } = {}) {
  const csvPath =
    options.csvPath || path.join(__dirname, "..", "local-samples", "Resume.csv");
  const dataset1200Path =
    options.dataset1200Path ||
    path.join(__dirname, "..", "local-samples", "resume_dataset_1200.csv");
  const outDir =
    options.outDir ||
    path.join(__dirname, "..", "local-samples", "resume-csv-pack");
  const seed = options.seed !== undefined ? options.seed : 42;

  if (!fs.existsSync(csvPath)) {
    throw new Error(`Resume CSV not found at: ${csvPath}`);
  }

  fs.mkdirSync(outDir, { recursive: true });

  const rawContent = fs.readFileSync(csvPath, "utf8");
  const parsedRows = parseCsv(rawContent);
  // Header is row 0: ID, Resume_str, Resume_html, Category
  const records = [];
  for (let i = 1; i < parsedRows.length; i++) {
    const r = parsedRows[i];
    if (r.length >= 4) {
      records.push({
        id: r[0].trim(),
        text: r[1],
        category: r[3].trim(),
      });
    }
  }

  const categoriesTarget = ["INFORMATION-TECHNOLOGY", "ENGINEERING", "CONSULTANT"];
  const recordsByCat = new Map();
  for (const cat of categoriesTarget) recordsByCat.set(cat, []);

  for (const r of records) {
    if (recordsByCat.has(r.category)) {
      recordsByCat.get(r.category).push(r);
    }
  }

  const rng = createPrng(seed);
  const selectedRecords = [];

  for (const cat of categoriesTarget) {
    const pool = recordsByCat.get(cat);
    pool.sort((a, b) => a.id.localeCompare(b.id)); // Deterministic base sort
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const temp = pool[i];
      pool[i] = pool[j];
      pool[j] = temp;
    }
    const chosen = pool.slice(0, 10);
    selectedRecords.push(...chosen);
  }

  const taxonomy = getDefaultTaxonomy();
  const knownTerms = buildKnownTermsSet(taxonomy);

  let stateYearsCount = 0;
  const skillsPerResume = [];
  const skillGapsWordCounts = new Map();
  const generatedFiles = [];

  for (let idx = 0; idx < selectedRecords.length; idx++) {
    const fileNumber = idx + 1;
    const r = selectedRecords[idx];
    const scrubbed = scrubResumeText(r.text, fileNumber);

    // Profile & Skill Extraction on scrubbed text
    const profile = extractCandidateProfile(scrubbed, taxonomy);
    const skillsCount = profile.skills.length;
    skillsPerResume.push(skillsCount);

    const hasYears =
      (profile.experience && profile.experience.years !== null) ||
      /\b\d{1,2}(?:\+)?\s*(?:years?|yrs?)\b/i.test(scrubbed);
    if (hasYears) {
      stateYearsCount++;
    }

    // Skill gaps analysis on Skills section
    const sections = parseResumeSections(scrubbed);
    const skillsText = sections.Skills || sections.Summary || "";
    const candidateGaps = extractSkillSectionTokens(skillsText, knownTerms);
    for (const token of candidateGaps) {
      skillGapsWordCounts.set(token, (skillGapsWordCounts.get(token) || 0) + 1);
    }

    // Render alternating PDF (even index) and DOCX (odd index)
    const pad = String(fileNumber).padStart(2, "0");
    const isPdf = idx % 2 === 0;
    const fileName = `sample_${pad}.${isPdf ? "pdf" : "docx"}`;
    const filePath = path.join(outDir, fileName);

    if (isPdf) {
      const pdfBuf = renderPdf(scrubbed);
      fs.writeFileSync(filePath, pdfBuf);
    } else {
      const docxBuf = renderDocx(scrubbed);
      fs.writeFileSync(filePath, docxBuf);
    }

    generatedFiles.push({
      fileName,
      filePath,
      format: isPdf ? "pdf" : "docx",
      category: r.category,
      skillsCount,
      hasYears,
    });
  }

  skillsPerResume.sort((a, b) => a - b);
  const minSkills = skillsPerResume[0];
  const maxSkills = skillsPerResume[skillsPerResume.length - 1];
  const mid = Math.floor(skillsPerResume.length / 2);
  const medianSkills =
    skillsPerResume.length % 2 !== 0
      ? skillsPerResume[mid]
      : (skillsPerResume[mid - 1] + skillsPerResume[mid]) / 2;

  const top20Gaps = Array.from(skillGapsWordCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 20)
    .map(([word, count]) => ({ word, count }));

  const lackingFrom1200 = extractLackingSkillsFrom1200(dataset1200Path, knownTerms);

  return {
    totalResumes: selectedRecords.length,
    stateYearsCount,
    skillsStats: {
      min: minSkills,
      median: medianSkills,
      max: maxSkills,
    },
    top20SkillGaps: top20Gaps,
    lackingFrom1200,
    generatedFiles,
  };
}

if (require.main === module) {
  buildCsvPack()
    .then((res) => {
      console.log("=== Resume CSV Pack Build Complete ===");
      console.log(`Total resumes selected: ${res.totalResumes}`);
      console.log(`Resumes stating years explicitly: ${res.stateYearsCount}/${res.totalResumes}`);
      console.log(
        `Skills detected per resume: min=${res.skillsStats.min}, median=${res.skillsStats.median}, max=${res.skillsStats.max}`
      );
      console.log("\nTop 20 most frequent non-taxonomy terms in Skills sections:");
      for (const { word, count } of res.top20SkillGaps) {
        console.log(`  - ${word}: ${count}`);
      }
      console.log(`\nDistinct skill names lacking from 1200 dataset (${res.lackingFrom1200.length} skills):`);
      for (const { skill, count } of res.lackingFrom1200) {
        console.log(`  - ${skill} (${count})`);
      }
    })
    .catch((err) => {
      console.error("Error building CSV pack:", err);
      process.exit(1);
    });
}

module.exports = {
  buildCsvPack,
  scrubResumeText,
  renderPdf,
  renderDocx,
  parseCsv,
};
