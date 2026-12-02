/*
 * Focus Keeper — mini-window bridge. Runs (isolated world) in every frame but exits immediately
 * unless the frame's parent is the extension's mini browser (mini.html).
 * There it reports URL/title/playback to the mini browser, hands link clicks and GET forms over
 * to it (so sites that refuse to be embedded still open), and accepts reload commands.
 */
(() => {
  'use strict';
  const ao = location.ancestorOrigins;
  if (!ao || !ao.length) return;
  let ext;
  try { ext = 'chrome-extension://' + chrome.runtime.id; } catch (_) { return; }
  if (ao[0] !== ext) return;

  const post = (msg) => { try { parent.postMessage(Object.assign({ __fkPanel: 1 }, msg), ext); } catch (_) {} };

  let last = '';
  let sentFirst = false;
  function mainMedia() {
    let best = null, area = -1;
    for (const m of document.querySelectorAll('video, audio')) {
      const a = m.tagName === 'VIDEO' ? (m.clientWidth * m.clientHeight) : 0;
      if (!m.paused && !m.ended && m.readyState > 2 && a >= area) { best = m; area = a; }
    }
    return best;
  }
  function report(force) {
    const url = location.href;
    const title = document.title || '';
    const m = mainMedia();
    const playing = !!m && !m.muted;
    const key = url + '\n' + title + '\n' + playing;
    if (!force && key === last) return;
    last = key;
    const newDoc = !sentFirst;
    sentFirst = true;
    // fresh = URL changed during the first moments of the page (redirect-like), not a real click
    const fresh = performance.now() < 2000;
    post({ type: 'nav', url, title, playing, newDoc, fresh });
  }

  report(true);
  document.addEventListener('DOMContentLoaded', () => report());
  addEventListener('load', () => report());
  addEventListener('popstate', () => report());
  addEventListener('hashchange', () => report());
  setInterval(report, 700); // catches pushState navigations (YouTube, Spotify...) and title changes
  setInterval(() => {
    const m = mainMedia();
    if (m && m.tagName === 'VIDEO' && isFinite(m.currentTime)) post({ type: 'media', time: m.currentTime });
  }, 2000);

  // ---- hand real navigations over to the mini browser ----
  const sameDoc = (u) => u.origin === location.origin && u.pathname === location.pathname && u.search === location.search;

  // bubble phase on window = after the page's own handlers; SPA links call preventDefault, so we skip those
  function onClick(e) {
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const a = e.composedPath().find((n) => n && n.tagName === 'A' && n.href);
    if (!a || a.hasAttribute('download')) return;
    const target = (a.getAttribute('target') || '').toLowerCase();
    if (target && target !== '_self' && target !== '_top' && target !== '_parent') return;
    let u;
    try { u = new URL(a.href, location.href); } catch (_) { return; }
    if (!/^https?:$/.test(u.protocol) || sameDoc(u)) return;
    e.preventDefault();
    post({ type: 'open', url: u.href });
  }

  function onSubmit(e) {
    if (e.defaultPrevented) return;
    const f = e.target;
    if (!(f instanceof HTMLFormElement)) return;
    const method = (e.submitter && e.submitter.getAttribute('formmethod')) || f.method || 'get';
    if (method.toLowerCase() !== 'get') return;
    const target = (f.getAttribute('target') || '').toLowerCase();
    if (target && target !== '_self' && target !== '_top' && target !== '_parent') return;
    let u;
    try { u = new URL((e.submitter && e.submitter.getAttribute('formaction')) || f.action || location.href, location.href); } catch (_) { return; }
    if (!/^https?:$/.test(u.protocol)) return;
    const data = new FormData(f, e.submitter || undefined);
    u.search = '';
    for (const [k, v] of data) if (typeof v === 'string') u.searchParams.append(k, v);
    e.preventDefault();
    post({ type: 'open', url: u.href });
  }

  // registered after the page's own scripts so their window-level handlers run first
  const hook = () => { addEventListener('click', onClick); addEventListener('submit', onSubmit); };
  if (document.readyState === 'complete') hook(); else addEventListener('load', hook, { once: true });

  addEventListener('message', (e) => {
    if (e.source !== parent || e.origin !== ext) return;
    const d = e.data;
    if (!d || d.__fkPanel !== 1) return;
    if (d.type === 'reload') location.reload();
    else if (d.type === 'ping') report(true);
  });
})();
