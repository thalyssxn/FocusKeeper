/*
 * Focus Keeper — floating mini window drawn on top of the current page.
 * Injected on demand (Alt+J) into the top frame. Everything lives in a closed shadow root
 * inside a top-layer popover, so page CSS can't touch it and it stays above fullscreen video.
 */
(() => {
  'use strict';
  if (window.top !== window) return;
  if (window.__fkMiniLoaded) return; // isolated world is shared across injections
  window.__fkMiniLoaded = true;

  const GEOM_KEY = 'miniGeom';
  const DEF = { x: null, y: null, w: 480, h: 360, opacity: 1, hoverOpaque: true, ghost: false, minimized: false };
  const MIN_W = 280, MIN_H = 200, HEAD = 30;

  let host = null, root = null, box = null, frame = null;
  let st = Object.assign({}, DEF);

  const ICONS = {
    ghost: '<svg viewBox="0 0 24 24"><path d="M5 3l14 8-6 1.5L10 19z"/></svg>',
    eye: '<svg viewBox="0 0 24 24"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
    min: '<svg viewBox="0 0 24 24"><path d="M5 12h14"/></svg>',
    restore: '<svg viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>',
    close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    drop: '<svg viewBox="0 0 24 24"><path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/></svg>'
  };

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .win { position: fixed; transition: opacity .15s ease; }
    /* full-screen catcher while dragging/resizing, so page iframes can't swallow the pointer */
    .catcher { position: fixed; inset: 0; display: none; z-index: 3; background: transparent; }
    .catcher.on { display: block; }
    .win.hover-opaque:hover, .win.busy { opacity: 1 !important; }
    .box {
      position: absolute; inset: 0; display: flex; flex-direction: column; overflow: hidden;
      background: #0f1012; color: #ecedee; border: 1px solid rgba(255,255,255,.14); border-radius: 12px;
      box-shadow: 0 16px 48px rgba(0,0,0,.45), 0 2px 8px rgba(0,0,0,.3);
      font: 12px/1.3 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    }
    .head {
      height: ${HEAD}px; flex: none; display: flex; align-items: center; gap: 4px; padding: 0 4px 0 10px;
      background: #17191c; border-bottom: 1px solid rgba(255,255,255,.08); cursor: grab; user-select: none; touch-action: none;
    }
    .win.busy .head { cursor: grabbing; }
    .brand { display: flex; align-items: center; gap: 7px; flex: 1; min-width: 0; font-weight: 600; white-space: nowrap; overflow: hidden; }
    .brand img { width: 14px; height: 14px; }
    .brand span { overflow: hidden; text-overflow: ellipsis; }
    .op { display: flex; align-items: center; gap: 4px; color: #9097a0; cursor: default; }
    .op svg { width: 13px; height: 13px; }
    .op input { width: 74px; accent-color: #34d399; margin: 0; cursor: pointer; }
    .op output { width: 30px; text-align: right; font-variant-numeric: tabular-nums; font-size: 11px; }
    button {
      all: unset; width: 24px; height: 24px; display: grid; place-items: center; border-radius: 6px;
      color: #9097a0; cursor: pointer; flex: none;
    }
    button:hover { background: rgba(255,255,255,.08); color: #ecedee; }
    button.on { color: #34d399; }
    button.x:hover { background: #dc2626; color: #fff; }
    svg { width: 15px; height: 15px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .body { position: relative; flex: 1; min-height: 0; }
    iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; background: #0f1012; display: block; }
    .shield { position: absolute; inset: 0; display: none; }
    .win.busy .shield { display: block; }
    .win.ghost iframe { pointer-events: none; }
    .win.min .body { flex: 0 0 0; height: 0; }
    /* handles sit on the wrapper, half outside the rounded box, so the corners stay grabbable */
    .grip { position: absolute; width: 18px; height: 18px; z-index: 2; }
    .grip.se { right: -5px; bottom: -5px; cursor: nwse-resize; }
    .grip.sw { left: -5px; bottom: -5px; cursor: nesw-resize; }
    .grip.ne { right: -6px; top: -6px; width: 12px; height: 12px; cursor: nesw-resize; }
    .grip.nw { left: -6px; top: -6px; width: 12px; height: 12px; cursor: nwse-resize; }
    .edge { position: absolute; z-index: 1; }
    .edge.e { top: 13px; bottom: 13px; right: -4px; width: 8px; cursor: ew-resize; }
    .edge.w { top: 13px; bottom: 13px; left: -4px; width: 8px; cursor: ew-resize; }
    .edge.s { left: 13px; right: 13px; bottom: -4px; height: 8px; cursor: ns-resize; }
    .win.min .grip, .win.min .edge { display: none; }
    .se::after {
      content: ""; position: absolute; right: 8px; bottom: 8px; width: 7px; height: 7px;
      border-right: 2px solid rgba(255,255,255,.28); border-bottom: 2px solid rgba(255,255,255,.28); border-radius: 0 0 3px 0;
    }
  `;

  // ---------------- state ----------------
  async function loadState() {
    try {
      const r = await chrome.storage.local.get(GEOM_KEY);
      st = Object.assign({}, DEF, r[GEOM_KEY] || {});
    } catch (_) { st = Object.assign({}, DEF); }
  }
  let saveT = 0;
  function save() {
    clearTimeout(saveT);
    saveT = setTimeout(() => { try { chrome.storage.local.set({ [GEOM_KEY]: st }); } catch (_) {} }, 250);
  }

  function clamp() {
    const vw = document.documentElement.clientWidth || innerWidth;
    const vh = innerHeight;
    st.w = Math.max(MIN_W, Math.min(st.w, vw - 8));
    st.h = Math.max(MIN_H, Math.min(st.h, vh - 8));
    if (st.x == null || st.y == null) { st.x = vw - st.w - 16; st.y = vh - st.h - 16; }
    const h = st.minimized ? HEAD : st.h;
    st.x = Math.max(4 - st.w + 80, Math.min(st.x, vw - 80));   // keep at least 80px reachable
    st.y = Math.max(0, Math.min(st.y, vh - Math.min(h, HEAD)));
  }

  function apply() {
    if (!box) return;
    clamp();
    box.style.left = st.x + 'px';
    box.style.top = st.y + 'px';
    box.style.width = st.w + 'px';
    box.style.height = (st.minimized ? HEAD : st.h) + 'px';
    box.style.opacity = String(st.opacity);
    box.classList.toggle('hover-opaque', !!st.hoverOpaque);
    box.classList.toggle('ghost', !!st.ghost);
    box.classList.toggle('min', !!st.minimized);
    const $ = (s) => root.querySelector(s);
    $('#opacity').value = Math.round(st.opacity * 100);
    $('#opv').textContent = Math.round(st.opacity * 100) + '%';
    $('#ghost').classList.toggle('on', !!st.ghost);
    $('#ghost').title = st.ghost ? 'Modo fantasma ligado: cliques passam para a página' : 'Modo fantasma: deixar os cliques passarem para a página';
    $('#hover').classList.toggle('on', !!st.hoverOpaque);
    $('#hover').title = st.hoverOpaque ? 'Fica opaca ao passar o mouse (ligado)' : 'Ficar opaca ao passar o mouse';
    $('#min').innerHTML = st.minimized ? ICONS.restore : ICONS.min;
    $('#min').title = st.minimized ? 'Restaurar' : 'Minimizar';
  }

  // Follow a pointer until release. Listens on the page window (capture phase) as well as using
  // pointer capture, so a drag survives fast moves, page iframes and pointer-capture quirks.
  function track(el, e, onMove, onEnd) {
    try { el.setPointerCapture(e.pointerId); } catch (_) {}
    box.classList.add('busy');
    const catcher = root.querySelector('.catcher');
    catcher.style.cursor = getComputedStyle(el).cursor === 'grab' ? 'grabbing' : getComputedStyle(el).cursor;
    catcher.classList.add('on');
    let done = false;
    const move = (ev) => { if (ev.pointerId === e.pointerId) onMove(ev); };
    const end = (ev) => {
      if (done || ev.pointerId !== e.pointerId) return;
      done = true;
      if (ev.type === 'pointerup') onMove(ev);
      removeEventListener('pointermove', move, true);
      removeEventListener('pointerup', end, true);
      removeEventListener('pointercancel', end, true);
      if (box) box.classList.remove('busy');
      if (root) root.querySelector('.catcher').classList.remove('on');
      onEnd();
    };
    addEventListener('pointermove', move, true);
    addEventListener('pointerup', end, true);
    addEventListener('pointercancel', end, true);
  }

  // ---------------- build ----------------
  function build() {
    host = document.createElement('fk-mini');
    host.style.cssText = [
      'all: initial', 'position: fixed !important', 'inset: 0 auto auto 0 !important', 'width: 0 !important',
      'height: 0 !important', 'margin: 0 !important', 'padding: 0 !important', 'border: 0 !important',
      'background: transparent !important', 'overflow: visible !important', 'z-index: 2147483647 !important',
      'display: block !important', 'pointer-events: auto !important', 'color-scheme: dark'
    ].join(';');
    root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `
      <style>${CSS}</style>
      <div class="win">
      <div class="box">
        <div class="head" id="head">
          <div class="brand"><img alt=""><span>Focus Keeper</span></div>
          <label class="op" title="Transparência">${ICONS.drop}<input id="opacity" type="range" min="15" max="100" step="5"><output id="opv"></output></label>
          <button id="ghost">${ICONS.ghost}</button>
          <button id="hover">${ICONS.eye}</button>
          <button id="min"></button>
          <button id="close" class="x" title="Fechar (Alt+J)">${ICONS.close}</button>
        </div>
        <div class="body">
          <iframe allow="autoplay; encrypted-media; fullscreen; picture-in-picture; clipboard-read; clipboard-write; microphone; camera; display-capture; web-share" allowfullscreen></iframe>
          <div class="shield"></div>
        </div>
      </div>
        <div class="edge e" data-dir="e"></div><div class="edge w" data-dir="w"></div><div class="edge s" data-dir="s"></div>
        <div class="grip se" data-dir="se"></div><div class="grip sw" data-dir="sw"></div>
        <div class="grip ne" data-dir="ne"></div><div class="grip nw" data-dir="nw"></div>
      </div>
      <div class="catcher"></div>`;
    box = root.querySelector('.win');
    frame = root.querySelector('iframe');
    root.querySelector('.brand img').src = chrome.runtime.getURL('icons/icon32.png');
    frame.src = chrome.runtime.getURL('mini.html');

    // controls
    const opacity = root.querySelector('#opacity');
    opacity.addEventListener('input', () => {
      st.opacity = Number(opacity.value) / 100;
      root.querySelector('#opv').textContent = opacity.value + '%';
      box.style.opacity = String(st.opacity);
      save();
    });
    opacity.addEventListener('pointerdown', () => box.classList.add('busy'));
    opacity.addEventListener('pointerup', () => box.classList.remove('busy'));
    opacity.addEventListener('wheel', (e) => {
      e.preventDefault();
      st.opacity = Math.max(0.15, Math.min(1, st.opacity + (e.deltaY < 0 ? 0.05 : -0.05)));
      apply(); save();
    }, { passive: false });
    root.querySelector('#ghost').addEventListener('click', () => { st.ghost = !st.ghost; apply(); save(); });
    root.querySelector('#hover').addEventListener('click', () => { st.hoverOpaque = !st.hoverOpaque; apply(); save(); });
    root.querySelector('#min').addEventListener('click', () => { st.minimized = !st.minimized; apply(); save(); });
    root.querySelector('#close').addEventListener('click', () => {
      destroy();
      try { chrome.runtime.sendMessage({ type: 'fk-mini-closed' }); } catch (_) {}
    });
    for (const b of root.querySelectorAll('button, input')) b.addEventListener('pointerdown', (e) => e.stopPropagation());
    root.querySelector('#head').addEventListener('dblclick', (e) => {
      if (e.target.closest('button, input')) return;
      st.minimized = !st.minimized; apply(); save();
    });

    // drag
    const head = root.querySelector('#head');
    head.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const sx = e.clientX, sy = e.clientY, ox = st.x, oy = st.y;
      track(head, e, (ev) => { st.x = ox + ev.clientX - sx; st.y = oy + ev.clientY - sy; apply(); }, save);
    });

    // resize
    for (const g of root.querySelectorAll('[data-dir]')) {
      g.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const dir = g.dataset.dir;
        const sx = e.clientX, sy = e.clientY;
        const o = { x: st.x, y: st.y, w: st.w, h: st.h };
        track(g, e, (ev) => {
          const dx = ev.clientX - sx, dy = ev.clientY - sy;
          if (dir.includes('e')) st.w = Math.max(MIN_W, o.w + dx);
          if (dir.includes('s')) st.h = Math.max(MIN_H, o.h + dy);
          if (dir.includes('w')) { st.w = Math.max(MIN_W, o.w - dx); st.x = o.x + (o.w - st.w); }
          if (dir.includes('n')) { st.h = Math.max(MIN_H, o.h - dy); st.y = o.y + (o.h - st.h); }
          apply();
        }, save);
      });
    }

    (document.documentElement || document).appendChild(host);
    // top layer: above everything, including fullscreen videos started later
    try { host.popover = 'manual'; host.showPopover(); } catch (_) {}
    apply();
  }

  function raise() {
    if (!host) return;
    try { host.hidePopover(); host.showPopover(); } catch (_) {}
  }

  async function show() {
    if (host && host.isConnected) { raise(); return; }
    host = null;
    await loadState();
    build();
  }

  function destroy() {
    if (!host) return;
    try { frame.src = 'about:blank'; } catch (_) {}
    host.remove();
    host = root = box = frame = null;
  }

  addEventListener('resize', () => { if (box) apply(); });
  document.addEventListener('fullscreenchange', raise);

  // pages that wipe <html> children (rare SPA re-renders) would drop us: put it back
  const reattach = () => {
    if (host && !host.isConnected && document.documentElement) {
      document.documentElement.appendChild(host);
      try { host.showPopover(); } catch (_) {}
    }
  };
  const mo = new MutationObserver(reattach);
  mo.observe(document, { childList: true });
  if (document.documentElement) mo.observe(document.documentElement, { childList: true });

  chrome.runtime.onMessage.addListener((m, _s, respond) => {
    if (!m || m.type !== 'fk-mini') return;
    if (m.action === 'show') { show().then(() => respond({ ok: true })); return true; }
    if (m.action === 'hide') { destroy(); respond({ ok: true }); }
    if (m.action === 'state') respond({ ok: true, shown: !!host });
  });
})();
