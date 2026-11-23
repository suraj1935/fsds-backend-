#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const { ExtractorQueue } = require("../server/talent/extraction/extractorQueue");
const { extractLinks } = require("../server/talent/extraction/linkExtractor");

const SUPPORTED_EXTS = new Set([".pdf", ".docx", ".doc", ".rtf"]);

function detectFormatFromExt(ext) {
  switch (ext) {
    case ".pdf": return "pdf";
    case ".docx": return "docx";
    case ".doc": return "doc";
    case ".rtf": return "rtf";
    default: return "unknown";
  }
}

async function runTryExtract(targetFolder, { logger = console } = {}) {
  if (!targetFolder || !fs.existsSync(targetFolder) || !fs.statSync(targetFolder).isDirectory()) {
    logger.error(`Error: target directory "${targetFolder}" does not exist.`);
    return { ok: false, total: 0 };
  }

  const entries = fs.readdirSync(targetFolder);
  const sampleFiles = entries
    .filter((file) => SUPPORTED_EXTS.has(path.extname(file).toLowerCase()))
    .map((file) => path.join(targetFolder, file));

  if (sampleFiles.length === 0) {
    logger.log(`No supported resume files (.pdf, .docx, .doc, .rtf) found in "${targetFolder}".`);
    return { ok: true, total: 0, results: [] };
  }

  logger.log(`Found ${sampleFiles.length} resume file(s) in "${targetFolder}". Running extraction (DB-free)...`);
  logger.log("--------------------------------------------------------------------------------");

  const queue = new ExtractorQueue({ concurrency: 1 });
  const results = [];
  let fileIndex = 1;

  for (const filePath of sampleFiles) {
    const ext = path.extname(filePath).toLowerCase();
    const detectedFormat = detectFormatFromExt(ext);

    let mimeType = "application/octet-stream";
    if (ext === ".pdf") mimeType = "application/pdf";
    else if (ext === ".docx") mimeType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    else if (ext === ".doc") mimeType = "application/msword";
    else if (ext === ".rtf") mimeType = "application/rtf";

    if (ext === ".rtf") {
      const record = {
        number: fileIndex,
        ext,
        format: detectedFormat,
        pages: 1,
        chars: 0,
        status: "Review Required",
        reason: "needs manual conversion",
        links: 0,
      };
      results.push(record);
      logger.log(`[#${fileIndex}] ext: ${ext.padEnd(5)} | format: ${detectedFormat.padEnd(4)} | pages:  1 | chars:      0 | status: Review Required (reason: needs manual conversion) | links: 0`);
      fileIndex++;
      continue;
    }

    try {
      const outcome = await queue.runTask({
        filePath,
        mimeType,
        originalName: path.basename(filePath),
      });

      const text = outcome.text || "";
      const pageCount = outcome.pageCount || (detectedFormat === "pdf" ? 0 : 1);
      const charCount = text.length;
      const status = outcome.status || "Failed";
      const reason = outcome.reason || "-";

      // Count clean links from text and any annotations
      const rawLinks = outcome.rawLinks || [];
      const links = extractLinks({ text, rawLinks });
      const linkCount = links.length;

      const record = {
        number: fileIndex,
        ext,
        format: detectedFormat,
        pages: pageCount,
        chars: charCount,
        status,
        reason,
        links: linkCount,
      };
      results.push(record);

      // Print anonymized summary line (NEVER file name, NEVER text)
      logger.log(`[#${fileIndex}] ext: ${ext.padEnd(5)} | format: ${detectedFormat.padEnd(4)} | pages: ${String(pageCount).padStart(2)} | chars: ${String(charCount).padStart(6)} | status: ${status.padEnd(15)} (reason: ${reason}) | links: ${linkCount}`);
    } catch (err) {
      logger.log(`[#${fileIndex}] ext: ${ext.padEnd(5)} | format: ${detectedFormat.padEnd(4)} | status: Failed          (reason: execution_error) | links: 0`);
      results.push({
        number: fileIndex,
        ext,
        format: detectedFormat,
        pages: 0,
        chars: 0,
        status: "Failed",
        reason: "execution_error",
        links: 0,
      });
    }

    fileIndex++;
  }

  logger.log("--------------------------------------------------------------------------------");
  logger.log(`Done. Processed ${results.length} files without database access.`);
  return { ok: true, total: results.length, results };
}

if (require.main === module) {
  const folder = process.argv[2];
  if (!folder) {
    console.error("Usage: node scripts/talent-try-extract.js <folder>");
    process.exit(1);
  }
  runTryExtract(folder)
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("Execution error:", err.message);
      process.exit(1);
    });
}

module.exports = {
  runTryExtract,
};
