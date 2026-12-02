/*
 * Focus Keeper — Alt+J fallback. Chrome only binds an extension's suggested shortcut on a fresh
 * install and skips it when another extension already uses the keys, so Alt+J is also caught here
 * (every page and frame). The service worker ignores a second toggle within 500 ms, so it never
 * opens and closes at once when the real shortcut works too.
 */
(() => {
  'use strict';
  addEventListener('keydown', (e) => {
    if (e.code !== 'KeyJ' || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat) return;
    try { chrome.runtime.sendMessage({ type: 'fk-mini-toggle' }).catch(() => {}); } catch (_) {}
  }, true);
})();
