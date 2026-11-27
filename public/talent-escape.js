(function (root) {
  "use strict";

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeText(value, maxLen) {
    var s = String(value == null ? "" : value);
    var limit = typeof maxLen === "number" && maxLen > 0 ? maxLen : 4000;
    if (s.length > limit) {
      return s.slice(0, limit) + " [truncated]";
    }
    return s;
  }

  var api = {
    escapeHtml: escapeHtml,
    safeText: safeText,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.TalentEscape = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
