/* Adds the shared FSDS background layers: flat colour, 32px grid, cursor spotlight, shield watermark with a light 3D tilt. */
(function () {
  if (document.querySelector(".fsds-bg")) return;
  var d = document, root = d.documentElement;
  var wrap = d.createElement("div");
  wrap.className = "fsds-bg";
  wrap.setAttribute("aria-hidden", "true");
  wrap.innerHTML = '<div class="fsds-grid"></div><div class="fsds-spot"></div>'
    + '<div class="fsds-shield-stage"><div class="fsds-shield-wrap" id="fsdsShieldWrap">'
    + '<img class="fsds-shield" src="/fsds-shield.png" alt="" decoding="async">'
    + '</div></div>';
  function mount() { if (d.body) d.body.insertBefore(wrap, d.body.firstChild); }
  if (d.body) mount(); else d.addEventListener("DOMContentLoaded", mount);

  var calm = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var tx = 0, ty = 0, cx = 0, cy = 0, ticking = false;
  var sw = null;
  function frame() {
    cx += (tx - cx) * 0.08; cy += (ty - cy) * 0.08;
    sw = sw || d.getElementById("fsdsShieldWrap");
    if (sw) sw.style.transform = "rotateX(" + cx.toFixed(2) + "deg) rotateY(" + cy.toFixed(2) + "deg)";
    if (Math.abs(tx - cx) > 0.02 || Math.abs(ty - cy) > 0.02) requestAnimationFrame(frame); else ticking = false;
  }
  window.addEventListener("mousemove", function (e) {
    root.style.setProperty("--mouse-x", (e.clientX / window.innerWidth * 100) + "%");
    root.style.setProperty("--mouse-y", (e.clientY / window.innerHeight * 100) + "%");
    if (calm) return;
    ty = (e.clientX / window.innerWidth - 0.5) * 12;
    tx = -(e.clientY / window.innerHeight - 0.5) * 12;
    if (!ticking) { ticking = true; requestAnimationFrame(frame); }
  }, { passive: true });
})();
