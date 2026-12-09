/**
 * Normalization utilities for emails and phone numbers.
 * Designed India-first without external dependencies.
 */

/**
 * Normalizes an email address:
 * - Trims whitespace
 * - Converts to lowercase
 * - Returns empty string if invalid or null
 */
function normalizeEmail(email) {
  if (!email || typeof email !== "string") return "";
  const cleaned = email.trim().toLowerCase();
  // Basic validation pattern
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleaned)) return "";
  return cleaned;
}

/**
 * Normalizes a phone number (India-first, no guessing):
 * - If starting with '+': accepted only if it has 8 to 15 digits. Otherwise returns "".
 * - Without '+':
 *   - 10 digits: accepted only if it starts with 6, 7, 8 or 9; returns "+91" + digits.
 *   - 11 digits: accepted only if starting with 0 followed by 6, 7, 8 or 9; returns "+91" + digits.slice(1).
 *   - 12 digits: accepted only if starting with 91 followed by 6, 7, 8 or 9; returns "+91" + digits.slice(2).
 * - Anything else returns "". Never adds '+' to arbitrary 7-15 digit strings.
 */
function normalizePhone(phone) {
  if (!phone || typeof phone !== "string") return "";
  const raw = phone.trim();
  if (!raw) return "";

  // 1. Starts with '+'
  if (raw.startsWith("+")) {
    const digits = raw.slice(1).replace(/\D/g, "");
    if (digits.length >= 8 && digits.length <= 15) {
      return "+" + digits;
    }
    return "";
  }

  // 2. Without '+'
  const digits = raw.replace(/\D/g, "");

  // 10-digit Indian mobile starting with 6, 7, 8, 9
  if (/^[6-9]\d{9}$/.test(digits)) {
    return "+91" + digits;
  }

  // 11-digit starting with 0 followed by 6, 7, 8, 9
  if (/^0[6-9]\d{9}$/.test(digits)) {
    return "+91" + digits.slice(1);
  }

  // 12-digit starting with 91 followed by 6, 7, 8, 9
  if (/^91[6-9]\d{9}$/.test(digits)) {
    return "+91" + digits.slice(2);
  }

  // Anything else: do not guess
  return "";
}

module.exports = {
  normalizeEmail,
  normalizePhone,
};
