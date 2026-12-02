/* Focus Keeper — mini browser shown inside the floating window (overlay.js) */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);

  const DEFAULT_FAVS = [
    { name: 'Google', url: 'https://www.google.com/webhp?igu=1' },
    { name: 'YouTube', url: 'https://www.youtube.com/' },
    { name: 'YT Music', url: 'https://music.youtube.com/' },
    { name: 'Spotify', url: 'https://open.spotify.com/' },
    { name: 'ChatGPT', url: 'https://chatgpt.com/' },
    { name: 'Gemini', url: 'https://gemini.google.com/app' },
    { name: 'Claude', url: 'https://claude.ai/new' },
    { name: 'WhatsApp', url: 'https://web.whatsapp.com/' }
  ];
  const FAVS_VERSION = 2;
  // v2: the AI assistants take the places of Twitch, SoundCloud and Deezer
  const AI_FAVS = DEFAULT_FAVS.slice(4, 7);
  const RETIRED = ['twitch.tv', 'soundcloud.com', 'deezer.com'];
  // hosts whose own favicon lookup fails -> use the main site's icon
  const ICON_HOST = { 'web.whatsapp.com': 'whatsapp.com' };

  const FRAME_ALLOW = 'autoplay; encrypted-media; fullscreen; picture-in-picture; clipboard-read; clipboard-write; ' +
    'microphone; camera; display-capture; geolocation; web-share; storage-access';

  let favs = [];
  let tabs = [];      // { id, url, title, history: [], idx, frame, replaceNext, playing }
  let activeId = null;
  let nextId = 1;

  // ---------------- helpers ----------------
  function toUrl(input) {
    const q = input.trim();
    if (!q) return '';
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(q)) return q;
    if (/^(localhost|[\w-]+(\.[\w-]+)+)(:\d+)?([/?#].*)?$/i.test(q) && !/\s/.test(q)) return 'https://' + q;
    return 'https://www.google.com/search?igu=1&q=' + encodeURIComponent(q);
  }
  function hostOf(url) {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch (_) { return ''; }
  }
  function prettyUrl(url) {
    if (!url) return '';
    try {
      const u = new URL(url);
      if (/google\.[a-z.]+$/.test(u.hostname) && u.pathname === '/search' && u.searchParams.get('q')) return u.searchParams.get('q');
      if (/google\.[a-z.]+$/.test(u.hostname) && u.pathname === '/webhp') return '';
      return url;
    } catch (_) { return url; }
  }
  function letterColor(s) {
    let h = 0;
    for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360;
    return `hsl(${h} 65% 62%)`;
  }
  function iconEl(url, name, size) {
    const host = ICON_HOST[hostOf(url)] || hostOf(url);
    const img = document.createElement('img');
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.src = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=${size}`;
    img.onerror = () => {
      const l = document.createElement('div');
      l.className = 'letter';
      l.textContent = (name || host || '?').trim().charAt(0).toUpperCase();
      l.style.background = letterColor(host || name || '?');
      img.replaceWith(l);
    };
    return img;
  }
  const current = () => tabs.find((t) => t.id === activeId);

  // YouTube: reopen the video where it was when the window moved to another tab
  function withTime(url, time) {
    if (!url || !(time > 3)) return url;
    try {
      const u = new URL(url);
      if (!/(^|\.)youtube\.com$/.test(u.hostname) || u.pathname !== '/watch') return url;
      u.searchParams.set('t', Math.floor(time) + 's');
      return u.toString();
    } catch (_) { return url; }
  }

  // ---------------- persistence ----------------
  let saveTimer = 0;
  function saveState() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      chrome.storage.local.set({
        panelState: {
          tabs: tabs.map((t) => ({ url: t.url || '', title: t.title || '', time: t.time || 0 })),
          active: Math.max(0, tabs.findIndex((t) => t.id === activeId))
        }
      });
    }, 300);
  }
  function saveFavs() { chrome.storage.local.set({ panelFavs: favs, panelFavsVersion: FAVS_VERSION }); }

  function migrateFavs(list) {
    let k = 0;
    const out = list.map((f) => (RETIRED.includes(hostOf(f.url)) && k < AI_FAVS.length ? AI_FAVS[k++] : f));
    for (const a of AI_FAVS) if (!out.some((f) => hostOf(f.url) === hostOf(a.url))) out.push(a);
    return out;
  }

  // ---------------- tabs ----------------
  function makeTab(url, title) {
    const t = { id: nextId++, url: url || '', title: title || '', history: url ? [url] : [], idx: url ? 0 : -1, frame: null, awaitDoc: false, playing: false, loaded: false, time: 0 };
    tabs.push(t);
    return t;
  }

  function ensureFrame(t) {
    if (t.frame) return t.frame;
    const f = document.createElement('iframe');
    f.setAttribute('allow', FRAME_ALLOW);
    f.setAttribute('allowfullscreen', '');
    f.addEventListener('load', () => { if (t.id === activeId) $('progress').classList.remove('loading'); });
    $('views').appendChild(f);
    t.frame = f;
    return f;
  }

  function load(t, url) {
    const f = ensureFrame(t);
    t.loaded = true;
    if (t.id === activeId) $('progress').classList.add('loading');
    f.src = url;
  }

  function navigate(url) {
    if (!url) return;
    let t = current();
    if (!t) t = makeTab();
    t.history = t.history.slice(0, t.idx + 1);
    t.history.push(url);
    t.idx = t.history.length - 1;
    t.url = url;
    t.title = t.title || hostOf(url);
    t.awaitDoc = true;
    load(t, url);
    activate(t.id);
    saveState();
  }

  function travel(delta) {
    const t = current();
    if (!t) return;
    const i = t.idx + delta;
    if (i < 0 || i >= t.history.length) return;
    t.idx = i;
    t.url = t.history[i];
    t.awaitDoc = true;
    load(t, t.url);
    render();
  }

  function activate(id) {
    activeId = id;
    const t = current();
    if (t && t.url && !t.loaded) load(t, t.url); // restored tabs load only when opened
    render();
    saveState();
  }

  function closeTab(id) {
    const i = tabs.findIndex((t) => t.id === id);
    if (i < 0) return;
    const [t] = tabs.splice(i, 1);
    if (t.frame) { t.frame.src = 'about:blank'; t.frame.remove(); }
    if (!tabs.length) makeTab();
    if (activeId === id) activeId = tabs[Math.min(i, tabs.length - 1)].id;
    render();
    saveState();
  }

  function newTab() {
    const t = makeTab();
    activate(t.id);
    $('homeSearch').focus();
  }

  // messages from panelbridge.js inside each frame
  window.addEventListener('message', (e) => {
    const d = e.data;
    if (!d || d.__fkPanel !== 1) return;
    const t = tabs.find((x) => x.frame && x.frame.contentWindow === e.source);
    if (!t) return;
    if (d.type === 'media') { t.time = Number(d.time) || 0; saveState(); return; }
    if (d.type === 'open') {
      // a link/form inside the page: load it ourselves so protected sites still open here
      if (typeof d.url === 'string' && /^https?:/i.test(d.url)) {
        if (t.id !== activeId) activate(t.id);
        navigate(d.url);
      }
      return;
    }
    if (d.type !== 'nav') return;
    if (typeof d.url === 'string' && d.url && d.url !== 'about:blank') {
      // The first document after our own navigation (back/forward/typed URL) and early
      // redirect-like URL changes replace the current entry; anything else is a new entry.
      const ours = d.newDoc && t.awaitDoc;
      if (d.newDoc) t.awaitDoc = false;
      if (d.url !== t.url) {
        t.time = 0;
        const replace = t.idx >= 0 && (ours || (!d.newDoc && d.fresh));
        if (replace) t.history[t.idx] = d.url;
        else {
          t.history = t.history.slice(0, t.idx + 1);
          t.history.push(d.url);
          t.idx = t.history.length - 1;
        }
        t.url = d.url;
      }
    }
    if (d.title) t.title = d.title;
    t.playing = !!d.playing;
    render();
    saveState();
  });

  // ---------------- rendering ----------------
  function renderTabs() {
    const box = $('tabs');
    box.textContent = '';
    for (const t of tabs) {
      const el = document.createElement('div');
      el.className = 'tab' + (t.id === activeId ? ' active' : '') + (t.playing ? ' audible' : '');
      el.title = t.title || t.url || 'Nova aba';
      if (t.url) el.appendChild(iconEl(t.url, t.title, 32));
      else {
        const ph = document.createElement('img');
        ph.src = 'icons/icon16.png';
        ph.alt = '';
        el.appendChild(ph);
      }
      const title = document.createElement('span');
      title.className = 'title';
      title.textContent = t.title || (t.url ? hostOf(t.url) : 'Nova aba');
      el.appendChild(title);
      const x = document.createElement('button');
      x.className = 'icon-btn close';
      x.title = 'Fechar aba';
      x.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>';
      x.addEventListener('click', (ev) => { ev.stopPropagation(); closeTab(t.id); });
      el.appendChild(x);
      el.addEventListener('click', () => activate(t.id));
      el.addEventListener('auxclick', (ev) => { if (ev.button === 1) closeTab(t.id); });
      box.appendChild(el);
      if (t.id === activeId) requestAnimationFrame(() => el.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
    }
  }

  function renderTiles() {
    const box = $('tiles');
    box.textContent = '';
    favs.forEach((f, i) => {
      const el = document.createElement('button');
      el.className = 'tile';
      el.title = f.url;
      const ico = document.createElement('div');
      ico.className = 'ico';
      ico.appendChild(iconEl(f.url, f.name, 64));
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = f.name;
      const del = document.createElement('span');
      del.className = 'del';
      del.title = 'Remover';
      del.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>';
      del.addEventListener('click', (ev) => {
        ev.stopPropagation();
        favs.splice(i, 1);
        saveFavs();
        renderTiles();
      });
      el.append(ico, name, del);
      el.addEventListener('click', () => navigate(f.url));
      box.appendChild(el);
    });
    const add = document.createElement('button');
    add.className = 'tile add';
    add.innerHTML = '<div class="ico"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></div><span class="name">Adicionar</span>';
    add.addEventListener('click', () => {
      $('addFav').hidden = false;
      $('favName').focus();
    });
    box.appendChild(add);
  }

  function render() {
    const t = current();
    document.body.classList.toggle('multi', tabs.length > 1);
    renderTabs();
    for (const x of tabs) if (x.frame) x.frame.classList.toggle('active', x.id === activeId && !!x.url);
    const showHome = !t || !t.url;
    $('home').classList.toggle('show', showHome);
    if (document.activeElement !== $('url')) $('url').value = t ? prettyUrl(t.url) : '';
    $('back').disabled = !t || t.idx <= 0;
    $('forward').disabled = !t || t.idx >= t.history.length - 1;
    $('reload').disabled = showHome;
    $('popout').disabled = showHome;
    $('star').disabled = showHome;
    const starred = !!t && !!t.url && favs.some((f) => hostOf(f.url) === hostOf(t.url));
    $('star').classList.toggle('on', starred);
    $('star').title = starred ? 'Remover dos favoritos' : 'Favoritar';
    if (showHome) $('progress').classList.remove('loading');
  }

  // ---------------- UI events ----------------
  $('urlForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const url = toUrl($('url').value);
    $('url').blur();
    navigate(url);
  });
  $('url').addEventListener('focus', () => {
    const t = current();
    if (t && t.url) $('url').value = t.url;
    $('url').select();
  });
  $('url').addEventListener('blur', () => { const t = current(); $('url').value = t ? prettyUrl(t.url) : ''; });
  $('url').addEventListener('keydown', (e) => { if (e.key === 'Escape') $('url').blur(); });

  $('homeForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const url = toUrl($('homeSearch').value);
    $('homeSearch').value = '';
    navigate(url);
  });

  $('back').addEventListener('click', () => travel(-1));
  $('forward').addEventListener('click', () => travel(1));
  $('reload').addEventListener('click', () => {
    const t = current();
    if (!t || !t.frame) return;
    $('progress').classList.add('loading');
    try { t.frame.contentWindow.postMessage({ __fkPanel: 1, type: 'reload' }, '*'); } catch (_) {}
    // fallback when the bridge is not running in that page
    const before = t.url;
    setTimeout(() => { if ($('progress').classList.contains('loading') && t.url === before) load(t, t.url); }, 1500);
  });
  $('popout').addEventListener('click', () => {
    const t = current();
    if (t && t.url) chrome.tabs.create({ url: t.url.replace(/([?&])igu=1&?/, '$1').replace(/[?&]$/, '') });
  });
  $('star').addEventListener('click', () => {
    const t = current();
    if (!t || !t.url) return;
    const h = hostOf(t.url);
    if (favs.some((f) => hostOf(f.url) === h)) favs = favs.filter((f) => hostOf(f.url) !== h);
    else favs.push({ name: (t.title || h).split(/ [-–|·] /)[0].slice(0, 24), url: t.url });
    saveFavs();
    renderTiles();
    render();
  });
  $('newTab').addEventListener('click', newTab);

  $('favCancel').addEventListener('click', () => { $('addFav').hidden = true; });
  $('addFav').addEventListener('submit', (e) => {
    e.preventDefault();
    const url = toUrl($('favUrl').value);
    if (!url || url.includes('google.com/search')) { $('favUrl').focus(); return; }
    const name = $('favName').value.trim() || hostOf(url);
    favs.push({ name, url });
    saveFavs();
    $('favName').value = $('favUrl').value = '';
    $('addFav').hidden = true;
    renderTiles();
  });

  // Ctrl+T / Ctrl+W are taken by Chrome; offer Alt-based ones inside the panel
  document.addEventListener('keydown', (e) => {
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      if (e.key === 'ArrowLeft') { e.preventDefault(); travel(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); travel(1); }
    }
  });

  async function renderFoot() {
    const s = FK.withDefaults((await chrome.storage.local.get('settings')).settings);
    const foot = $('homeFoot');
    foot.innerHTML = s.enabled
      ? 'Foco simulado <b>ligado</b>. <span class="mono">Alt+J</span> mostra/esconde a telinha.'
      : 'Foco simulado <b class="off">desligado</b>. <span class="mono">Alt+J</span> mostra/esconde a telinha.';
  }
  chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.settings) renderFoot(); });

  // ---------------- start ----------------
  (async () => {
    const r = await chrome.storage.local.get(['panelFavs', 'panelFavsVersion', 'panelState']);
    favs = Array.isArray(r.panelFavs) ? r.panelFavs : DEFAULT_FAVS.slice();
    if (Array.isArray(r.panelFavs) && (r.panelFavsVersion || 1) < FAVS_VERSION) {
      favs = migrateFavs(favs);
      saveFavs();
    }
    const st = r.panelState;
    if (st && Array.isArray(st.tabs) && st.tabs.length) {
      for (const t of st.tabs) makeTab(withTime(t.url, t.time), t.title);
      activeId = tabs[Math.min(st.active || 0, tabs.length - 1)].id;
    } else {
      activeId = makeTab().id;
    }
    renderTiles();
    renderFoot();
    activate(activeId);
  })();
})();
