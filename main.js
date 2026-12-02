/*
 * Focus Keeper — runs in the page's own JS world (MAIN) at document_start, in every frame.
 * Makes the page believe it is always visible and focused, and keeps animation
 * callbacks alive while the tab is really hidden.
 * Settings arrive from isolated.js through a DOM CustomEvent.
 */
(() => {
  'use strict';

  const CFG = '__fk_cfg_v2';
  const READY = '__fk_ready_v2';
  const STAT = '__fk_stat_v2';

  // Defaults until isolated.js sends the real settings (a few ms after start).
  const state = {
    active: true,
    f: { visibility: true, focus: true, animation: true, lifecycle: true, mouseLeave: false }
  };
  const on = (feature) => state.active && state.f[feature];

  // ---------- native references (taken before any page script runs) ----------
  const W = window;
  const D = Document.prototype;
  const gopd = Object.getOwnPropertyDescriptor;
  const defineProperty = Object.defineProperty;
  const nSetTimeout = W.setTimeout.bind(W);
  const nClearTimeout = W.clearTimeout.bind(W);
  const nNow = performance.now.bind(performance);
  const nHiddenGet = gopd(D, 'hidden').get;
  const nHasFocus = D.hasFocus;
  const realHidden = () => nHiddenGet.call(document);
  const realFocus = () => nHasFocus.call(document);

  // ---------- make patched functions look native to Function.prototype.toString ----------
  const nFnToString = Function.prototype.toString;
  const masks = new WeakMap();
  const mask = (fake, original) => { masks.set(fake, nFnToString.call(original)); return fake; };
  const fakeToString = {
    toString() { return masks.has(this) ? masks.get(this) : nFnToString.call(this); }
  }.toString;
  mask(fakeToString, nFnToString);
  defineProperty(Function.prototype, 'toString', Object.assign(gopd(Function.prototype, 'toString'), { value: fakeToString }));

  function patchGetter(proto, prop, feature, fakeValue) {
    const d = gopd(proto, prop);
    if (!d || typeof d.get !== 'function') return;
    const orig = d.get;
    // object-literal getter so the function's name is "get <prop>", like the native one
    const fake = gopd({
      get [prop]() {
        const real = orig.call(this); // keeps native "Illegal invocation" behaviour
        return on(feature) ? fakeValue : real;
      }
    }, prop).get;
    defineProperty(proto, prop, Object.assign(d, { get: mask(fake, orig) }));
  }

  function patchMethod(obj, prop, makeFake) {
    const d = gopd(obj, prop);
    if (!d || typeof d.value !== 'function') return null;
    const orig = d.value;
    const fake = makeFake(orig);
    defineProperty(obj, prop, Object.assign(d, { value: mask(fake, orig) }));
    return orig;
  }

  // ---------- 1. Page Visibility API ----------
  patchGetter(D, 'hidden', 'visibility', false);
  patchGetter(D, 'visibilityState', 'visibility', 'visible');
  patchGetter(D, 'webkitHidden', 'visibility', false);
  patchGetter(D, 'webkitVisibilityState', 'visibility', 'visible');

  // ---------- 2. Focus ----------
  patchMethod(D, 'hasFocus', (orig) => ({
    hasFocus() {
      const real = orig.call(this);
      return on('focus') ? true : real;
    }
  }).hasFocus);

  // ---------- event blocking ----------
  let blocked = 0;
  let statTimer = 0;
  function reportStat() {
    statTimer = 0;
    W.dispatchEvent(new CustomEvent(STAT, { detail: blocked }));
  }
  function block(e) {
    e.stopImmediatePropagation();
    blocked++;
    if (!statTimer) statTimer = nSetTimeout(reportStat, 1000);
  }

  const isWinOrDoc = (t) => t === W || t === document;
  const isPageRoot = (t) => t === W || t === document || t === document.documentElement || t === document.body;

  // element that lost focus only because the whole window did; its "focus back" is hidden too
  let restoreTarget = null;
  let restoreSeen = 0;

  const handlers = {
    visibilitychange(e) { if (on('visibility') && isWinOrDoc(e.target)) block(e); },
    webkitvisibilitychange(e) { if (on('visibility') && isWinOrDoc(e.target)) block(e); },

    blur(e) {
      if (!on('focus')) return;
      if (isWinOrDoc(e.target)) return block(e);
      if (!realFocus()) { restoreTarget = e.target; restoreSeen = 0; block(e); }
    },
    focusout(e) {
      if (!on('focus')) return;
      if (!isWinOrDoc(e.target) && !realFocus()) { restoreTarget = e.target; restoreSeen = 0; block(e); }
    },
    focus(e) {
      if (!on('focus')) return;
      if (isWinOrDoc(e.target)) return block(e);
      if (restoreTarget) {
        if (e.target === restoreTarget) { block(e); if (++restoreSeen >= 2) restoreTarget = null; }
        else restoreTarget = null;
      }
    },
    focusin(e) {
      if (!on('focus') || !restoreTarget) return;
      if (e.target === restoreTarget) { block(e); if (++restoreSeen >= 2) restoreTarget = null; }
      else restoreTarget = null;
    },

    freeze(e) { if (on('lifecycle') && isWinOrDoc(e.target)) block(e); },
    resume(e) { if (on('lifecycle') && isWinOrDoc(e.target)) block(e); },

    mouseleave(e) { if (on('mouseLeave') && isPageRoot(e.target)) block(e); },
    pointerleave(e) { if (on('mouseLeave') && isPageRoot(e.target)) block(e); },
    mouseout(e) { if (on('mouseLeave') && e.relatedTarget === null) block(e); },
    pointerout(e) { if (on('mouseLeave') && e.relatedTarget === null && e.pointerType === 'mouse') block(e); }
  };

  // Registered at document_start, so these capture listeners run before anything the page adds.
  for (const type of Object.keys(handlers)) {
    W.addEventListener(type, handlers[type], true);
    document.addEventListener(type, handlers[type], true);
  }

  // ---------- 3. Animation keep-alive while really hidden ----------
  // Chrome stops requestAnimationFrame in hidden tabs; players that drive progress or
  // "are you watching?" checks with it would freeze. Fall back to timers when hidden.
  // Visible tabs get a watchdog too: if Chrome stops painting (minimized or fully covered window)
  // without flipping document.hidden, the callback still runs after 250 ms.
  let fakeId = 0x3fffffff;
  const rafTimers = new Map(); // fake id (hidden path, timer fallback) -> timer
  const rafWatch = new Map();  // native id (visible path) -> watchdog timer
  const nCAF = W.cancelAnimationFrame;

  // Hidden tabs throttle page timers to ~1/s. Timers inside a worker are not throttled,
  // so a tiny worker "clock" drives the fake frames at ~30 fps. If the site's CSP forbids
  // blob: workers we fall back to plain (throttled) timers.
  const NWorker = W.Worker;
  const NBlob = W.Blob;
  const nCreateURL = URL.createObjectURL;
  const nRevokeURL = URL.revokeObjectURL;
  const clockQueue = new Map(); // fake id -> callback
  let clock = null;
  let clockBroken = false;
  let clockRunning = false;

  function fallbackToTimers() {
    clockBroken = true;
    clock = null;
    for (const [id, cb] of clockQueue) {
      rafTimers.set(id, nSetTimeout(() => { rafTimers.delete(id); cb(nNow()); }, 16));
    }
    clockQueue.clear();
  }
  function getClock() {
    if (clock || clockBroken || typeof NWorker !== 'function') return clock;
    try {
      const src = 'let t=0;onmessage=e=>{if(e.data){if(!t)t=setInterval(()=>postMessage(0),33)}else{clearInterval(t);t=0}}';
      const url = nCreateURL(new NBlob([src], { type: 'text/javascript' }));
      clock = new NWorker(url);
      nRevokeURL(url);
      clock.onerror = fallbackToTimers;
      clock.onmessage = () => {
        if (!clockQueue.size) { clock.postMessage(0); clockRunning = false; return; }
        const batch = Array.from(clockQueue.values());
        clockQueue.clear();
        const now = nNow();
        for (const cb of batch) { try { cb(now); } catch (err) { nSetTimeout(() => { throw err; }); } }
      };
    } catch (_) {
      clockBroken = true;
      clock = null;
    }
    return clock;
  }
  function hiddenFrame(callback) {
    const id = ++fakeId;
    const c = getClock();
    if (c) {
      clockQueue.set(id, callback);
      if (!clockRunning) { c.postMessage(1); clockRunning = true; }
    } else {
      rafTimers.set(id, nSetTimeout(() => { rafTimers.delete(id); callback(nNow()); }, 16));
    }
    return id;
  }

  const nRAF = patchMethod(W, 'requestAnimationFrame', (orig) => ({
    requestAnimationFrame(callback) {
      if (typeof callback !== 'function' || !on('animation')) return orig.call(W, callback);
      if (realHidden()) return hiddenFrame(callback);
      let done = false;
      const nid = orig.call(W, (ts) => {
        if (done) return;
        done = true;
        nClearTimeout(rafWatch.get(nid));
        rafWatch.delete(nid);
        callback(ts);
      });
      rafWatch.set(nid, nSetTimeout(() => {
        if (done) return;
        done = true;
        rafWatch.delete(nid);
        nCAF.call(W, nid);
        callback(nNow());
      }, 250));
      return nid;
    }
  }).requestAnimationFrame);

  if (nRAF) {
    patchMethod(W, 'cancelAnimationFrame', (orig) => ({
      cancelAnimationFrame(handle) {
        if (clockQueue.delete(handle)) return;
        if (rafTimers.has(handle)) { nClearTimeout(rafTimers.get(handle)); rafTimers.delete(handle); return; }
        if (rafWatch.has(handle)) { nClearTimeout(rafWatch.get(handle)); rafWatch.delete(handle); }
        return orig.call(W, handle);
      }
    }).cancelAnimationFrame);
  }

  const VP = typeof HTMLVideoElement !== 'undefined' ? HTMLVideoElement.prototype : null;
  if (VP && typeof VP.requestVideoFrameCallback === 'function') {
    const vfc = new Map(); // fake id -> { timer } | { native }
    const frames = new WeakMap();
    const nRVFC = VP.requestVideoFrameCallback;

    patchMethod(VP, 'requestVideoFrameCallback', (orig) => ({
      requestVideoFrameCallback(callback) {
        if (!(this instanceof HTMLVideoElement) || typeof callback !== 'function' || !on('animation') || !realHidden()) {
          return orig.call(this, callback);
        }
        const video = this;
        const id = ++fakeId;
        const tick = () => {
          if (!realHidden()) { // tab came back: hand over to the real API
            vfc.set(id, { native: nRVFC.call(video, callback) });
            return;
          }
          if (video.paused || video.ended) { vfc.set(id, { timer: nSetTimeout(tick, 250) }); return; }
          vfc.delete(id);
          const now = nNow();
          const n = (frames.get(video) || 0) + 1;
          frames.set(video, n);
          callback(now, {
            presentationTime: now,
            expectedDisplayTime: now + 16,
            width: video.videoWidth,
            height: video.videoHeight,
            mediaTime: video.currentTime,
            presentedFrames: n,
            processingDuration: 0
          });
        };
        vfc.set(id, { timer: nSetTimeout(tick, 33) });
        return id;
      }
    }).requestVideoFrameCallback);

    patchMethod(VP, 'cancelVideoFrameCallback', (orig) => ({
      cancelVideoFrameCallback(handle) {
        const entry = vfc.get(handle);
        if (!entry) return orig.call(this, handle);
        vfc.delete(handle);
        if (entry.timer) nClearTimeout(entry.timer);
        else if (entry.native != null) orig.call(this, entry.native);
      }
    }).cancelVideoFrameCallback);
  }

  // ---------- settings channel from isolated.js ----------
  W.addEventListener(CFG, (e) => {
    e.stopImmediatePropagation();
    try {
      const cfg = JSON.parse(e.detail);
      state.active = !!cfg.active;
      Object.assign(state.f, cfg.features || {});
    } catch (_) { /* ignore malformed */ }
  }, true);

  W.dispatchEvent(new CustomEvent(READY));
})();
