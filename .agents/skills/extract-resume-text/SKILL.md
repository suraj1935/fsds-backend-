---
name: extract-resume-text
description: Guide for extracting plain text from uploaded candidate resumes (PDF, DOCX, DOC) and handling scanned image-only PDFs without guessing or OCR. Use this skill when implementing, updating, or testing resume text extraction and intake status workflows.
---

# Extract Resume Text

Follow these numbered steps to extract text from candidate resume files and handle non-extractable or scanned documents:

1. **Validate File Integrity & Magic Bytes**
   Inspect the file buffer using `fileLooksValid`. Confirm extension matches file signature (`%PDF` for `.pdf`, PK zip header for `.docx`, OLE2/PK/RTF for `.doc`). Reject corrupted or mismatched files before parsing.

2. **Route Extraction by File Format**
   - **PDF**: Pass buffer to `pdf-parse`. Extract raw text pages and metadata.
   - **DOCX**: Extract plain text using `mammoth` (or unpack `word/document.xml` streams and join `<w:t>` text nodes).
   - **DOC (Legacy)**: Parse using `word-extractor` for binary Word 97-2004 formats or strip formatting for RTF streams. If parsing fails, do not guess; flag as `"Review Required"`.

3. **Detect Scanned or Image-Only PDFs**
   Evaluate extracted text length and character diversity:
   - If extracted text contains fewer than 40 non-whitespace characters or consists solely of whitespace/boilerplate markers, mark processing status as `"Review Required, needs OCR"`.
   - Never perform OCR in this phase, and never guess candidate details.
   - If clean text is extracted, set processing status to `"Extracted"`.

4. **Record Extraction History & Update Resume Entity**
   Append an entry to `extractionHistory` on the `Resume` entity containing `timestamp`, `extractorVersion`, `status`, and `characterCount` (or `errorMessage`). Persist the updated entity via the repository and emit an audit log entry.

5. **Verify with Hermetic Tests**
   Write test fixtures in `test/talent/`:
   - A digital text PDF (confirms extraction and `"Extracted"` status).
   - A scanned/blank image-only PDF (confirms `"Review Required, needs OCR"` status).
   - Valid DOCX and DOC files.
   - Corrupted/tampered files.
   Verify with `npm test`.
