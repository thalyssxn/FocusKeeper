/*
 * Focus Keeper — isolated-world bridge. Reads settings from chrome.storage, decides whether
 * this page (judged by the TOP-level site, also inside cross-origin iframes) should be spoofed,
 * and forwards that to main.js. Also relays the blocked-event counter to the service worker.
 */
(() => {
  'use strict';
  const CFG = '__fk_cfg_v2';
  const READY = '__fk_ready_v2';
  const STAT = '__fk_stat_v2';

  const isTop = window === window.top;
  const ao = location.ancestorOrigins;
  const extOrigin = 'chrome-extension://' + chrome.runtime.id;
  // Inside the mini window (mini.html, an extension page) judge by the site shown in it,
  // not by the page the window floats over.
  const extIdx = !isTop && ao ? Array.prototype.indexOf.call(ao, extOrigin) : -1;
  const inPanel = extIdx >= 0;

  let topHost = '';
  if (isTop) {
    topHost = FK.hostFromUrl(location.href);
  } else if (inPanel) {
    topHost = extIdx > 0 ? FK.hostFromUrl(ao[extIdx - 1]) : FK.hostFromUrl(location.href);
  } else {
    topHost = ao && ao.length ? FK.hostFromUrl(ao[ao.length - 1]) : FK.hostFromUrl(location.href);
  }

  let settings = null;

  function isActive() {
    if (!settings) return false;
    // In the mini window the "only chosen sites" mode does not apply: opening it is opt-in by itself.
    if (inPanel) return settings.enabled && !!topHost && !FK.hostInList(topHost, settings.blocklist);
    return FK.isActiveForHost(settings, topHost);
  }

  function send() {
    if (!settings) return;
    const active = isActive();
    window.dispatchEvent(new CustomEvent(CFG, {
      detail: JSON.stringify({ active, features: settings.features })
    }));
  }

  function alive() {
    try { return !!chrome.runtime && !!chrome.runtime.id; } catch (_) { return false; }
  }

  chrome.storage.local.get('settings').then((r) => {
    settings = FK.withDefaults(r.settings);
    send();
  }).catch(() => {});

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings) {
      settings = FK.withDefaults(changes.settings.newValue);
      send();
    }
  });

  window.addEventListener(READY, (e) => { e.stopImmediatePropagation(); send(); }, true);

  window.addEventListener(STAT, (e) => {
    e.stopImmediatePropagation();
    if (!alive()) return;
    const count = Number(e.detail) || 0;
    chrome.runtime.sendMessage({ type: 'fk-stat', count }).catch(() => {});
  }, true);

  if (isTop) {
    chrome.runtime.onMessage.addListener((msg, _sender, respond) => {
      if (msg && msg.type === 'fk-ping') {
        respond({ ok: true, host: topHost, active: settings ? isActive() : null });
      }
    });
  }
})();
