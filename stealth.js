/*
 * Focus Keeper — Modo Stealth. Keeps a small stylesheet adopted by the document that hides
 * (or tones down) the text-selection highlight. Runs in every page and frame, including the
 * sites opened inside the floating window. Updates live when the setting changes.
 */
(() => {
  'use strict';
  if (window.__fkStealth) return;
  window.__fkStealth = true;
  if (typeof CSSStyleSheet !== 'function' || !('adoptedStyleSheets' in Document.prototype)) return;

  const sheet = new CSSStyleSheet();
  let css = '';

  function attached() {
    try { return document.adoptedStyleSheets.includes(sheet); } catch (_) { return false; }
  }
  function sync() {
    try {
      const list = document.adoptedStyleSheets;
      if (css && !list.includes(sheet)) document.adoptedStyleSheets = [...list, sheet];
      else if (!css && list.includes(sheet)) document.adoptedStyleSheets = list.filter((s) => s !== sheet);
    } catch (_) {}
  }
  function apply(stored) {
    css = FK.stealthCss(stored);
    try { sheet.replaceSync(css); } catch (_) {}
    sync();
  }

  chrome.storage.local.get('stealth').then((r) => apply(r.stealth)).catch(() => {});
  try {
    chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.stealth) apply(ch.stealth.newValue); });
  } catch (_) {}
  // a page that replaces document.adoptedStyleSheets would drop ours: put it back when selecting
  document.addEventListener('selectionchange', () => { if (css && !attached()) sync(); }, true);
  addEventListener('mousedown', () => { if (css && !attached()) sync(); }, true);
})();
