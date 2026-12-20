const byId = (id) => document.getElementById(id);

let token = '';
let state = null;
let discovered = [];
let selected = new Set();
let providerBase = '';
let providerKey = '';

const fromHash = location.hash.slice(1);
if (fromHash) {
  sessionStorage.setItem('codex-bridge-token', fromHash);
  history.replaceState(null, '', location.pathname + location.search);
}
token = sessionStorage.getItem('codex-bridge-token') ?? '';

function element(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value);
  }
  for (const child of [].concat(children)) {
    if (child !== null && child !== undefined) node.append(child);
  }
  return node;
}

async function api(path, options = {}) {
  if (!token) throw new Error('A local token is required.');
  const response = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', 'X-Codex-Bridge-Token': token, ...(options.headers ?? {}) }
  });
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    if (response.status === 401) {
      token = '';
      sessionStorage.removeItem('codex-bridge-token');
      renderLock();
    }
    throw new Error(payload?.error?.message ?? `Request failed (${response.status})`);
  }
  return payload;
}

function toast(message, kind = 'success') {
  const node = element('div', { class: 'toast', dataset: { kind }, role: 'status', text: message });
  byId('toasts').append(node);
  setTimeout(() => node.remove(), kind === 'error' ? 8000 : 4000);
}

function busy(button, on, label) {
  if (on) {
    button.dataset.label = button.textContent;
    button.textContent = label;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    return;
  }
  if (button.dataset.label) button.textContent = button.dataset.label;
  button.disabled = false;
  button.setAttribute('aria-busy', 'false');
}

function renderLock() {
  document.body.classList.toggle('locked', token === '');
  byId('token-card').hidden = token !== '';
}

async function loadState() {
  renderLock();
  if (!token) return;
  try {
    state = await api('/ui/api/state');
    renderState();
  } catch (error) {
    toast(error.message, 'error');
  }
}

function renderState() {
  byId('proxy-status').dataset.state = 'ok';
  byId('proxy-status-label').textContent = 'Running locally';
  byId('fact-proxy').textContent = `Running at ${state.listen}`;
  byId('fact-config').textContent = state.config_path;
  byId('fact-config').title = state.config_path;
  byId('auth-path').textContent = state.auth_path;
  byId('auth-path').title = state.auth_path;
  byId('fact-codex').textContent = state.codex.synced ? 'Synced with the bridge provider' : 'Not synced yet';
  const listenInput = byId('listen-input');
  if (document.activeElement !== listenInput) listenInput.value = state.listen;
  renderPresets();
  renderSavedProviders();
  renderConfigured();
}

function renderPresets() {
  const select = byId('provider-preset');
  const current = select.value;
  select.replaceChildren(element('option', { value: '', text: 'Custom' }));
  const groups = [
    ['gateway', 'Gateways'],
    ['lab', 'Model providers'],
    ['local', 'Local servers']
  ];
  for (const [category, label] of groups) {
    const presets = (state?.presets ?? []).filter((preset) => preset.category === category);
    if (presets.length === 0) continue;
    select.append(
      element(
        'optgroup',
        { label },
        presets.map((preset) => element('option', { value: preset.id, text: preset.name }))
      )
    );
  }
  select.value = current;
}

function applyPreset() {
  const preset = (state?.presets ?? []).find((entry) => entry.id === byId('provider-preset').value);
  if (preset) {
    byId('base-url').value = preset.base_url;
    byId('api-kind').value = preset.api;
  }
  setKeyRequired(preset ? preset.requires_key : true);
  updateKeySource();
}

function setKeyRequired(required) {
  const key = byId('api-key');
  key.disabled = !required;
  key.placeholder = required ? 'sk-…' : 'No key needed';
  byId('toggle-key').disabled = !required;
}

function renderSavedProviders() {
  const providers = state?.providers ?? [];
  byId('saved-providers').hidden = providers.length === 0;
  const list = byId('saved-providers-list');
  list.replaceChildren();
  for (const base of providers) {
    list.append(
      element('li', {}, [
        element('div', { class: 'saved-main' }, [
          element('span', { class: 'saved-name', text: providerName(base) }),
          element('span', { class: 'saved-url', text: base, title: base })
        ]),
        element('button', { class: 'ghost small', type: 'button', text: 'Use', onclick: () => useProvider(base) }),
        element('button', { class: 'remove small', type: 'button', text: 'Forget', onclick: () => forgetProvider(base) })
      ])
    );
  }
  updateKeySource();
}

function normalizedBase(base) {
  return base.trim().replace(/\/+$/, '');
}

function savedKeyFor(base) {
  const wanted = normalizedBase(base);
  if (wanted === '') return null;
  return (state?.providers ?? []).find((url) => normalizedBase(url) === wanted) ?? null;
}

function providerName(base) {
  const preset = (state?.presets ?? []).find((entry) => normalizedBase(entry.base_url) === normalizedBase(base));
  if (preset) return preset.name;
  try {
    return new URL(base).host;
  } catch {
    return base;
  }
}

function useProvider(base) {
  byId('base-url').value = base;
  const preset = (state?.presets ?? []).find((entry) => normalizedBase(entry.base_url) === normalizedBase(base));
  if (preset) {
    byId('provider-preset').value = preset.id;
    byId('api-kind').value = preset.api;
    setKeyRequired(preset.requires_key);
  }
  updateKeySource();
  byId('fetch-models').focus();
}

function updateKeySource() {
  const line = byId('key-source');
  const base = byId('base-url').value.trim();
  if (base === '') {
    line.textContent = '';
    line.hidden = true;
    return;
  }
  line.hidden = false;
  if (byId('api-key').disabled) {
    line.textContent = 'No key needed for this provider.';
    return;
  }
  if (byId('api-key').value.trim() !== '') {
    line.textContent = 'Using the key you typed.';
    return;
  }
  const saved = savedKeyFor(base);
  line.textContent = saved === null ? `No saved key for ${providerName(base)} - enter one.` : `Using your saved ${providerName(base)} key.`;
}

async function forgetProvider(base) {
  if (!confirm(`Forget the saved key for ${base}?`)) return;
  try {
    await api(`/ui/api/credentials?base_url=${encodeURIComponent(base)}`, { method: 'DELETE' });
    toast('Saved key removed');
    await loadState();
  } catch (error) {
    toast(error.message, 'error');
  }
}

function renderConfigured() {
  const list = byId('configured-list');
  list.replaceChildren();
  const models = state?.models ?? [];
  byId('configured-empty').hidden = models.length > 0;
  for (const model of models) {
    const badge = element('span', {
      class: 'badge',
      dataset: { tone: credentialTone(model.credential) },
      text: credentialLabel(model.credential)
    });
    const meta = `${providerName(model.base_url)} · ${model.model}, ${model.api}, ${model.context_window.toLocaleString()} tokens`;
    list.append(
      element('li', {}, [
        element('div', { class: 'configured-main' }, [
          element('span', { class: 'model-name', text: model.name }),
          element('span', { class: 'model-meta', text: meta })
        ]),
        badge,
        element('button', { class: 'ghost small', type: 'button', text: 'Edit', onclick: () => openEditor(model) }),
        element('button', { class: 'remove', type: 'button', text: 'Remove', onclick: () => removeModel(model.name) })
      ])
    );
  }
}

function openEditor(model) {
  const dialog = modelEditor(model);
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove());
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.showModal();
  dialog.querySelector('input')?.focus();
}

function modelEditor(model) {
  const field = (label, control) => element('label', { class: 'field' }, [element('span', { text: label }), control]);
  const input = (name, value, type = 'text') => element('input', { type, value, 'data-field': name });
  const apiSelect = element('select', { 'data-field': 'api' }, [
    element('option', { value: 'chat', text: 'Chat Completions' }),
    element('option', { value: 'responses', text: 'Responses' })
  ]);
  apiSelect.value = model.api;
  const vision = element('input', { type: 'checkbox', 'data-field': 'vision' });
  vision.checked = model.vision;
  let dialog;
  const form = element('form', {}, [
    element('div', { class: 'dialog-head' }, [
      element('h3', { text: `Edit ${model.name}` }),
      element('p', { text: 'The proxy reads these settings on the next request.' })
    ]),
    element('div', { class: 'editor-body' }, [
      element('div', { class: 'editor-grid' }, [
        field('Alias', input('name', model.name)),
        field('Upstream model', input('model', model.model)),
        field('Base URL', input('base_url', model.base_url)),
        field('API', apiSelect),
        field('Context window', input('context_window', model.context_window, 'number')),
        field('Reasoning efforts', input('reasoning_efforts', model.reasoning_efforts.join(', '))),
        field('Drop params', input('drop_params', model.drop_params.join(', ')))
      ]),
      field('Extra params (JSON)', element('textarea', { 'data-field': 'params', rows: '4', spellcheck: 'false' }, model.params ? JSON.stringify(model.params, null, 2) : '')),
      element('label', { class: 'checkbox' }, [vision, element('span', { text: 'Supports image input' })])
    ]),
    element('div', { class: 'editor-actions' }, [
      element('button', { class: 'ghost', type: 'button', text: 'Cancel', onclick: () => dialog.close() }),
      element('button', { class: 'primary', type: 'submit', text: 'Save' })
    ])
  ]);
  dialog = element('dialog', { class: 'editor-dialog' }, [form]);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const value = (name) => form.querySelector(`[data-field="${name}"]`).value;
    let params;
    const rawParams = value('params').trim();
    if (rawParams !== '') {
      try {
        params = JSON.parse(rawParams);
      } catch {
        toast('Extra params must be valid JSON.', 'error');
        return;
      }
    }
    try {
      await api(`/ui/api/models?name=${encodeURIComponent(model.name)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: value('name').trim(),
          model: value('model').trim(),
          base_url: value('base_url').trim(),
          api: value('api'),
          context_window: Number(value('context_window')),
          vision: form.querySelector('[data-field="vision"]').checked,
          reasoning_efforts: splitList(value('reasoning_efforts')),
          drop_params: splitList(value('drop_params')),
          params
        })
      });
      toast('Model updated');
      dialog.close();
      await loadState();
    } catch (error) {
      toast(error.message, 'error');
    }
  });
  return dialog;
}

function splitList(value) {
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function credentialLabel(credential) {
  switch (credential) {
    case 'auth':
      return 'key saved';
    case 'config':
      return 'config key';
    case 'environment':
      return 'env key';
    case 'missing-environment':
      return 'missing env';
    default:
      return 'no key';
  }
}

function credentialTone(credential) {
  if (credential === 'missing-environment') return 'warn';
  if (credential === 'none') return 'muted';
  return 'ok';
}

async function removeModel(name) {
  try {
    await api(`/ui/api/models?name=${encodeURIComponent(name)}`, { method: 'DELETE' });
    toast(`Removed ${name}`);
    await loadState();
  } catch (error) {
    toast(error.message, 'error');
  }
}

function renderDiscovered() {
  const filter = byId('model-filter').value.trim().toLowerCase();
  const visible = discovered.filter((entry) => entry.id.toLowerCase().includes(filter));
  const list = byId('discovered-list');
  list.replaceChildren();
  for (const entry of visible) {
    const checkbox = element('input', { type: 'checkbox' });
    checkbox.checked = selected.has(entry.id);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) selected.add(entry.id);
      else selected.delete(entry.id);
      renderCounts();
    });
    const label = entry.context_window ? `${entry.id} · ${formatTokens(entry.context_window)}` : entry.id;
    list.append(element('li', {}, [element('label', { class: 'check-row' }, [checkbox, element('span', { class: 'model-id', text: label })])]));
  }
  byId('models-toolbar').hidden = discovered.length === 0;
  byId('models-footer').hidden = discovered.length === 0;
  const empty = byId('discovered-empty');
  empty.hidden = visible.length > 0;
  empty.textContent = discovered.length === 0 ? 'No models fetched yet.' : 'No models match this filter.';
  byId('toggle-all').textContent = visible.length > 0 && visible.every((entry) => selected.has(entry.id)) ? 'Deselect all' : 'Select all';
  renderCounts();
}

function formatTokens(count) {
  return count >= 1000 ? `${Math.round(count / 1000)}k` : `${count}`;
}

function renderCounts() {
  byId('selection-count').textContent = `${selected.size} selected`;
  byId('add-models').disabled = selected.size === 0;
}

byId('provider-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  providerBase = byId('base-url').value.trim();
  providerKey = byId('api-key').disabled ? '' : byId('api-key').value;
  const errorLine = byId('provider-error');
  errorLine.hidden = true;
  byId('base-url').removeAttribute('aria-invalid');
  if (providerBase === '') {
    errorLine.textContent = 'Enter a provider base URL.';
    errorLine.hidden = false;
    byId('base-url').setAttribute('aria-invalid', 'true');
    return;
  }
  const button = byId('fetch-models');
  busy(button, true, 'Fetching…');
  try {
    const result = await api('/ui/api/models/discover', {
      method: 'POST',
      body: JSON.stringify({ base_url: providerBase, api_key: providerKey, provider: byId('provider-preset').value })
    });
    discovered = result.models;
    selected = new Set();
    byId('model-filter').value = '';
    const reusedKey = providerKey === '' && savedKeyFor(providerBase) !== null;
    byId('models-subtitle').textContent = `${discovered.length} models from ${providerHost(providerBase)}${reusedKey ? ' · saved key' : ''}`;
    renderDiscovered();
    toast(`Found ${discovered.length} models`);
  } catch (error) {
    errorLine.textContent = error.message;
    errorLine.hidden = false;
    byId('base-url').setAttribute('aria-invalid', 'true');
  } finally {
    busy(button, false);
  }
});

function providerHost(base) {
  try {
    return new URL(base).host;
  } catch {
    return base;
  }
}

byId('provider-preset').addEventListener('change', applyPreset);
byId('base-url').addEventListener('input', updateKeySource);
byId('api-key').addEventListener('input', updateKeySource);

byId('model-filter').addEventListener('input', renderDiscovered);

byId('toggle-all').addEventListener('click', () => {
  const filter = byId('model-filter').value.trim().toLowerCase();
  const visible = discovered.filter((entry) => entry.id.toLowerCase().includes(filter));
  const allSelected = visible.length > 0 && visible.every((entry) => selected.has(entry.id));
  for (const entry of visible) {
    if (allSelected) selected.delete(entry.id);
    else selected.add(entry.id);
  }
  renderDiscovered();
});

byId('add-models').addEventListener('click', async () => {
  if (selected.size === 0) return;
  const button = byId('add-models');
  button.disabled = true;
  button.textContent = 'Adding…';
  try {
    const result = await api('/ui/api/models', {
      method: 'POST',
      body: JSON.stringify({
        base_url: providerBase,
        api_key: providerKey,
        api: byId('api-kind').value,
        context_window: Number(byId('context-window').value),
        models: [...selected].map((id) => discovered.find((entry) => entry.id === id) ?? { id })
      })
    });
    toast(result.added === 0 ? 'Already added' : `Added ${result.added} model${result.added === 1 ? '' : 's'}`);
    discovered = discovered.filter((entry) => !selected.has(entry.id));
    selected = new Set();
    if (providerKey !== '') {
      byId('api-key').value = '';
      providerKey = '';
    }
    await loadState();
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    button.textContent = 'Add selected';
    renderDiscovered();
  }
});

byId('toggle-key').addEventListener('click', () => {
  const input = byId('api-key');
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  byId('toggle-key').textContent = show ? 'Hide' : 'Show';
  byId('toggle-key').setAttribute('aria-label', show ? 'Hide API key' : 'Show API key');
});

byId('sync').addEventListener('click', () => syncCodex(false));
byId('sync-force').addEventListener('click', () => syncCodex(true));
byId('unsync').addEventListener('click', unsyncCodex);
byId('save-proxy').addEventListener('click', saveProxy);

async function syncCodex(force) {
  if (force && !confirm('Restart the shared Codex server? Active work may be interrupted.')) return;
  const button = force ? byId('sync-force') : byId('sync');
  busy(button, true, force ? 'Restarting…' : 'Syncing…');
  try {
    const result = await api('/ui/api/sync', { method: 'POST', body: JSON.stringify({ force }) });
    toast(force ? 'Codex synced and restarted' : 'Codex synced');
    if (result.hint) toast(result.hint, 'info');
    await loadState();
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    busy(button, false);
  }
}

async function unsyncCodex() {
  if (!confirm('Remove the bridge provider from Codex and restore the previous settings?')) return;
  const button = byId('unsync');
  busy(button, true, 'Restoring…');
  try {
    await api('/ui/api/unsync', { method: 'POST' });
    toast('Codex restored');
    await loadState();
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    busy(button, false);
  }
}

async function saveProxy() {
  const listen = byId('listen-input').value.trim();
  if (listen === '') {
    toast('Enter a listen address.', 'error');
    return;
  }
  const changed = listen !== state.listen;
  if (changed && !confirm(`Move the proxy to ${listen}? The UI will move with it.`)) return;
  const button = byId('save-proxy');
  busy(button, true, 'Restarting…');
  try {
    if (changed) await api('/ui/api/listen', { method: 'POST', body: JSON.stringify({ listen }) });
    await api('/ui/api/proxy/restart', { method: 'POST' });
    if (changed) {
      toast(`Proxy is moving to ${listen}. Reopen the app to reconnect.`, 'info');
      return;
    }
    toast('Proxy is restarting…', 'info');
    await waitForProxy();
    await loadState();
    toast('Proxy is back');
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    busy(button, false);
  }
}

async function waitForProxy() {
  for (let attempt = 0; attempt < 45; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    try {
      await api('/ui/api/state');
      return;
    } catch {}
  }
  throw new Error('The proxy did not come back. Reopen the app to retry.');
}

byId('token-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const value = byId('token-input').value.trim();
  if (value === '') return;
  token = value;
  sessionStorage.setItem('codex-bridge-token', value);
  byId('token-input').value = '';
  loadState();
});

loadState();
