const { parentPort } = require("node:worker_threads");
const fs = require("fs");
const path = require("path");
const { getDocumentProxy, extractText } = require("unpdf");
const mammoth = require("mammoth");
const WordExtractor = require("word-extractor");

const { cleanText } = require("./textCleaner");
const { checkDocxZip } = require("./safetyChecks");

if (!parentPort) {
  throw new Error("worker.js must be run as a worker thread.");
}

parentPort.on("message", async (job) => {
  const { id, filePath, mimeType, originalName, mockDocText, simulateHang } = job;

  // Used by unit tests to verify hard timeout termination
  if (simulateHang) {
    return; // Intentionally do not reply, allowing queue timeout to trigger
  }

  try {
    // 1. File existence check
    if (!fs.existsSync(filePath)) {
      parentPort.postMessage({
        id,
        ok: false,
        status: "Failed",
        error: "file_missing",
        errorClass: "Error",
        reason: "File not found on disk",
        text: "",
        rawLinks: [],
        pageCount: 0,
      });
      return;
    }

    const stat = fs.statSync(filePath);
    if (stat.size === 0) {
      parentPort.postMessage({
        id,
        ok: false,
        status: "Failed",
        error: "file_empty",
        errorClass: "Error",
        reason: "File is empty (0 bytes)",
        text: "",
        rawLinks: [],
        pageCount: 0,
      });
      return;
    }

    // Determine format from mimeType or file extension
    const ext = (path.extname(originalName || filePath) || "").toLowerCase();
    const isPdf = mimeType === "application/pdf" || ext === ".pdf";
    const isDocx = mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" || ext === ".docx";
    const isDoc = mimeType === "application/msword" || ext === ".doc";
    const isRtf = mimeType === "application/rtf" || ext === ".rtf";

    // 2. RTF handler
    if (isRtf) {
      parentPort.postMessage({
        id,
        ok: true,
        status: "Review Required",
        reason: "needs manual conversion",
        text: "",
        rawLinks: [],
        pageCount: 1,
      });
      return;
    }

    // 3. PDF extractor
    if (isPdf) {
      const buffer = fs.readFileSync(filePath);
      let pdf = null;
      try {
        pdf = await getDocumentProxy(new Uint8Array(buffer), {
          isEvalSupported: false,
          maxImageSize: 16_777_216,
          useSystemFonts: true,
          verbosity: 0, // A2: Errors only, suppresses warnings in logs
        });
      } catch (err) {
        if (err && (err.name === "PasswordException" || /password/i.test(err.message) || /encrypted/i.test(err.message))) {
          parentPort.postMessage({
            id,
            ok: true,
            status: "Review Required",
            reason: "password protected",
            text: "",
            rawLinks: [],
            pageCount: 0,
          });
          return;
        }
        parentPort.postMessage({
          id,
          ok: false,
          status: "Failed",
          error: "parse_error",
          errorClass: err && err.constructor ? err.constructor.name : "Error",
          reason: "Failed to parse PDF structure",
          text: "",
          rawLinks: [],
          pageCount: 0,
        });
        return;
      }

      const totalPages = pdf.numPages || 0;
      if (totalPages > 30) {
        parentPort.postMessage({
          id,
          ok: true,
          status: "Review Required",
          reason: "exceeds maximum page limit (30 pages)",
          text: "",
          rawLinks: [],
          pageCount: totalPages,
        });
        return;
      }

      let text = "";
      try {
        const extracted = await extractText(pdf, { mergePages: true });
        text = extracted.text || "";
      } catch (err) {
        parentPort.postMessage({
          id,
          ok: false,
          status: "Failed",
          error: "parse_error",
          errorClass: err && err.constructor ? err.constructor.name : "Error",
          reason: "Failed to extract text from PDF pages",
          text: "",
          rawLinks: [],
          pageCount: totalPages,
        });
        return;
      }

      // Collect link annotations from PDF pages (Part B)
      const rawLinks = [];
      try {
        for (let i = 1; i <= totalPages; i++) {
          const page = await pdf.getPage(i);
          const annotations = await page.getAnnotations({ intent: "display" });
          for (const annot of annotations) {
            if (annot && annot.subtype === "Link" && annot.url) {
              rawLinks.push({ url: annot.url, source: "pdf_annotation" });
            }
          }
        }
      } catch {
        /* ignore link extraction error */
      }

      // Scanned PDF detection: if total characters / pages < 100 on average or total characters < 200 -> needs OCR
      const totalChars = text.length;
      const avgCharsPerPage = totalPages > 0 ? totalChars / totalPages : 0;
      if (avgCharsPerPage < 100 || totalChars < 200) {
        parentPort.postMessage({
          id,
          ok: true,
          status: "Review Required",
          reason: "needs OCR",
          text: "",
          rawLinks,
          pageCount: totalPages,
        });
        return;
      }

      parentPort.postMessage({
        id,
        ok: true,
        status: "Extracted",
        text: cleanText(text),
        rawLinks,
        pageCount: totalPages,
      });
      return;
    }

    // 4. DOCX extractor
    if (isDocx) {
      const buffer = fs.readFileSync(filePath);
      const zipCheck = checkDocxZip(buffer);
      if (!zipCheck.ok) {
        parentPort.postMessage({
          id,
          ok: false,
          status: "Failed",
          error: zipCheck.error === "zip_bomb" ? "zip_bomb" : "corrupt_zip",
          errorClass: "Error",
          reason: zipCheck.reason,
          text: "",
          rawLinks: [],
          pageCount: 1,
        });
        return;
      }

      try {
        const result = await mammoth.extractRawText({ buffer });
        // Collect hyperlinks from DOCX HTML rendering, then discard HTML (Part B)
        const rawLinks = [];
        try {
          const htmlResult = await mammoth.convertToHtml({ buffer });
          const html = htmlResult.value || "";
          const hrefRegex = /href=["']([^"']+)["']/gi;
          let m;
          while ((m = hrefRegex.exec(html)) !== null) {
            rawLinks.push({ url: m[1], source: "docx_hyperlink" });
          }
        } catch {
          /* ignore link extraction error */
        }

        parentPort.postMessage({
          id,
          ok: true,
          status: "Extracted",
          text: cleanText(result.value),
          rawLinks,
          pageCount: 1,
        });
      } catch (err) {
        parentPort.postMessage({
          id,
          ok: false,
          status: "Failed",
          error: "parse_error",
          errorClass: err && err.constructor ? err.constructor.name : "Error",
          reason: "Mammoth DOCX extraction failed",
          text: "",
          rawLinks: [],
          pageCount: 1,
        });
      }
      return;
    }

    // 5. DOC extractor
    if (isDoc) {
      if (mockDocText !== undefined) {
        parentPort.postMessage({
          id,
          ok: true,
          status: "Extracted",
          text: cleanText(mockDocText),
          rawLinks: [],
          pageCount: 1,
        });
        return;
      }
      try {
        const extractor = new WordExtractor();
        const extracted = await extractor.extract(filePath);
        parentPort.postMessage({
          id,
          ok: true,
          status: "Extracted",
          text: cleanText(extracted.getBody()),
          rawLinks: [],
          pageCount: 1,
        });
      } catch (err) {
        parentPort.postMessage({
          id,
          ok: false,
          status: "Failed",
          error: "parse_error",
          errorClass: err && err.constructor ? err.constructor.name : "Error",
          reason: "WordExtractor DOC extraction failed",
          text: "",
          rawLinks: [],
          pageCount: 1,
        });
      }
      return;
    }

    // 6. Unknown format fallback
    parentPort.postMessage({
      id,
      ok: true,
      status: "Review Required",
      reason: "unsupported file format",
      text: "",
      rawLinks: [],
      pageCount: 1,
    });
  } catch (err) {
    parentPort.postMessage({
      id,
      ok: false,
      status: "Failed",
      error: "unexpected_error",
      errorClass: err && err.constructor ? err.constructor.name : "Error",
      reason: "Unexpected extraction worker error",
      text: "",
      rawLinks: [],
      pageCount: 0,
    });
  }
});
