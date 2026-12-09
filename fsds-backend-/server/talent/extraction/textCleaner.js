/**
 * Text cleaner for extracted resume text.
 * - Normalizes Unicode to NFC.
 * - Strips NUL, ASCII control characters (\x00-\x08, \x0B, \x0C, \x0E-\x1F, \x7F),
 *   and Unicode control characters (\u0080-\u009F), preserving newline (\n) and tab (\t).
 * - Collapses repeated blank lines (3+ down to 2) and excessive spaces within lines.
 * - Caps stored text at 200,000 characters (truncated with "[truncated]").
 */

const MAX_EXTRACTED_CHARS = 200_000;
const TRUNCATE_SUFFIX = "\n[truncated]";

function cleanText(rawText) {
  if (typeof rawText !== "string" || !rawText) {
    return "";
  }

  // 1. Unicode NFC normalization
  let text = rawText.normalize("NFC");

  // 2. Normalize CRLF and CR to standard newline \n
  text = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");

  // 3. Strip NUL and control characters except \n (0x0A) and \t (0x09)
  text = text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\u0080-\u009F]/g, "");

  // 4. Collapse excessive spaces/tabs on each line and trim line ends
  const lines = text.split("\n").map((line) => {
    return line.replace(/[ \t]{2,}/g, " ").trim();
  });
  text = lines.join("\n");

  // 5. Collapse repeated blank lines (3 or more newlines into 2)
  text = text.replace(/\n{3,}/g, "\n\n").trim();

  // 6. Cap stored text at 200,000 characters
  if (text.length > MAX_EXTRACTED_CHARS) {
    text = text.slice(0, MAX_EXTRACTED_CHARS) + TRUNCATE_SUFFIX;
  }

  return text;
}

module.exports = {
  cleanText,
  MAX_EXTRACTED_CHARS,
  TRUNCATE_SUFFIX,
};
