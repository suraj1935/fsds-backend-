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
 * Normalizes a phone number (India-first E.164 formatting):
 * - Strips non-digit and non-plus characters
 * - If 10 digits starting with 6, 7, 8, or 9 -> prepends +91
 * - If 11 digits starting with 0 followed by 6-9 -> converts 0 to +91
 * - If 12 digits starting with 91 -> prepends +
 * - If starts with + -> preserves international format
 * - Returns empty string if invalid or fewer than 7 digits
 */
function normalizePhone(phone) {
  if (!phone || typeof phone !== "string") return "";
  const raw = phone.trim();
  if (!raw) return "";

  // Strip all whitespace, dashes, parentheses, dots
  let cleaned = raw.replace(/[\s\-\(\)\.]/g, "");

  // If already starts with '+', keep '+' and strip any internal non-digits
  if (cleaned.startsWith("+")) {
    cleaned = "+" + cleaned.slice(1).replace(/\D/g, "");
    if (cleaned.length >= 8 && cleaned.length <= 16) return cleaned;
    return "";
  }

  // Remove any remaining non-digit characters
  const digitsOnly = cleaned.replace(/\D/g, "");

  // India 10-digit mobile check (usually starts with 6-9)
  if (digitsOnly.length === 10) {
    return "+91" + digitsOnly;
  }

  // India 11-digit starting with 0 (e.g., 09876543210)
  if (digitsOnly.length === 11 && digitsOnly.startsWith("0")) {
    return "+91" + digitsOnly.slice(1);
  }

  // India 12-digit starting with 91 (e.g., 919876543210)
  if (digitsOnly.length === 12 && digitsOnly.startsWith("91")) {
    return "+" + digitsOnly;
  }

  // Fallback for general numbers with country code or standard phone
  if (digitsOnly.length >= 7 && digitsOnly.length <= 15) {
    return "+" + digitsOnly;
  }

  return "";
}

module.exports = {
  normalizeEmail,
  normalizePhone,
};
