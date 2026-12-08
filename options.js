(async () => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  let settings = FK.withDefaults((await chrome.storage.local.get('settings')).settings);

  async function save() {
    settings = FK.withDefaults(settings);
    await chrome.storage.local.set({ settings });
    const s = $('saved');
    s.classList.add('show');
    clearTimeout(save.t);
    save.t = setTimeout(() => s.classList.remove('show'), 1500);
  }

  function render() {
    for (const r of document.querySelectorAll('input[name=mode]')) r.checked = r.value === settings.mode;
    $('allowWrap').classList.toggle('dim', settings.mode !== 'allowlist');
    $('allowlist').value = settings.allowlist.join('\n');
    $('blocklist').value = settings.blocklist.join('\n');
    FK_renderFeatures($('features'), settings, async (key, value) => {
      settings.features[key] = value;
      await save();
    });
  }

  for (const r of document.querySelectorAll('input[name=mode]')) {
    r.addEventListener('change', async () => {
      settings.mode = r.value;
      await save();
      render();
    });
  }

  $('saveLists').addEventListener('click', async () => {
    settings.allowlist = FK.cleanList($('allowlist').value.split(/[\s,]+/));
    settings.blocklist = FK.cleanList($('blocklist').value.split(/[\s,]+/));
    await save();
    render();
  });

  $('shortcuts').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));

  $('export').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(settings, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'focus-keeper-config.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  $('import').addEventListener('click', () => $('importFile').click());
  $('importFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      settings = FK.withDefaults(JSON.parse(await file.text()));
      await save();
      render();
    } catch (_) {
      alert('Arquivo inválido.');
    }
    e.target.value = '';
  });

  $('reset').addEventListener('click', async () => {
    if (!confirm('Voltar todas as configurações ao padrão?')) return;
    settings = FK.withDefaults({});
    await save();
    render();
  });

  try {
    const cmds = await chrome.commands.getAll();
    const c = cmds.find((x) => x.name === 'toggle-site');
    const p = cmds.find((x) => x.name === 'toggle-mini');
    const sCmd = cmds.find((x) => x.name === 'toggle-stealth');
    if ($('shortcutStealth')) $('shortcutStealth').textContent = (sCmd && sCmd.shortcut) || 'nenhum (defina em Mudar atalhos)';
    $('shortcut').textContent = (c && c.shortcut) || 'nenhum';
    $('shortcutPanel').textContent = (p && p.shortcut) || 'Alt+J';
  } catch (_) {}

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings && document.activeElement?.tagName !== 'TEXTAREA') {
      settings = FK.withDefaults(changes.settings.newValue);
      render();
    }
  });

  const mp = (await chrome.storage.local.get('miniPrefs')).miniPrefs || {};
  $('miniFollow').checked = mp.follow !== false;
  $('miniFollow').addEventListener('change', async () => {
    const cur = (await chrome.storage.local.get('miniPrefs')).miniPrefs || {};
    cur.follow = $('miniFollow').checked;
    await chrome.storage.local.set({ miniPrefs: cur });
  });
  $('miniReset').addEventListener('click', async () => {
    await chrome.storage.local.remove('miniGeom');
    $('miniReset').textContent = 'Pronto: vale na próxima vez que abrir';
  });

  // ---------------- Modo Stealth ----------------
  let stealth = FK.stealthWithDefaults((await chrome.storage.local.get('stealth')).stealth);
  function stealthRender() {
    $('stOn').checked = stealth.enabled;
    for (const r of document.querySelectorAll('input[name=stScope]')) r.checked = r.value === stealth.scope;
    for (const r of document.querySelectorAll('input[name=stStyle]')) r.checked = r.value === stealth.style;
    document.querySelector('.st-sub').classList.toggle('dim', !stealth.enabled);
    // extension pages don't receive the injected stylesheet, so the preview applies it itself
    let st = document.getElementById('stPreviewCss');
    if (!st) { st = document.createElement('style'); st.id = 'stPreviewCss'; document.head.appendChild(st); }
    const bg = stealth.style === 'subtle' ? 'rgba(128,128,128,.18)' : 'transparent';
    st.textContent = stealth.enabled && stealth.scope === 'all'
      ? `.st-preview ::selection { background-color: ${bg} !important; color: inherit !important; }` : '';
  }
  async function stealthAltNote() {
    const a = FK.aiWithDefaults((await chrome.storage.local.get('ai')).ai);
    $('stAltNote').textContent = a.trigger === 'alt' && a.enabled ? ''
      : ' Atenção: a seleção com Alt só existe com "Resposta rápida" ligada e o modo "Alt + selecionar".';
  }
  async function stealthSave() {
    stealth = FK.stealthWithDefaults({
      enabled: $('stOn').checked,
      scope: (document.querySelector('input[name=stScope]:checked') || {}).value,
      style: (document.querySelector('input[name=stStyle]:checked') || {}).value
    });
    await chrome.storage.local.set({ stealth });
    stealthRender();
  }
  $('stOn').addEventListener('change', stealthSave);
  for (const r of document.querySelectorAll('input[name=stScope], input[name=stStyle]')) r.addEventListener('change', stealthSave);
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== 'local') return;
    if (ch.stealth) { stealth = FK.stealthWithDefaults(ch.stealth.newValue); stealthRender(); }
    if (ch.ai) stealthAltNote();
  });
  stealthRender();
  stealthAltNote();

  // ---------------- Resposta rápida ----------------
  let ai = FK.aiWithDefaults((await chrome.storage.local.get('ai')).ai);
  const HINT = {
    groq: 'Grátis e sem cartão: crie a chave em',
    gemini: 'Grátis com limite diário: crie a chave em',
    openrouter: 'Modelos grátis (50 pedidos por dia): crie a chave em',
    claude: 'Crie a chave em',
    openai: 'Crie a chave em'
  };
  const PAID_WARN = {
    claude: 'Modelo pago: cada resposta é cobrada na sua conta da Anthropic (é preciso adicionar créditos). A assinatura Claude Pro não vale para a API.',
    openai: 'Modelo pago: cada resposta é cobrada na sua conta da OpenAI (é preciso adicionar créditos). A assinatura ChatGPT Plus não vale para a API.'
  };

  // one block per provider: key, show, test, model
  const provBox = $('provs');
  for (const p of FK.AI_ORDER) {
    const info = FK.AI_PROVIDERS[p];
    const d = document.createElement('div');
    d.className = 'prov';
    d.dataset.p = p;
    d.innerHTML = `
      <div class="prov-head"><b></b>${info.paid ? '<span class="paid">PAGO</span>' : ''}<span class="tag"></span>
        <label class="check use"><input type="checkbox" class="on"> usar</label></div>
      <div class="body">
      ${info.paid ? '<div class="warn"></div>' : ''}
      <div class="inline">
        <input class="key" type="password" autocomplete="off" spellcheck="false" placeholder="Cole aqui a chave">
        <button class="btn show" type="button">Mostrar</button>
        <button class="btn primary test" type="button">Testar</button>
      </div>
      <small class="hint"></small>
      <div class="inline">
        <input class="model" spellcheck="false" list="ml-${p}" title="Modelo">
        <datalist id="ml-${p}"><option value="${info.defaultModel}"></option></datalist>
      </div>
      <small class="st"></small>
      </div>`;
    if (info.paid) d.querySelector('.warn').textContent = PAID_WARN[p];
    d.querySelector('.on').addEventListener('change', () => { aiPreview(); aiSave(); });
    d.querySelector('.prov-head b').textContent = info.name;
    const hint = d.querySelector('.hint');
    hint.textContent = HINT[p] + ' ';
    const a = document.createElement('a');
    a.href = info.keyUrl; a.target = '_blank'; a.rel = 'noopener'; a.textContent = info.keyUrl.replace('https://', '');
    hint.appendChild(a);
    hint.appendChild(document.createTextNode('. Fica guardada só neste computador.'));
    d.querySelector('.show').addEventListener('click', () => {
      const k = d.querySelector('.key');
      k.type = k.type === 'password' ? 'text' : 'password';
      d.querySelector('.show').textContent = k.type === 'password' ? 'Mostrar' : 'Esconder';
    });
    d.querySelector('.key').addEventListener('change', aiSave);
    d.querySelector('.model').addEventListener('change', aiSave);
    d.querySelector('.test').addEventListener('click', () => testProvider(p, d));
    provBox.appendChild(d);
  }
  const block = (p) => provBox.querySelector(`.prov[data-p="${p}"]`);

  async function testProvider(p, d) {
    const st = d.querySelector('.st');
    st.className = 'st';
    st.textContent = 'Testando…';
    const key = d.querySelector('.key').value.trim();
    if (!key) { st.className = 'st err'; st.textContent = 'Cole a chave primeiro.'; return; }
    let r;
    try { r = await chrome.runtime.sendMessage({ type: 'fk-ai-models', provider: p, apiKey: key }); } catch (_) { r = null; }
    if (!r || !r.ok) { st.className = 'st err'; st.textContent = 'Não funcionou: ' + ((r && r.error) || 'erro'); return; }
    const dl = d.querySelector('datalist');
    dl.textContent = '';
    for (const m of r.models) {
      const o = document.createElement('option');
      o.value = m.id;
      if (m.name !== m.id) o.label = m.name;
      dl.appendChild(o);
    }
    const ids = r.models.map((m) => m.id);
    const model = d.querySelector('.model');
    if (ids.length && !ids.includes(model.value)) {
      const prefer = { groq: /gpt-oss-120b/, gemini: /flash(?!.*(lite|image|tts|audio|live))/, openrouter: /^openrouter\/free$/, claude: /haiku/, openai: /mini/ }[p];
      model.value = ids.find((x) => prefer.test(x)) || ids[0];
    }
    st.className = 'st ok';
    st.textContent = `Chave OK · ${ids.length} modelos disponíveis · usando ${model.value}`;
    await aiSave();
  }

  const aiFields = () => {
    $('aiEnabled').checked = ai.enabled;
    for (const r of document.querySelectorAll('input[name=aiTrigger]')) r.checked = r.value === ai.trigger;
    $('aiProvider').value = ai.provider;
    $('aiFallback').checked = ai.fallback;
    for (const p of FK.AI_ORDER) {
      block(p).querySelector('.key').value = ai.keys[p];
      block(p).querySelector('.model').value = ai.models[p];
      block(p).querySelector('.on').checked = ai.use[p];
    }
    $('aiSeconds').value = ai.seconds;
    $('aiHold').value = ai.holdMs;
    $('aiFont').value = ai.fontSize;
    $('aiColor').value = ai.color;
    $('aiOutline').checked = ai.outline;
    $('aiPrompt').value = ai.prompt;
    aiPreview();
  };
  const aiRead = () => {
    const keys = {}, models = {}, use = {};
    for (const p of FK.AI_ORDER) {
      keys[p] = block(p).querySelector('.key').value;
      models[p] = block(p).querySelector('.model').value;
      use[p] = block(p).querySelector('.on').checked;
    }
    return FK.aiWithDefaults({
      enabled: $('aiEnabled').checked,
      trigger: (document.querySelector('input[name=aiTrigger]:checked') || {}).value,
      triggerChosen: true,
      provider: $('aiProvider').value,
      fallback: $('aiFallback').checked,
      keys, models, use,
      seconds: Number($('aiSeconds').value),
      holdMs: Number($('aiHold').value),
      fontSize: Number($('aiFont').value),
      color: $('aiColor').value,
      outline: $('aiOutline').checked,
      prompt: $('aiPrompt').value
    });
  };
  function aiPreview() {
    const trig = (document.querySelector('input[name=aiTrigger]:checked') || {}).value;
    $('aiHold').closest('.field').classList.toggle('dim', trig === 'release' || trig === 'alt');
    $('aiHoldLabel').textContent = trig === 'right' ? 'Segurar o botão por' : 'Tempo parado antes de soltar';
    $('aiSecondsOut').textContent = $('aiSeconds').value + ' s';
    $('aiHoldOut').textContent = (Number($('aiHold').value) / 1000).toLocaleString('pt-BR') + ' s';
    $('aiFontOut').textContent = $('aiFont').value + ' px';
    const pv = $('aiPreview');
    pv.style.setProperty('--c', $('aiColor').value);
    pv.style.setProperty('--fs', $('aiFont').value + 'px');
    pv.classList.toggle('outline', $('aiOutline').checked);
    // the "first" choice can only be a provider that is switched on
    for (const opt of $('aiProvider').options) opt.disabled = !block(opt.value).querySelector('.on').checked;
    if ($('aiProvider').selectedOptions[0] && $('aiProvider').selectedOptions[0].disabled) {
      const firstOn = [...$('aiProvider').options].find((x) => !x.disabled);
      if (firstOn) $('aiProvider').value = firstOn.value;
    }
    const prov = $('aiProvider').value;
    for (const p of FK.AI_ORDER) {
      const on = block(p).querySelector('.on').checked;
      block(p).classList.toggle('off', !on);
      block(p).classList.toggle('primary', on && p === prov);
      block(p).querySelector('.tag').textContent = !on ? 'desativada' : p === prov ? 'usada primeiro' : ($('aiFallback').checked ? 'reserva' : '');
    }
  }
  async function aiSave() {
    ai = aiRead();
    await chrome.storage.local.set({ ai });
    const n = $('aiSaved');
    n.classList.add('show');
    clearTimeout(aiSave.t);
    aiSave.t = setTimeout(() => n.classList.remove('show'), 1500);
  }
  for (const id of ['aiSeconds', 'aiHold', 'aiFont', 'aiColor', 'aiOutline']) {
    $(id).addEventListener('input', aiPreview);
    $(id).addEventListener('change', aiSave);
  }
  for (const id of ['aiEnabled', 'aiProvider', 'aiFallback']) $(id).addEventListener('change', () => { aiPreview(); aiSave(); });
  for (const r of document.querySelectorAll('input[name=aiTrigger]')) r.addEventListener('change', () => { aiPreview(); aiSave(); });
  $('aiSave').addEventListener('click', aiSave);
  $('aiReset').addEventListener('click', async () => {
    const keys = aiRead().keys;
    ai = FK.aiWithDefaults({ keys });
    aiFields();
    await aiSave();
  });
  aiFields();

  render();
})();
