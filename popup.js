(async () => {
  'use strict';
  const $ = (id) => document.getElementById(id);

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const host = tab ? FK.hostFromUrl(tab.url || '') : '';
  let settings = FK.withDefaults((await chrome.storage.local.get('settings')).settings);

  async function save() {
    await chrome.storage.local.set({ settings });
  }

  async function ping() {
    if (!tab) return null;
    try { return await chrome.tabs.sendMessage(tab.id, { type: 'fk-ping' }, { frameId: 0 }); }
    catch (_) { return null; }
  }

  async function refreshBanner() {
    const shouldRun = host && FK.isActiveForHost(settings, host);
    const res = shouldRun ? await ping() : { ok: true };
    $('reload').classList.toggle('show', !res);
  }

  async function refreshCount() {
    if (!tab) return;
    try {
      const { total } = await chrome.runtime.sendMessage({ type: 'fk-get-stats', tabId: tab.id });
      $('count').textContent = total.toLocaleString('pt-BR');
    } catch (_) {}
  }

  function render() {
    document.body.classList.toggle('global-off', !settings.enabled);
    $('global').checked = settings.enabled;

    const btn = $('siteBtn');
    if (!host) {
      $('host').textContent = 'Página do navegador';
      $('status').textContent = 'Extensões não podem atuar aqui.';
      $('dot').classList.remove('on');
      btn.disabled = true;
      btn.textContent = 'Indisponível';
    } else {
      const active = FK.isActiveForHost(settings, host);
      $('host').textContent = host;
      $('dot').classList.toggle('on', active);
      $('status').textContent = !settings.enabled ? 'Extensão desligada'
        : active ? 'Ativo: o site acha que você está sempre aqui'
        : settings.mode === 'allowlist' ? 'Inativo (site fora da sua lista)'
        : 'Inativo neste site';
      btn.disabled = false;
      btn.textContent = active ? 'Desativar neste site' : 'Ativar neste site';
      btn.classList.toggle('primary', !active);
    }

    $('modeLabel').textContent = settings.mode === 'allowlist' ? 'Modo: só sites da lista' : 'Modo: todos os sites';
  }

  $('global').addEventListener('change', async (e) => {
    settings.enabled = e.target.checked;
    await save();
    render();
    refreshBanner();
  });

  $('siteBtn').addEventListener('click', async () => {
    settings = FK.toggleSite(settings, host);
    await save();
    render();
    // storage change reaches the page asynchronously; give it a moment before pinging
    setTimeout(refreshBanner, 150);
  });

  $('reloadBtn').addEventListener('click', async () => {
    await chrome.tabs.reload(tab.id);
    window.close();
  });

  // Modo Stealth quick switch (sub-options live in Opções)
  let stealth = FK.stealthWithDefaults((await chrome.storage.local.get('stealth')).stealth);
  const renderStealth = () => {
    $('stealthOn').checked = stealth.enabled;
    $('stealthRow').classList.toggle('on', stealth.enabled);
    $('stealthDesc').textContent = !stealth.enabled ? 'Esconde o azul da seleção'
      : (stealth.scope === 'alt' ? 'Só na seleção com Alt' : 'Em toda seleção') + ' · ' + (stealth.style === 'subtle' ? 'discreto' : 'invisível');
  };
  $('stealthOn').addEventListener('change', async () => {
    stealth.enabled = $('stealthOn').checked;
    await chrome.storage.local.set({ stealth });
    renderStealth();
  });
  renderStealth();

  $('openMini').addEventListener('click', async () => {
    try { await chrome.runtime.sendMessage({ type: 'fk-mini-toggle', tabId: tab && tab.id }); } catch (_) {}
    window.close();
  });

  $('openOptions').addEventListener('click', (e) => {
    e.preventDefault();
    chrome.runtime.openOptionsPage();
  });

  FK_renderFeatures($('features'), settings, async (key, value) => {
    settings.features[key] = value;
    await save();
  });

  try {
    const cmds = await chrome.commands.getAll();
    const p = cmds.find((x) => x.name === 'toggle-mini');
    $('panelKey').textContent = (p && p.shortcut) || 'Alt+J';
    const c = cmds.find((x) => x.name === 'toggle-site');
    if (c && c.shortcut) {
      $('siteBtn').title = `Atalho: ${c.shortcut}`;
    }
  } catch (_) {}

  render();
  refreshBanner();
  refreshCount();
  setInterval(refreshCount, 1000);
})();
