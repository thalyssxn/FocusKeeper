/* Focus Keeper — service worker */
importScripts('common.js');

const SCRIPT_IDS = ['fk-main', 'fk-isolated'];

async function getSettings() {
  const r = await chrome.storage.local.get('settings');
  return FK.withDefaults(r.settings);
}
async function setSettings(s) {
  await chrome.storage.local.set({ settings: FK.withDefaults(s) });
}

// ---------------- content script registration ----------------
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
function excludePatterns(list) {
  const out = [];
  for (const h of list) {
    if (h === 'file') continue;
    out.push(`*://${h}/*`);
    if (!IPV4.test(h)) out.push(`*://*.${h}/*`);
  }
  return out;
}

let chain = Promise.resolve();
function syncScripts() {
  chain = chain.then(doSync).catch((e) => console.warn('[Focus Keeper] sync failed', e));
  return chain;
}

async function doSync() {
  const s = await getSettings();
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: SCRIPT_IDS });
  if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: existing.map((x) => x.id) });
  if (!s.enabled) return;

  const build = (excludeMatches) => {
    const base = {
      matches: ['<all_urls>'],
      allFrames: true,
      matchOriginAsFallback: true,
      runAt: 'document_start',
      persistAcrossSessions: true
    };
    if (excludeMatches.length) base.excludeMatches = excludeMatches;
    return [
      Object.assign({}, base, { id: 'fk-main', js: ['main.js'], world: 'MAIN' }),
      Object.assign({}, base, { id: 'fk-isolated', js: ['common.js', 'isolated.js'], world: 'ISOLATED' })
    ];
  };

  try {
    await chrome.scripting.registerContentScripts(build(excludePatterns(s.blocklist)));
  } catch (e) {
    // A bad pattern must never leave the extension dead: isolated.js still enforces the lists.
    console.warn('[Focus Keeper] register with excludes failed, retrying without', e);
    await chrome.scripting.registerContentScripts(build([]));
  }
}

// ---------------- badge, title, tab discarding ----------------
async function refreshTab(tab, s) {
  if (!tab || tab.id == null || tab.id < 0) return;
  const host = FK.hostFromUrl(tab.url || '');
  const active = !!host && FK.isActiveForHost(s, host);
  const text = !s.enabled ? 'OFF' : active ? 'ON' : '';
  try {
    await chrome.action.setBadgeText({ tabId: tab.id, text });
    await chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: active ? '#15803d' : '#52525b' });
    if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ tabId: tab.id, color: '#ffffff' });
    await chrome.action.setTitle({
      tabId: tab.id,
      title: !s.enabled ? 'Focus Keeper: desligado'
        : active ? `Focus Keeper: ativo em ${host}`
        : host ? `Focus Keeper: inativo em ${host}` : 'Focus Keeper'
    });
  } catch (_) { /* tab closed meanwhile */ }

  const wantDiscardable = !(s.features.noDiscard && active);
  if (tab.autoDiscardable !== wantDiscardable) {
    chrome.tabs.update(tab.id, { autoDiscardable: wantDiscardable }).catch(() => {});
  }
}

async function refreshAllTabs() {
  const s = await getSettings();
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map((t) => refreshTab(t, s)));
}

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  try { refreshTab(await chrome.tabs.get(tabId), await getSettings()); } catch (_) {}
});
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (info.status === 'loading' && info.url) resetStats(tabId);
  if (info.url || info.status) refreshTab(tab, await getSettings());
});
chrome.tabs.onRemoved.addListener((tabId) => resetStats(tabId));

// ---------------- blocked-event counter (per tab, survives SW restarts) ----------------
let stats = null;
let saveTimer = 0;
async function loadStats() {
  if (!stats) {
    const r = await chrome.storage.session.get('stats');
    stats = r.stats || {};
  }
  return stats;
}
function saveStats() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => chrome.storage.session.set({ stats }), 400);
}
async function resetStats(tabId) {
  await loadStats();
  if (stats[tabId]) { delete stats[tabId]; saveStats(); }
}
async function tabTotal(tabId) {
  await loadStats();
  const frames = stats[tabId] || {};
  return Object.values(frames).reduce((a, b) => a + b, 0);
}

// ---------------- Resposta rápida (Groq / Gemini / OpenRouter) ----------------
const GEMINI = 'https://generativelanguage.googleapis.com/v1beta';
const OPENAI_BASE = {
  groq: 'https://api.groq.com/openai/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  openai: 'https://api.openai.com/v1'
};
const ANTHROPIC = 'https://api.anthropic.com/v1';

async function httpJson(url, { method = 'GET', headers = {}, body, timeoutMs = 30000 } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method,
      headers: Object.assign(body ? { 'Content-Type': 'application/json' } : {}, headers),
      body: body ? JSON.stringify(body) : undefined,
      signal: ctl.signal
    });
    const data = await res.json().catch(() => ({}));
    return { res, data };
  } finally {
    clearTimeout(timer);
  }
}

function authHeaders(provider, key) {
  if (provider === 'gemini') return { 'x-goog-api-key': key };
  if (provider === 'claude') {
    return { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' };
  }
  return Object.assign({ Authorization: 'Bearer ' + key }, provider === 'openrouter' ? { 'X-Title': 'Focus Keeper' } : {});
}

function apiError(res, data) {
  const raw = (data && data.error && (data.error.message || data.error)) || '';
  const msg = typeof raw === 'string' ? raw : JSON.stringify(raw);
  const busy = res.status === 429 || res.status === 402 || res.status >= 500 || res.status === 529 ||
    /overload|high demand|unavailable|capacity|rate limit|quota|credit balance/i.test(msg);
  let text;
  if (res.status === 401 || (res.status === 400 && /api key/i.test(msg))) text = 'chave inválida. Confira nas Opções.';
  else if (res.status === 402 || /credit balance|insufficient_quota|billing|payment/i.test(msg)) text = 'sem saldo na conta da API (esse provedor é pago).';
  else if (res.status === 403) text = 'chave sem permissão para essa API.';
  else if (res.status === 404) text = 'modelo não encontrado. Escolha outro nas Opções.';
  else if (res.status === 429) text = 'limite de uso atingido. Tente de novo em instantes.';
  else if (busy) text = 'em alta demanda no momento.';
  else text = msg ? msg.slice(0, 200) : 'erro ' + res.status;
  return { ok: false, error: text, busy };
}

const stripThinking = (s) => String(s || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

async function askGemini(key, model, prompt, text) {
  const body = (thinking) => {
    const b = {
      systemInstruction: { parts: [{ text: prompt }] },
      contents: [{ role: 'user', parts: [{ text }] }],
      generationConfig: { maxOutputTokens: 2048, temperature: 0.3 }
    };
    if (thinking) b.generationConfig.thinkingConfig = { thinkingLevel: 'low' };
    return b;
  };
  const url = `${GEMINI}/models/${encodeURIComponent(model)}:generateContent`;
  const headers = authHeaders('gemini', key);
  let { res, data } = await httpJson(url, { method: 'POST', headers, body: body(true) });
  if (res.status === 400 && /thinking/i.test((data.error && data.error.message) || '')) {
    ({ res, data } = await httpJson(url, { method: 'POST', headers, body: body(false) }));
  }
  if (!res.ok) return apiError(res, data);
  const cand = data.candidates && data.candidates[0];
  const parts = (cand && cand.content && cand.content.parts) || [];
  const out = parts.filter((p) => !p.thought).map((p) => p.text || '').join('').trim();
  if (!out) {
    if (data.promptFeedback && data.promptFeedback.blockReason) return { ok: false, error: 'a IA se recusou a responder esse trecho.' };
    return { ok: false, error: 'resposta vazia.', busy: true };
  }
  return { ok: true, text: out };
}

async function askOpenAICompat(provider, key, model, prompt, text) {
  const url = OPENAI_BASE[provider] + '/chat/completions';
  const headers = authHeaders(provider, key);
  const base = {
    model,
    messages: [{ role: provider === 'openai' ? 'developer' : 'system', content: prompt }, { role: 'user', content: text }]
  };
  // OpenAI's current models take max_completion_tokens and reject a custom temperature
  if (provider === 'openai') base.max_completion_tokens = 1500;
  else Object.assign(base, { temperature: 0.3, max_tokens: 1500 });
  const body = (extras) => Object.assign({}, base, extras ? extrasFor(provider, model) : {});
  let { res, data } = await httpJson(url, { method: 'POST', headers, body: body(true) });
  // a model that doesn't know the reasoning options: ask again without them
  if (res.status === 400 && /reasoning|unsupported|not supported|unrecognized/i.test(JSON.stringify(data.error || ''))) {
    ({ res, data } = await httpJson(url, { method: 'POST', headers, body: body(false) }));
  }
  if (!res.ok) return apiError(res, data);
  const msg = data.choices && data.choices[0] && data.choices[0].message;
  const out = stripThinking(msg && msg.content);
  if (!out) return { ok: false, error: 'resposta vazia.', busy: true };
  return { ok: true, text: out };
}

function extrasFor(provider, model) {
  if (provider === 'groq' && /gpt-oss/.test(model)) return { reasoning_effort: 'low', include_reasoning: false };
  if (provider === 'groq' && /qwen3/.test(model)) return { reasoning_effort: 'none' };
  if (provider === 'openrouter') return { reasoning: { effort: 'low', exclude: true } };
  if (provider === 'openai') return { reasoning_effort: 'low' };
  return {};
}

async function askClaude(key, model, prompt, text) {
  const { res, data } = await httpJson(ANTHROPIC + '/messages', {
    method: 'POST',
    headers: authHeaders('claude', key),
    body: { model, max_tokens: 1024, system: prompt, messages: [{ role: 'user', content: text }] }
  });
  if (!res.ok) return apiError(res, data);
  const out = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
  if (!out) return { ok: false, error: 'resposta vazia.', busy: true };
  return { ok: true, text: out };
}

async function askProvider(cfg, provider, text) {
  const key = cfg.keys[provider], model = cfg.models[provider];
  try {
    if (provider === 'gemini') return await askGemini(key, model, cfg.prompt, text);
    if (provider === 'claude') return await askClaude(key, model, cfg.prompt, text);
    return await askOpenAICompat(provider, key, model, cfg.prompt, text);
  } catch (e) {
    return { ok: false, error: e && e.name === 'AbortError' ? 'demorou demais para responder.' : 'sem conexão.', busy: true };
  }
}

async function aiAsk(text) {
  const cfg = FK.aiWithDefaults((await chrome.storage.local.get('ai')).ai);
  const usable = FK.aiOrder(cfg);
  if (!usable.length) return { ok: false, code: 'nokey' };
  let first = null;
  for (const p of usable) {
    const r = await askProvider(cfg, p, text);
    r.provider = FK.AI_PROVIDERS[p].name;
    if (r.ok) return r;
    if (!first) first = r;
  }
  if (usable.length > 1) first.error += ' (as outras IAs também falharam)';
  return first;
}

async function aiModels(provider, apiKey) {
  try {
    if (provider === 'gemini') {
      const { res, data } = await httpJson(GEMINI + '/models?pageSize=200', { headers: authHeaders('gemini', apiKey), timeoutMs: 15000 });
      if (!res.ok) return apiError(res, data);
      const models = (data.models || [])
        .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent') && /gemini/i.test(m.name))
        .map((m) => ({ id: m.name.replace(/^models\//, ''), name: m.displayName || m.name }));
      return { ok: true, models };
    }
    if (provider === 'claude') {
      const { res, data } = await httpJson(ANTHROPIC + '/models?limit=100', { headers: authHeaders('claude', apiKey), timeoutMs: 15000 });
      if (!res.ok) return apiError(res, data);
      return { ok: true, models: (data.data || []).map((m) => ({ id: m.id, name: m.display_name || m.id })) };
    }
    const { res, data } = await httpJson(OPENAI_BASE[provider] + '/models', { headers: authHeaders(provider, apiKey), timeoutMs: 15000 });
    if (!res.ok) return apiError(res, data);
    let ids = (data.data || []).map((m) => m.id);
    if (provider === 'openrouter') ids = ['openrouter/free'].concat(ids.filter((id) => id.endsWith(':free')));
    else ids = ids.filter((id) => !/whisper|tts|guard|playai|orpheus|safeguard|embedding|dall-e|image|audio|realtime|transcribe|moderation|search|computer|davinci|babbage|codex|sora/i.test(id));
    // OpenRouter lists models without a key: also check the key itself
    if (provider === 'openrouter') {
      const k = await httpJson('https://openrouter.ai/api/v1/key', { headers: authHeaders(provider, apiKey), timeoutMs: 15000 });
      if (!k.res.ok) return apiError(k.res, k.data);
    }
    return { ok: true, models: ids.map((id) => ({ id, name: id })) };
  } catch (_) {
    return { ok: false, error: 'sem conexão.' };
  }
}

// ---------------- messages from popup / content scripts ----------------
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (!msg || typeof msg.type !== 'string') return;

  if (msg.type === 'fk-stat' && sender.tab) {
    loadStats().then(() => {
      const t = (stats[sender.tab.id] ||= {});
      t[sender.frameId || 0] = msg.count;
      saveStats();
    });
    return;
  }
  if (msg.type === 'fk-ai-ask' && typeof msg.text === 'string') {
    aiAsk(msg.text.slice(0, 6000)).then(respond);
    return true;
  }
  if (msg.type === 'fk-ai-models' && typeof msg.apiKey === 'string' && FK.AI_PROVIDERS[msg.provider]) {
    aiModels(msg.provider, msg.apiKey.trim()).then(respond);
    return true;
  }
  if (msg.type === 'fk-mini-closed') {
    chrome.storage.local.set({ miniOpen: false });
    chrome.storage.session.remove('miniTab');
    return;
  }
  if (msg.type === 'fk-mini-toggle') {
    const tabId = msg.tabId != null ? msg.tabId : sender.tab && sender.tab.id;
    if (tabId == null) miniToggle();
    else chrome.tabs.get(tabId).then((t) => miniToggle(t)).catch(() => miniToggle());
    return;
  }
  if (msg.type === 'fk-get-stats') {
    tabTotal(msg.tabId).then((total) => respond({ total }));
    return true;
  }
});

// ---------------- floating mini window ----------------
// Sites like Google, YouTube and Spotify forbid being shown in frames (X-Frame-Options /
// CSP frame-ancestors). Strip those headers ONLY for frames loaded by this extension's own
// pages (the mini browser); normal browsing keeps the protection.
const FRAME_RULE = {
  id: 2,
  priority: 1,
  action: {
    type: 'modifyHeaders',
    responseHeaders: [
      { header: 'x-frame-options', operation: 'remove' },
      { header: 'content-security-policy', operation: 'remove' }
    ]
  },
  condition: { initiatorDomains: [chrome.runtime.id], resourceTypes: ['sub_frame'] }
};
async function ensureFrameRule() {
  try {
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [1, 2], addRules: [FRAME_RULE] });
  } catch (e) {
    console.warn('[Focus Keeper] frame rule failed', e);
  }
}
ensureFrameRule(); // session rules vanish on browser restart; cheap to re-apply on every wake

// miniOpen (local): the user wants the window visible. miniTab (session): tab currently hosting it.
async function miniGet() {
  const [l, s] = await Promise.all([
    chrome.storage.local.get(['miniOpen', 'miniPrefs']),
    chrome.storage.session.get('miniTab')
  ]);
  return { open: !!l.miniOpen, follow: !(l.miniPrefs && l.miniPrefs.follow === false), tab: s.miniTab ?? null };
}

async function miniShowIn(tabId) {
  const msg = { type: 'fk-mini', action: 'show' };
  // other content scripts also listen for messages, so only an {ok:true} answer means overlay.js is there
  const send = () => chrome.tabs.sendMessage(tabId, msg, { frameId: 0 }).then((r) => !!(r && r.ok), () => false);
  if (!(await send())) {
    try {
      await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: ['overlay.js'] });
    } catch (e) {
      return false; // chrome:// pages, Web Store, PDF viewer...
    }
    if (!(await send())) return false;
  }
  await chrome.storage.session.set({ miniTab: tabId });
  return true;
}

function miniHideIn(tabId) {
  if (tabId == null) return Promise.resolve();
  return chrome.tabs.sendMessage(tabId, { type: 'fk-mini', action: 'hide' }, { frameId: 0 }).catch(() => {});
}

async function flashBadge(tabId, title) {
  try {
    await chrome.action.setBadgeText({ tabId, text: '!' });
    await chrome.action.setBadgeBackgroundColor({ tabId, color: '#b45309' });
    await chrome.action.setTitle({ tabId, title });
    setTimeout(async () => { try { refreshTab(await chrome.tabs.get(tabId), await getSettings()); } catch (_) {} }, 4000);
  } catch (_) {}
}

async function activeTab() {
  let [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!t) [t] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!t) [t] = await chrome.tabs.query({ active: true });
  return t;
}

async function miniOpen(tab) {
  await chrome.storage.local.set({ miniOpen: true });
  if (!tab) tab = await activeTab();
  if (!tab) return;
  const ok = await miniShowIn(tab.id);
  if (!ok) flashBadge(tab.id, 'O Chrome não deixa a telinha aparecer nesta página. Ela aparece quando você abrir um site.');
}

async function miniClose() {
  const m = await miniGet();
  await chrome.storage.local.set({ miniOpen: false });
  await chrome.storage.session.remove('miniTab');
  await miniHideIn(m.tab);
}

let lastToggle = 0;
async function miniToggle(tab) {
  // the real shortcut and the in-page fallback can both fire for one key press
  if (Date.now() - lastToggle < 500) return;
  lastToggle = Date.now();
  const m = await miniGet();
  if (!tab) tab = await activeTab();
  // "open" but not on this tab (e.g. follow is off) -> bring it here instead of closing
  if (m.open && tab && m.tab !== tab.id && !m.follow) {
    await miniHideIn(m.tab);
    if (!(await miniShowIn(tab.id))) flashBadge(tab.id, 'O Chrome não deixa a telinha aparecer nesta página.');
    return;
  }
  if (m.open) await miniClose();
  else await miniOpen(tab);
}

// follow the user across tabs/windows
async function miniFollow(tabId) {
  const m = await miniGet();
  if (!m.open || !m.follow || m.tab === tabId) return;
  await miniHideIn(m.tab);
  await chrome.storage.session.remove('miniTab');
  await miniShowIn(tabId);
}
chrome.tabs.onActivated.addListener(({ tabId }) => { miniFollow(tabId); });
chrome.windows.onFocusChanged.addListener(async (windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  const [t] = await chrome.tabs.query({ active: true, windowId });
  if (t) miniFollow(t.id);
});
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (info.status !== 'complete') return;
  const m = await miniGet();
  if (!m.open) return;
  // the page navigated and took the window with it: put it back
  if (tabId === m.tab || (m.follow && tab.active && m.tab == null)) miniShowIn(tabId);
});
chrome.tabs.onRemoved.addListener(async (tabId) => {
  const m = await miniGet();
  if (m.tab === tabId) chrome.storage.session.remove('miniTab');
});

// ---------------- Modo Stealth ----------------
// Applied by stealth.js in every page and frame (Chrome ignores ::selection rules injected with
// scripting.insertCSS when painting, so it has to be a stylesheet adopted by the document).
async function stealthSettings() {
  return FK.stealthWithDefaults((await chrome.storage.local.get('stealth')).stealth);
}

// ---------------- keyboard shortcuts ----------------
chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command === 'toggle-mini') { miniToggle(tab); return; }
  if (command === 'toggle-stealth') {
    const st = await stealthSettings();
    st.enabled = !st.enabled;
    await chrome.storage.local.set({ stealth: st });
    return;
  }
  const s = await getSettings();
  if (command === 'toggle-global') {
    s.enabled = !s.enabled;
    await setSettings(s);
    return;
  }
  if (command === 'toggle-site') {
    if (!tab) [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const host = tab && FK.hostFromUrl(tab.url || '');
    if (!host) return;
    await setSettings(FK.toggleSite(s, host));
  }
});

// ---------------- lifecycle ----------------
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.settings) {
    syncScripts();
    refreshAllTabs();
  }
});

chrome.runtime.onInstalled.addListener(async () => {
  // 2.4.x shipped "select and release" as the default trigger; Alt + select is the new default
  const a = (await chrome.storage.local.get('ai')).ai;
  if (a && (!a.trigger || a.trigger === 'release') && !a.triggerChosen) {
    await chrome.storage.local.set({ ai: Object.assign({}, a, { trigger: 'alt' }) });
  }
  const r = await chrome.storage.local.get('settings');
  await chrome.storage.local.set({ settings: FK.withDefaults(r.settings) }); // fills new defaults on update
  await syncScripts();
  refreshAllTabs();
});

chrome.runtime.onStartup.addListener(async () => {
  syncScripts();
  refreshAllTabs();
});
