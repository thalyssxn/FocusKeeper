/* Shared between the service worker, the isolated content script, popup and options. */
(function (root) {
  'use strict';

  const DEFAULTS = Object.freeze({
    enabled: true,
    // 'all' = runs everywhere except the blocklist; 'allowlist' = runs only on listed sites
    mode: 'all',
    blocklist: [],
    allowlist: [],
    features: {
      visibility: true,   // document.hidden / visibilityState + visibilitychange
      focus: true,        // document.hasFocus() + window blur/focus + blur caused by leaving the window
      animation: true,    // keeps requestAnimationFrame / requestVideoFrameCallback alive in hidden tabs
      lifecycle: true,    // blocks freeze/resume page-lifecycle events
      mouseLeave: false,  // blocks "cursor left the page" detection
      noDiscard: true     // stops Chrome from discarding the tab to save memory
    }
  });

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  // "Resposta rápida": hold/drag the right mouse button on text -> Gemini -> transparent bubble
  // AI providers for "Resposta rápida". Groq and OpenRouter speak the OpenAI chat format.
  const AI_PROVIDERS = Object.freeze({
    groq: { name: 'Groq', keyUrl: 'https://console.groq.com/keys', defaultModel: 'openai/gpt-oss-120b' },
    gemini: { name: 'Gemini', keyUrl: 'https://aistudio.google.com/apikey', defaultModel: 'gemini-3.6-flash' },
    openrouter: { name: 'OpenRouter', keyUrl: 'https://openrouter.ai/keys', defaultModel: 'openrouter/free' },
    // paid: billed per use on the user's own account, off by default
    claude: { name: 'Claude', keyUrl: 'https://console.anthropic.com/settings/keys', defaultModel: 'claude-haiku-5-5', paid: true },
    openai: { name: 'ChatGPT', keyUrl: 'https://platform.openai.com/api-keys', defaultModel: 'gpt-5-mini', paid: true }
  });
  const AI_ORDER = ['groq', 'gemini', 'openrouter', 'claude', 'openai'];

  const AI_DEFAULTS = Object.freeze({
    enabled: true,
    provider: 'groq',    // tried first
    fallback: true,      // busy / out of quota -> try the other providers that have a key
    keys: { groq: '', gemini: '', openrouter: '', claude: '', openai: '' },
    models: { groq: 'openai/gpt-oss-120b', gemini: 'gemini-3.6-flash', openrouter: 'openrouter/free', claude: 'claude-haiku-5-5', openai: 'gpt-5-mini' },
    use: { groq: true, gemini: true, openrouter: true, claude: false, openai: false },
    // 'alt' = hold Alt and select with the left button; 'release' = any left-button selection;
    // 'hold' = select, stay still holdMs, release; 'right' = hold/drag the right button
    trigger: 'alt',
    seconds: 4,          // how long the answer stays on screen
    holdMs: 400,         // 'hold': time standing still before releasing; 'right': time holding the button
    fontSize: 15,
    color: '#ffffff',
    outline: true,       // dark outline around the letters, readable on any background
    prompt: 'Responda de forma direta e curta, em português do Brasil. Se for uma pergunta, dê a resposta; se for um termo ou trecho, explique em poucas frases. Não use markdown.'
  });
  function aiWithDefaults(stored) {
    const a = Object.assign(clone(AI_DEFAULTS), stored || {});
    a.triggerChosen = !!a.triggerChosen;
    a.keys = Object.assign(clone(AI_DEFAULTS.keys), (stored && stored.keys) || {});
    a.models = Object.assign(clone(AI_DEFAULTS.models), (stored && stored.models) || {});
    a.use = Object.assign(clone(AI_DEFAULTS.use), (stored && stored.use) || {});
    // up to 2.5 there was a single Gemini key/model
    if (stored && stored.apiKey && !a.keys.gemini) a.keys.gemini = stored.apiKey;
    if (stored && stored.model && !(stored.models && stored.models.gemini)) a.models.gemini = stored.model;
    delete a.apiKey;
    delete a.model;
    for (const p of AI_ORDER) {
      a.keys[p] = String(a.keys[p] || '').trim();
      const m = String(a.models[p] || '').trim();
      a.models[p] = /^[\w.\-/:]+$/.test(m) ? m : AI_PROVIDERS[p].defaultModel;
      a.use[p] = !!a.use[p];
    }
    if (!AI_ORDER.includes(a.provider) || !a.use[a.provider]) a.provider = AI_ORDER.find((p) => a.use[p]) || AI_DEFAULTS.provider;
    a.fallback = a.fallback !== false;
    a.seconds = Math.min(60, Math.max(1, Number(a.seconds) || AI_DEFAULTS.seconds));
    a.holdMs = Math.min(2000, Math.max(150, Number(a.holdMs) || AI_DEFAULTS.holdMs));
    a.fontSize = Math.min(28, Math.max(10, Number(a.fontSize) || AI_DEFAULTS.fontSize));
    if (!/^#[0-9a-f]{6}$/i.test(a.color)) a.color = AI_DEFAULTS.color;
    if (!['alt', 'release', 'hold', 'right'].includes(a.trigger)) a.trigger = AI_DEFAULTS.trigger;
    if (!String(a.prompt || '').trim()) a.prompt = AI_DEFAULTS.prompt;
    return a;
  }

  function withDefaults(stored) {
    const s = Object.assign(clone(DEFAULTS), stored || {});
    s.features = Object.assign(clone(DEFAULTS.features), (stored && stored.features) || {});
    if (s.mode !== 'all' && s.mode !== 'allowlist') s.mode = 'all';
    s.blocklist = cleanList(s.blocklist);
    s.allowlist = cleanList(s.allowlist);
    return s;
  }

  const HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

  /** "https://www.YouTube.com/watch?v=1" -> "youtube.com"; returns '' if invalid. */
  function normalizeHost(input) {
    if (!input) return '';
    let h = String(input).trim().toLowerCase();
    h = h.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');  // scheme
    h = h.replace(/^\*\./, '');                     // leading wildcard
    h = h.split(/[\/?#]/)[0];                       // path, query, hash
    h = h.replace(/^[^@]*@/, '');                   // credentials
    h = h.replace(/:\d+$/, '');                     // port
    h = h.replace(/\.$/, '');
    h = h.replace(/^www\./, '');
    return HOST_RE.test(h) ? h : '';
  }

  function cleanList(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const item of list) {
      const h = normalizeHost(item);
      if (h && !out.includes(h)) out.push(h);
    }
    return out.sort();
  }

  /** true if host equals an entry or is a subdomain of one */
  function hostInList(host, list) {
    host = normalizeHost(host);
    if (!host) return false;
    return list.some((e) => host === e || host.endsWith('.' + e));
  }

  /** The entry that matches this host (so the popup can remove the right one). */
  function matchingEntry(host, list) {
    host = normalizeHost(host);
    return list.find((e) => host === e || host.endsWith('.' + e)) || null;
  }

  function isActiveForHost(settings, host) {
    if (!settings.enabled) return false;
    if (!host) return false;
    if (hostInList(host, settings.blocklist)) return false;
    if (settings.mode === 'allowlist') return hostInList(host, settings.allowlist);
    return true;
  }

  /** Flips the state of one site and returns the new settings object. */
  function toggleSite(settings, host) {
    const s = withDefaults(settings);
    host = normalizeHost(host) || (host === 'file' ? 'file' : '');
    if (!host) return s;
    const covers = (e) => host === e || host.endsWith('.' + e);
    const activeNow = isActiveForHost(Object.assign({}, s, { enabled: true }), host);
    if (activeNow) {
      if (s.mode === 'allowlist') s.allowlist = s.allowlist.filter((e) => !covers(e));
      else s.blocklist = cleanList(s.blocklist.concat(host));
    } else {
      s.blocklist = s.blocklist.filter((e) => !covers(e));
      if (s.mode === 'allowlist' && !hostInList(host, s.allowlist)) s.allowlist = cleanList(s.allowlist.concat(host));
    }
    return s;
  }

  // Modo Stealth: hide the blue selection highlight
  const STEALTH_DEFAULTS = Object.freeze({
    enabled: false,
    scope: 'all',        // 'all' = every selection; 'alt' = only the Alt selection sent to the AI
    style: 'invisible'   // 'invisible' = no highlight at all; 'subtle' = faint gray
  });
  function stealthWithDefaults(stored) {
    const s = Object.assign(clone(STEALTH_DEFAULTS), stored || {});
    s.enabled = !!s.enabled;
    if (s.scope !== 'all' && s.scope !== 'alt') s.scope = STEALTH_DEFAULTS.scope;
    if (s.style !== 'invisible' && s.style !== 'subtle') s.style = STEALTH_DEFAULTS.style;
    return s;
  }
  const SUBTLE_BG = 'rgba(128, 128, 128, 0.18)';
  /** User-origin CSS for the current Stealth settings ('' when nothing to inject). */
  function stealthCss(s) {
    s = stealthWithDefaults(s);
    if (!s.enabled) return '';
    // the Alt selection in 'alt' scope is drawn as a named highlight instead of a real selection
    const hl = `::highlight(fk-stealth) { background-color: ${s.style === 'subtle' ? SUBTLE_BG : 'transparent'} !important; color: inherit !important; }`;
    if (s.scope === 'alt') return hl;
    const bg = s.style === 'subtle' ? SUBTLE_BG : 'transparent';
    return `::selection { background-color: ${bg} !important; color: inherit !important; text-shadow: none !important; }\n` + hl;
  }

  /** Providers to ask, in order: the chosen one, then (if fallback) the others that are on and have a key. */
  function aiOrder(a) {
    const rest = a.fallback ? AI_ORDER.filter((p) => p !== a.provider) : [];
    return [a.provider].concat(rest).filter((p) => a.use[p] && a.keys[p]);
  }

  function hostFromUrl(url) {
    try {
      const u = new URL(url);
      if (u.protocol !== 'http:' && u.protocol !== 'https:' && u.protocol !== 'file:') return '';
      if (u.protocol === 'file:') return 'file';
      return normalizeHost(u.hostname);
    } catch (_) { return ''; }
  }

  root.FK = { DEFAULTS, withDefaults, normalizeHost, cleanList, hostInList, matchingEntry, isActiveForHost, hostFromUrl, toggleSite, AI_DEFAULTS, AI_PROVIDERS, AI_ORDER, aiWithDefaults, aiOrder, STEALTH_DEFAULTS, stealthWithDefaults, stealthCss };
})(typeof globalThis !== 'undefined' ? globalThis : self);
