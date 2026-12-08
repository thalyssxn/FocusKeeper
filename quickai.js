/*
 * Focus Keeper — "Resposta rápida". Hold Alt and select text with the left mouse button; on release
 * the text goes to the chosen AI (via the service worker). Other triggers can be picked in the options. The answer
 * shows in a fully transparent bubble (only the text and the outline) for N seconds; Alt hides it.
 * The page never loses focus and no tab or window opens, so the Focus Keeper protections still hold.
 */
(() => {
  'use strict';
  if (window.__fkQuickAI) return;
  window.__fkQuickAI = true;

  let cfg = null;
  let stealth = FK.stealthWithDefaults(null);
  chrome.storage.local.get('stealth').then((r) => { stealth = FK.stealthWithDefaults(r.stealth); }).catch(() => {});
  try {
    chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.stealth) stealth = FK.stealthWithDefaults(ch.stealth.newValue); });
  } catch (_) {}
  // Stealth "only the Alt selection": no real selection is made, the text comes from a Range and
  // the drag is drawn (or not) as a named CSS highlight styled by the background's user stylesheet
  const stealthAlt = () => stealth.enabled && stealth.scope === 'alt';
  const hasHighlights = typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight === 'function';
  function setStealthHighlight(range) {
    if (!hasHighlights) return;
    try {
      if (range) CSS.highlights.set('fk-stealth', new Highlight(range));
      else CSS.highlights.delete('fk-stealth');
    } catch (_) {}
  }
  function rangeBetween(a, b) {
    const r = document.createRange();
    r.setStart(a.node, a.offset);
    r.setEnd(b.node, b.offset);
    if (r.collapsed) { r.setStart(b.node, b.offset); r.setEnd(a.node, a.offset); } // dragged backwards
    return r;
  }

  const load = () => chrome.storage.local.get('ai').then((r) => { cfg = FK.aiWithDefaults(r.ai); }).catch(() => {});
  load();
  try {
    chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.ai) cfg = FK.aiWithDefaults(ch.ai.newValue); });
  } catch (_) {}

  const selText = () => {
    const s = getSelection();
    return s ? s.toString().replace(/\s+\n/g, '\n').trim() : '';
  };
  const caretAt = (x, y) => {
    const r = document.caretRangeFromPoint ? document.caretRangeFromPoint(x, y) : null;
    return r ? { node: r.startContainer, offset: r.startOffset } : null;
  };

  // ---------------- left button: select and release ----------------
  const isEditable = (t) => {
    const el = t && t.nodeType === 1 ? t : t && t.parentElement;
    return !!el && (el.isContentEditable || !!el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'));
  };
  // ---------------- Alt + left button (default) ----------------
  // We draw the selection ourselves, so it works the same on links, images and pages that
  // block selecting, and the page never sees a focus change.
  let adown = null;
  let swallowClick = false;
  let altUsed = false;      // a gesture happened while this Alt press was held

  addEventListener('mousedown', (e) => {
    if (e.button !== 0 || !e.altKey || e.ctrlKey || e.metaKey) return;
    if (!cfg || !cfg.enabled || cfg.trigger !== 'alt' || isEditable(e.target)) return;
    e.preventDefault();                 // no native selection / link or image drag
    altUsed = true;
    const start = caretAt(e.clientX, e.clientY);
    adown = { x: e.clientX, y: e.clientY, start, moved: false, range: null };
    setStealthHighlight(null);
    try { getSelection().removeAllRanges(); } catch (_) {}
  }, true);

  addEventListener('mousemove', (e) => {
    if (!adown) return;
    if (!(e.buttons & 1)) { adown = null; return; }
    if (!adown.moved && Math.hypot(e.clientX - adown.x, e.clientY - adown.y) < 4) return;
    adown.moved = true;
    e.preventDefault();
    const end = caretAt(e.clientX, e.clientY);
    if (!adown.start || !end) return;
    if (stealthAlt()) {
      try { adown.range = rangeBetween(adown.start, end); setStealthHighlight(adown.range); } catch (_) {}
      return;
    }
    try { getSelection().setBaseAndExtent(adown.start.node, adown.start.offset, end.node, end.offset); } catch (_) {}
  }, true);

  addEventListener('mouseup', (e) => {
    if (e.button !== 0 || !adown) return;
    const d = adown;
    adown = null;
    if (!d.moved) return;
    swallowClick = true;                // Alt+click on a link would download it
    setTimeout(() => { swallowClick = false; }, 400);
    const x = e.clientX, y = e.clientY;
    if (d.range) {
      const text = d.range.toString().replace(/\s+\n/g, '\n').trim();
      if (text.length >= 2) trigger(x, y, text);
      return;
    }
    setTimeout(() => { if (selText().length >= 2) trigger(x, y); }, 0);
  }, true);

  // the faint Alt highlight goes away with the next click
  addEventListener('mousedown', (e) => { if (!e.altKey) setStealthHighlight(null); }, true);

  addEventListener('click', (e) => {
    if (!swallowClick) return;
    swallowClick = false;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  addEventListener('dragstart', (e) => { if (adown) e.preventDefault(); }, true);

  // ---------------- left button without Alt (optional modes) ----------------
  let ldown = null;

  addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    if (!cfg || !cfg.enabled || (cfg.trigger !== 'release' && cfg.trigger !== 'hold') || e.detail > 1 || isEditable(e.target)) { ldown = null; return; }
    const now = performance.now();
    ldown = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, still: now, moved: false };
  }, true);

  addEventListener('mousemove', (e) => {
    if (!ldown || !(e.buttons & 1)) return;
    if (!ldown.moved && Math.hypot(e.clientX - ldown.x, e.clientY - ldown.y) >= 6) ldown.moved = true;
    if (Math.hypot(e.clientX - ldown.lx, e.clientY - ldown.ly) >= 4) {
      ldown.lx = e.clientX; ldown.ly = e.clientY; ldown.still = performance.now();
    }
  }, true);

  addEventListener('mouseup', (e) => {
    if (e.button !== 0 || !ldown) return;
    const d = ldown;
    ldown = null;
    if (!d.moved) return; // plain clicks and double clicks don't ask anything
    const stillFor = performance.now() - d.still;
    if (cfg.trigger === 'hold' && stillFor < cfg.holdMs) return;
    const x = e.clientX, y = e.clientY;
    setTimeout(() => { if (selText().length >= 2) trigger(x, y); }, 0); // selection settles after mouseup
  }, true);

  // ---------------- right button (optional mode) ----------------
  let down = null;        // current right-button press
  let rightHeld = false;

  addEventListener('mousedown', (e) => {
    if (e.button !== 2) return;
    rightHeld = true;
    if (!cfg || !cfg.enabled || cfg.trigger !== 'right') { down = null; return; }
    down = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false, start: caretAt(e.clientX, e.clientY), suppressed: false, dur: 0, upX: 0, upY: 0, released: false };
  }, true);

  addEventListener('mousemove', (e) => {
    if (!down || down.released || !(e.buttons & 2)) return;
    if (!down.moved && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6) return;
    const end = caretAt(e.clientX, e.clientY);
    if (!down.start || !end) return;
    down.moved = true;
    try { getSelection().setBaseAndExtent(down.start.node, down.start.offset, end.node, end.offset); } catch (_) {}
  }, true);

  const qualifies = (d) => !!d && (d.moved || d.dur >= cfg.holdMs) && !!selText();

  addEventListener('mouseup', (e) => {
    if (e.button !== 2) return;
    rightHeld = false;
    if (!down) return;
    down.released = true;
    down.dur = performance.now() - down.t;
    down.upX = e.clientX;
    down.upY = e.clientY;
    // macOS/Linux open the menu on press: we held it back then, decide now
    if (down.suppressed) {
      const d = down;
      down = null;
      if (qualifies(d)) trigger(d.upX, d.upY);
    }
  }, true);

  addEventListener('contextmenu', (e) => {
    if (!cfg || !cfg.enabled || cfg.trigger !== 'right' || !down) return;
    if (rightHeld && !down.released) {
      // menu-on-press platforms: only hold the menu back when there is selected text to send
      if (selText()) { e.preventDefault(); e.stopImmediatePropagation(); down.suppressed = true; }
      return;
    }
    // Windows: the menu event comes after the release, so we already know how the press went
    const d = down;
    down = null;
    if (qualifies(d)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      trigger(d.upX, d.upY);
    }
  }, true);

  // ---------------- bubble ----------------
  let host = null, tip = null, hideTimer = 0, reqId = 0, anchor = { x: 0, y: 0 };

  function ensureBubble() {
    if (host && host.isConnected) return;
    host = document.createElement('fk-ai-tip');
    host.style.cssText = 'all: initial; position: fixed !important; inset: 0 auto auto 0 !important; width: 0 !important; height: 0 !important; margin: 0 !important; padding: 0 !important; border: 0 !important; background: transparent !important; overflow: visible !important; z-index: 2147483647 !important; display: block !important; pointer-events: none !important;';
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `<style>
      .tip {
        position: fixed; box-sizing: border-box; max-width: min(460px, calc(100vw - 16px)); max-height: 60vh; overflow: hidden;
        padding: 8px 11px; background: transparent; border: 1px solid var(--c); border-radius: 9px;
        color: var(--c); font: var(--fs)/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
        white-space: pre-wrap; overflow-wrap: anywhere; pointer-events: none; opacity: 0; transition: opacity .18s ease;
      }
      .tip.show { opacity: 1; }
      .tip.outline { font-weight: 600; -webkit-text-stroke: 3px rgba(0,0,0,.9); paint-order: stroke fill; text-shadow: 0 0 6px rgba(0,0,0,.55); box-shadow: 0 0 0 1px rgba(0,0,0,.5), inset 0 0 0 1px rgba(0,0,0,.5); }
      .tip.wait::after { content: ""; display: inline-block; width: 1.2em; text-align: left; animation: dots 1.2s steps(4) infinite; }
      @keyframes dots { 0% { content: ""; } 25% { content: "."; } 50% { content: ".."; } 75% { content: "..."; } }
    </style><div class="tip"></div>`;
    tip = root.querySelector('.tip');
    (document.documentElement || document).appendChild(host);
    try { host.popover = 'manual'; host.showPopover(); } catch (_) {}
  }

  function place() {
    const pad = 8, gap = 14;
    const vw = document.documentElement.clientWidth || innerWidth, vh = innerHeight;
    const w = tip.offsetWidth, h = tip.offsetHeight;
    let x = anchor.x + gap, y = anchor.y + gap;
    if (x + w > vw - pad) x = Math.max(pad, anchor.x - gap - w);
    if (y + h > vh - pad) y = Math.max(pad, anchor.y - gap - h);
    tip.style.left = x + 'px';
    tip.style.top = y + 'px';
  }

  function show(text, { wait = false, seconds = 0 } = {}) {
    ensureBubble();
    clearTimeout(hideTimer);
    tip.style.setProperty('--c', cfg.color);
    tip.style.setProperty('--fs', cfg.fontSize + 'px');
    tip.classList.toggle('outline', !!cfg.outline);
    tip.classList.toggle('wait', wait);
    tip.textContent = text;
    try { host.hidePopover(); host.showPopover(); } catch (_) {}
    place();
    requestAnimationFrame(() => tip && tip.classList.add('show'));
    if (seconds > 0) hideTimer = setTimeout(hide, seconds * 1000);
  }

  function hide() {
    clearTimeout(hideTimer);
    if (!tip) return;
    tip.classList.remove('show');
    const h = host;
    setTimeout(() => { if (h && h === host && tip && !tip.classList.contains('show')) { h.remove(); host = tip = null; } }, 250);
  }

  const visible = () => !!(tip && tip.classList.contains('show'));

  function clean(s) {
    return s
      .replace(/```[a-z]*\n?|```/gi, '')
      .replace(/\*\*(.+?)\*\*/g, '$1')
      .replace(/__(.+?)__/g, '$1')
      .replace(/^\s{0,3}#{1,6}\s+/gm, '')
      .replace(/^\s*[*-]\s+/gm, '• ')
      .replace(/`([^`]+)`/g, '$1')
      .trim();
  }

  async function trigger(x, y, given) {
    const text = (given != null ? given : selText()).slice(0, 6000);
    if (!text) return;
    anchor = { x, y };
    const id = ++reqId;
    // name of the AI that will actually be asked first (the chosen one may have no key yet)
    const first = FK.aiOrder(cfg)[0] || cfg.provider;
    show(FK.AI_PROVIDERS[first].name, { wait: true });
    let res;
    try {
      res = await chrome.runtime.sendMessage({ type: 'fk-ai-ask', text });
    } catch (_) {
      res = { ok: false, error: 'A extensão foi atualizada: recarregue a página.' };
    }
    if (id !== reqId) return; // dismissed with Alt or replaced by a newer question
    if (!res) res = { ok: false, error: 'Sem resposta.' };
    if (res.ok) show(clean(res.text), { seconds: cfg.seconds });
    else if (res.code === 'nokey') show('Configure uma chave de IA nas Opções do Focus Keeper (seção Resposta rápida). A do Groq é grátis.', { seconds: Math.max(cfg.seconds, 5) });
    else show((res.provider || 'IA') + ': ' + (res.error || 'erro'), { seconds: Math.max(cfg.seconds, 5) });
  }

  // ---------------- Alt hides it ----------------
  let swallowAltUp = false;
  addEventListener('keydown', (e) => {
    if (e.key !== 'Alt' || e.repeat) return;
    if (!visible() && !(tip && tip.classList.contains('wait'))) return;
    reqId++;           // also drops an answer that is still on its way
    hide();
    setStealthHighlight(null);
    swallowAltUp = true;
    e.preventDefault();
  }, true);
  addEventListener('keyup', (e) => {
    if (e.key !== 'Alt') return;
    // keeps Windows from moving focus to Chrome's menu when Alt is released
    if (swallowAltUp || altUsed) e.preventDefault();
    swallowAltUp = false;
    altUsed = false;
  }, true);
})();
