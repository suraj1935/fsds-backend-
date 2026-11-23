const fs = require("fs");

const MAX_DOCX_ENTRIES = 500;
const MAX_DOCX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024; // 50 MB
const MAX_DOCX_COMPRESSION_RATIO = 100; // 100:1

/**
 * Verifies that a file exists on disk and has non-zero size.
 */
function checkFileExists(filePath) {
  if (!filePath || typeof filePath !== "string") {
    return { ok: false, error: "invalid_path", reason: "Invalid file path provided" };
  }
  try {
    if (!fs.existsSync(filePath)) {
      return { ok: false, error: "file_not_found", reason: "File does not exist on disk" };
    }
    const stat = fs.statSync(filePath);
    if (stat.size === 0) {
      return { ok: false, error: "file_empty", reason: "File is empty (0 bytes)" };
    }
    return { ok: true, size: stat.size };
  } catch (err) {
    return { ok: false, error: "file_access_error", reason: err.message };
  }
}

/**
 * Inspects a ZIP archive (DOCX) directory without extracting it to prevent zip bombs.
 * Checks:
 * - Entry count <= 500
 * - Total uncompressed size <= 50 MB
 * - Overall compression ratio <= 100:1
 */
function checkDocxZip(buffer) {
  if (!Buffer.isBuffer(buffer)) {
    return { ok: false, error: "invalid_buffer", reason: "Buffer required for ZIP inspection" };
  }
  if (buffer.length < 22) {
    return { ok: false, error: "corrupt_zip", reason: "File too small to be a valid ZIP archive" };
  }

  // Find End of Central Directory Record (EOCD): signature 0x06054b50 (PK\x05\x06)
  let eocdOffset = -1;
  const maxSearch = Math.min(buffer.length, 65535 + 22);
  for (let i = buffer.length - 22; i >= buffer.length - maxSearch; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset === -1) {
    return { ok: false, error: "corrupt_zip", reason: "Invalid ZIP archive: End of Central Directory record not found" };
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);

  if (cdOffset + cdSize > eocdOffset || cdOffset > buffer.length) {
    return { ok: false, error: "corrupt_zip", reason: "Invalid ZIP archive: Central directory offset out of bounds" };
  }

  let entryCount = 0;
  let totalCompressed = 0;
  let totalUncompressed = 0;
  let offset = cdOffset;

  while (offset < cdOffset + cdSize) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) {
      return { ok: false, error: "corrupt_zip", reason: "Invalid ZIP archive: Corrupt central directory header" };
    }
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const fileNameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);

    entryCount++;
    totalCompressed += compressedSize;
    totalUncompressed += uncompressedSize;

    if (entryCount > MAX_DOCX_ENTRIES) {
      return {
        ok: false,
        error: "zip_bomb",
        reason: `DOCX entry count (${entryCount}) exceeds limit of ${MAX_DOCX_ENTRIES}`,
      };
    }
    if (totalUncompressed > MAX_DOCX_UNCOMPRESSED_BYTES) {
      return {
        ok: false,
        error: "zip_bomb",
        reason: `DOCX uncompressed size (${Math.round(totalUncompressed / 1024 / 1024)}MB) exceeds limit of 50MB`,
      };
    }

    offset += 46 + fileNameLen + extraLen + commentLen;
  }

  const ratio = totalUncompressed / Math.max(1, totalCompressed);
  if (ratio > MAX_DOCX_COMPRESSION_RATIO) {
    return {
      ok: false,
      error: "zip_bomb",
      reason: `DOCX compression ratio (${Math.round(ratio)}:1) exceeds limit of ${MAX_DOCX_COMPRESSION_RATIO}:1`,
    };
  }

  return {
    ok: true,
    entryCount,
    totalCompressed,
    totalUncompressed,
    ratio,
  };
}

module.exports = {
  checkFileExists,
  checkDocxZip,
  MAX_DOCX_ENTRIES,
  MAX_DOCX_UNCOMPRESSED_BYTES,
  MAX_DOCX_COMPRESSION_RATIO,
};
