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
        error: "file_not_found",
        reason: "File not found on disk",
        text: "",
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
        reason: "File is empty (0 bytes)",
        text: "",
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
        });
      } catch (err) {
        if (err && (err.name === "PasswordException" || /password/i.test(err.message) || /encrypted/i.test(err.message))) {
          parentPort.postMessage({
            id,
            ok: true,
            status: "Review Required",
            reason: "password protected",
            text: "",
          });
          return;
        }
        parentPort.postMessage({
          id,
          ok: false,
          status: "Failed",
          error: "pdf_parse_error",
          reason: err.message || "Failed to parse PDF",
          text: "",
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
          error: "pdf_extraction_error",
          reason: err.message,
          text: "",
        });
        return;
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
        });
        return;
      }

      parentPort.postMessage({
        id,
        ok: true,
        status: "Extracted",
        text: cleanText(text),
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
          error: zipCheck.error,
          reason: zipCheck.reason,
          text: "",
        });
        return;
      }

      try {
        const result = await mammoth.extractRawText({ buffer });
        parentPort.postMessage({
          id,
          ok: true,
          status: "Extracted",
          text: cleanText(result.value),
        });
      } catch (err) {
        parentPort.postMessage({
          id,
          ok: false,
          status: "Failed",
          error: "docx_extraction_error",
          reason: err.message || "Mammoth DOCX extraction failed",
          text: "",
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
        });
      } catch (err) {
        parentPort.postMessage({
          id,
          ok: false,
          status: "Failed",
          error: "doc_extraction_error",
          reason: err.message || "WordExtractor DOC extraction failed",
          text: "",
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
    });
  } catch (err) {
    parentPort.postMessage({
      id,
      ok: false,
      status: "Failed",
      error: "unexpected_worker_error",
      reason: err && err.message ? err.message : String(err),
      text: "",
    });
  }
});
