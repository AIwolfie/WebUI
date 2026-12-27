/**
 * Localhost AI Chat - Settings View Controller
 * Pure Vanilla JavaScript ES Module
 */

import {
  getProviders,
  saveProvider,
  deleteProvider,
  getSettings,
  saveSettings,
  getStorageStats,
  exportBackupJson,
  importBackupJson,
  deleteAllChats,
  clearAllLocalData
} from './storage.js';
import { fetchModels, testConnection } from './api.js';
import { escapeHtml, formatBytes } from './utils.js';

let editingProviderId = null;

export const PROVIDER_PRESETS = {
  anthropic: {
    name: 'Anthropic',
    baseUrl: 'https://api.anthropic.com/v1'
  },
  openai: {
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1'
  },
  deepseek: {
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1'
  },
  tokenharbor: {
    name: 'TokenHarbor',
    baseUrl: 'https://tokenharbor.ai/v1'
  },
  groq: {
    name: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1'
  },
  ollama: {
    name: 'Ollama (Local)',
    baseUrl: 'http://localhost:11434/v1'
  },
  openrouter: {
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1'
  },
  lmstudio: {
    name: 'LM Studio (Local)',
    baseUrl: 'http://localhost:1234/v1'
  }
};

/**
 * Initialize Settings page UI elements and listeners
 * @param {Object} context - Callbacks for refreshing UI, showing modals and toasts
 */
export function initSettingsView(context) {
  const { showToast, showConfirmModal, onThemeChange, refreshApp } = context;

  const tabs = document.querySelectorAll('.settings-nav button');
  for (const button of tabs) {
    button.addEventListener('click', () => {
      for (const tab of tabs) {
        const selected = tab === button;
        tab.setAttribute('aria-pressed', String(selected));
        document.getElementById('section-' + tab.dataset.section).hidden = !selected;
      }
      document.querySelector('.privacy-alert-box').hidden = button.dataset.section !== 'providers';
      document.getElementById('view-settings').scrollTop = 0;
    });
  }
  tabs[0].click();

  renderProvidersList(showToast, refreshApp);
  renderAppearanceSettings(onThemeChange);
  renderChatSettings();
  renderStorageSettings(showConfirmModal, showToast, refreshApp);
  setupProviderFormListeners(showToast, refreshApp);

  // Back to chat button
  document.getElementById('btn-back-to-chat')?.addEventListener('click', () => {
    window.location.hash = '#chat';
  });
}

/**
 * Render list of configured providers in Settings
 */
export function renderProvidersList(showToast, refreshApp) {
  const container = document.getElementById('providers-list-container');
  if (!container) return;

  const providers = getProviders();
  const settings = getSettings();
  const activeProviderId = settings.activeProviderId || (providers[0]?.id ?? '');

  if (providers.length === 0) {
    container.innerHTML = `
      <div class="empty-list-notice">
        <p><strong>No providers configured yet.</strong></p>
        <p class="text-subtle">Click the <strong>Add Provider</strong> button above to connect OpenAI, DeepSeek, Ollama, Groq, etc.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = providers
    .map(p => {
      const isActive = p.id === activeProviderId;
      const modelsList =
        p.models && p.models.length > 0
          ? p.models.map(m => `<li>${escapeHtml(m)}</li>`).join('')
          : '<li><em>No models specified (defaults to standard)</em></li>';

      return `
        <div class="provider-card ${isActive ? 'provider-card-active' : ''}" data-provider-id="${escapeHtml(p.id)}">
          <div class="provider-card-header">
            <div class="provider-card-title-group">
              <div class="provider-title-row">
                <h3 class="provider-card-title">${escapeHtml(p.name)}</h3>
                ${isActive ? '<span class="provider-badge-active">Active</span>' : ''}
              </div>
              <div class="provider-url-row">
                <span class="url-label">${p.apiType === 'anthropic' ? 'Anthropic' : 'OpenAI'}</span>
                <span class="provider-card-url">${escapeHtml(p.baseUrl)}</span>
              </div>
            </div>
            <div class="provider-card-actions">
              ${!isActive ? `<button type="button" class="btn btn-secondary btn-sm btn-set-active-provider" data-id="${escapeHtml(p.id)}" title="Set as default active provider">Set Active</button>` : ''}
              <button type="button" class="btn btn-secondary btn-sm btn-card-test-provider" data-id="${escapeHtml(p.id)}" title="Test connection to this provider">Test</button>
              <button type="button" class="btn btn-secondary btn-sm btn-edit-provider" data-id="${escapeHtml(p.id)}" title="Edit URL, key, or models">Edit</button>
              <button type="button" class="btn btn-danger-outline btn-sm btn-delete-provider" data-id="${escapeHtml(p.id)}" title="Delete this provider">Delete</button>
            </div>
          </div>

          <div class="provider-card-key-row">
            <span class="detail-label">API Key:</span>
            <span class="provider-key-display" data-raw-key="${escapeHtml(p.apiKey || '')}" data-masked="true">${p.apiKey ? '••••••••••••••••••••••••' : '<em class="text-muted">None (public or local)</em>'}</span>
            ${
              p.apiKey
                ? `<button type="button" class="btn-card-key-toggle" title="Show or hide API Key">
                     <span class="key-toggle-text">Show Key</span>
                   </button>
                   <button type="button" class="btn-card-key-copy" title="Copy API Key to clipboard">Copy</button>`
                : ''
            }
          </div>

          <div class="provider-card-models">
            <span class="models-label">Models (${p.models ? p.models.length : 0}):</span>
            <ul class="models-tag-list">
              ${modelsList}
            </ul>
          </div>

          <div class="card-test-result-box test-result-box" id="test-box-${escapeHtml(p.id)}" style="display: none;"></div>
        </div>
      `;
    })
    .join('');
}

/**
 * Setup event listeners for Provider editor, presets, and cards
 */
function setupProviderFormListeners(showToast, refreshApp) {
  const inlineEditor = document.getElementById('provider-inline-editor');
  const btnOpenAdd = document.getElementById('btn-open-add-provider-modal');
  const btnCloseEditor = document.getElementById('btn-close-inline-editor');
  const btnCancelForm = document.getElementById('btn-cancel-provider-form');
  const form = document.getElementById('provider-form');
  const editorTitle = document.getElementById('provider-editor-title');
  const presetChips = document.querySelectorAll('.preset-chip');
  const modelsContainer = document.getElementById('provider-models-inputs');
  const btnAddModel = document.getElementById('btn-add-model-input');
  const btnTestConnection = document.getElementById('btn-test-connection');
  const connectionTestResult = document.getElementById('connection-test-result');
  const keyToggleBtn = document.getElementById('btn-toggle-key-visibility');
  const apiKeyInput = document.getElementById('provider-api-key');

  const apiType = document.getElementById('provider-api-type');
  const url = document.getElementById('provider-base-url');
  const results = document.getElementById('discovered-models');
  const status = document.getElementById('model-status');
  const fetchButton = document.getElementById('fetch-models');
  const hint = status.textContent;
  let request;
  let delay;
  let keyOrigin;
  let discovered = new Map();
  let modalities = new Map();
  let discoverySource;

  function selectedModels() {
    const inputs = [...modelsContainer.querySelectorAll('input'), ...results.querySelectorAll(':checked')];
    return [...new Set(inputs.map(input => input.value.trim()).filter(Boolean))];
  }

  function resetDiscovery() {
    clearTimeout(delay);
    request?.abort();
    results.replaceChildren();
    results.hidden = true;
    status.textContent = hint;
    fetchButton.disabled = false;
    connectionTestResult.style.display = 'none';
  }

  function discover(force = false) {
    const previous = new Set(selectedModels());
    const existing = force ? [...results.children] : [];
    resetDiscovery();
    const baseUrl = url.value.trim();
    const apiKey = apiKeyInput.value.trim();
    if (!URL.canParse(baseUrl) || !/^https?:\/\//i.test(baseUrl)) {
      if (force) status.textContent = 'Enter a valid HTTP or HTTPS base URL first.';
      return;
    }
    const host = new URL(baseUrl).hostname;
    if (!force && !apiKey && !['localhost', '127.0.0.1', '[::1]'].includes(host)) return;

    delay = setTimeout(async () => {
      const controller = new AbortController();
      request = controller;
      const { signal } = controller;
      const timeout = setTimeout(() => controller.abort('timeout'), 12000);
      fetchButton.disabled = true;
      status.textContent = 'Looking for models…';
      try {
        const { ids, modelReasoning, inputModalities } = await fetchModels({ baseUrl, apiKey, apiType: apiType.value, signal });
        if (signal.aborted) return;
        discovered = modelReasoning;
        modalities = inputModalities;
        discoverySource = baseUrl;
        const manual = new Set(selectedModels());
        const choices = ids.filter(id => !manual.has(id));
        const chooseFirst = !manual.size && !choices.some(id => previous.has(id));
        choices.forEach((id, index) => {
          const label = document.createElement('label');
          const input = document.createElement('input');
          input.type = 'checkbox';
          input.value = id;
          input.checked = previous.has(id) || (chooseFirst && index === 0);
          label.append(input, id);
          results.append(label);
        });
        results.hidden = !choices.length;
        status.textContent = !ids.length ? 'No models returned. Enter a model ID below.'
          : !choices.length ? 'All returned models are already configured.'
          : ids.length + ' found. Select the chat models you want to use.';
      } catch (error) {
        if (signal.aborted && signal.reason !== 'timeout') return;
        if (existing.length) {
          results.append(...existing);
          results.hidden = false;
        }
        const reason = signal.reason === 'timeout' ? 'Request timed out'
          : /^HTTP \d+$/.test(error.message) ? error.message : 'Could not fetch models';
        status.textContent = reason + '. Check the URL and key, retry, or enter a model ID below.';
      } finally {
        clearTimeout(timeout);
        if (request.signal === signal) fetchButton.disabled = false;
      }
    }, force ? 0 : 650);
  }

  fetchButton.onclick = () => discover(true);
  apiKeyInput.addEventListener('input', () => {
    keyOrigin = URL.canParse(url.value) ? new URL(url.value).origin : null;
    discover();
  });
  url.addEventListener('input', event => {
    // Never automatically forward a saved key to a newly entered host.
    if (keyOrigin && (!URL.canParse(url.value) || new URL(url.value).origin !== keyOrigin)) {
      apiKeyInput.value = '';
      keyOrigin = null;
    }
    resetDiscovery();
    // Wait for a typed host to be committed before sending credentials.
    if (event.inputType === 'insertFromPaste' && URL.canParse(url.value)) {
      if (apiKeyInput.value) keyOrigin = new URL(url.value).origin;
      discover();
    }
  });
  url.addEventListener('change', () => {
    if (apiKeyInput.value && URL.canParse(url.value)) keyOrigin = new URL(url.value).origin;
    discover();
  });
  apiType.addEventListener('change', () => {
    const preset = PROVIDER_PRESETS[apiType.value];
    const other = PROVIDER_PRESETS[apiType.value === 'openai' ? 'anthropic' : 'openai'];
    if (url.value === other.baseUrl) {
      url.value = preset.baseUrl;
      apiKeyInput.value = '';
      keyOrigin = null;
      const name = document.getElementById('provider-name');
      if (name.value === other.name) name.value = preset.name;
    }
    url.placeholder = preset.baseUrl;
    discover();
  });

  const openEditor = (providerId = null) => {
    resetDiscovery();
    discovered = new Map();
    modalities = new Map();
    discoverySource = null;
    keyOrigin = null;
    editingProviderId = providerId;
    apiKeyInput.type = 'password';
    keyToggleBtn.setAttribute('aria-label', 'Show API Key');
    const nameInput = document.getElementById('provider-name');
    const urlInput = document.getElementById('provider-base-url');
    const keyInput = document.getElementById('provider-api-key');
    const submitBtn = document.getElementById('btn-save-provider');

    if (connectionTestResult) connectionTestResult.style.display = 'none';

    if (providerId) {
      const providers = getProviders();
      const p = providers.find(item => item.id === providerId);
      if (p) {
        if (editorTitle) editorTitle.textContent = `Edit Provider: ${p.name}`;
        if (submitBtn) submitBtn.textContent = 'Save Changes';
        if (nameInput) nameInput.value = p.name || '';
        if (urlInput) urlInput.value = p.baseUrl || '';
        if (keyInput) keyInput.value = p.apiKey || '';
        apiType.value = p.apiType || 'openai';
        discovered = new Map(Object.entries(p.modelReasoning || {}));
        modalities = new Map(Object.entries(p.inputModalities || {}));
        discoverySource = p.baseUrl;
        keyOrigin = URL.canParse(p.baseUrl) ? new URL(p.baseUrl).origin : null;

        if (modelsContainer) {
          modelsContainer.innerHTML = '';
          const models = p.models && p.models.length > 0 ? p.models : [''];
          models.forEach(m => appendModelInput(modelsContainer, m, p.fileModes?.[m]));
        }
      }
    } else {
      if (editorTitle) editorTitle.textContent = 'Add AI Provider';
      if (submitBtn) submitBtn.textContent = 'Save Provider';
      if (form) form.reset();
      if (modelsContainer) {
        modelsContainer.innerHTML = '';
        appendModelInput(modelsContainer, '');
      }
    }

    url.placeholder = PROVIDER_PRESETS[apiType.value]?.baseUrl || PROVIDER_PRESETS.openai.baseUrl;
    if (inlineEditor) {
      inlineEditor.hidden = false;
      inlineEditor.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    nameInput?.focus();
  };

  const closeEditor = () => {
    resetDiscovery();
    if (inlineEditor) inlineEditor.hidden = true;
    editingProviderId = null;
    if (form) form.reset();
    if (connectionTestResult) connectionTestResult.style.display = 'none';
  };

  btnOpenAdd?.addEventListener('click', () => openEditor(null));
  btnCloseEditor?.addEventListener('click', closeEditor);
  btnCancelForm?.addEventListener('click', closeEditor);

  // Preset Chips auto-fill
  presetChips.forEach(chip => {
    chip.addEventListener('click', () => {
      const presetKey = chip.getAttribute('data-preset');
      if (!presetKey || !PROVIDER_PRESETS[presetKey]) return;

      const preset = PROVIDER_PRESETS[presetKey];
      const nameInput = document.getElementById('provider-name');
      const urlInput = document.getElementById('provider-base-url');

      if (urlInput.value !== preset.baseUrl) apiKeyInput.value = '';
      if (nameInput) nameInput.value = preset.name;
      if (urlInput) urlInput.value = preset.baseUrl;

      url.placeholder = preset.baseUrl;
      apiType.value = presetKey === 'anthropic' ? 'anthropic' : 'openai';
      keyOrigin = new URL(preset.baseUrl).origin;
      modelsContainer.replaceChildren();
      appendModelInput(modelsContainer);
      discover();
    });
  });

  // Toggle API Key visibility in form
  if (keyToggleBtn && apiKeyInput) {
    keyToggleBtn.addEventListener('click', () => {
      const isPassword = apiKeyInput.type === 'password';
      apiKeyInput.type = isPassword ? 'text' : 'password';
      keyToggleBtn.setAttribute('aria-label', isPassword ? 'Hide API Key' : 'Show API Key');
      const icon = keyToggleBtn.querySelector('.eye-icon');
      if (icon) {
        icon.innerHTML = isPassword
          ? `<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line>`
          : `<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle>`;
      }
    });
  }

  // Add Model input field
  if (btnAddModel && modelsContainer) {
    btnAddModel.addEventListener('click', () => {
      const blank = [...modelsContainer.querySelectorAll('input')].find(input => !input.value.trim());
      if (!blank) appendModelInput(modelsContainer);
      (blank || modelsContainer.lastElementChild.querySelector('input')).focus();
    });
  }

  // Remove Model input via delegation
  if (modelsContainer) {
    modelsContainer.addEventListener('click', e => {
      const removeBtn = e.target.closest('.btn-remove-model');
      if (removeBtn) {
        const row = removeBtn.closest('.model-input-row');
        if (modelsContainer.querySelectorAll('.model-input-row').length > 1) {
          row.remove();
        } else {
          const input = row.querySelector('input');
          if (input) input.value = '';
          row.querySelector('select').value = '';
        }
      }
    });
  }

  // Test Connection button
  if (btnTestConnection && connectionTestResult) {
    btnTestConnection.addEventListener('click', async () => {
      const baseUrl = document.getElementById('provider-base-url')?.value.trim();
      const apiKey = document.getElementById('provider-api-key')?.value.trim();
      const model = selectedModels()[0];

      if (!baseUrl) {
        connectionTestResult.className = 'test-result-box test-result-error';
        connectionTestResult.innerHTML = '✕ Base URL is required to test connection.';
        connectionTestResult.style.display = 'block';
        return;
      }

      btnTestConnection.disabled = true;
      connectionTestResult.className = 'test-result-box test-result-loading';
      connectionTestResult.innerHTML = `
        <span class="spinner-small"></span> Testing connection to ${escapeHtml(baseUrl)}...
      `;
      connectionTestResult.style.display = 'block';

      try {
        const result = await testConnection({ baseUrl, apiKey, apiType: apiType.value, model });
        if (result.ok) {
          connectionTestResult.className = 'test-result-box test-result-success';
          connectionTestResult.innerHTML = `
            <strong>✓ Connection successful</strong>
            <p>Provider responded successfully.</p>
          `;
        } else {
          connectionTestResult.className = 'test-result-box test-result-error';
          connectionTestResult.innerHTML = `
            <strong>✕ Connection failed</strong>
            <p>${escapeHtml(result.message)}</p>
          `;
        }
      } catch (err) {
        connectionTestResult.className = 'test-result-box test-result-error';
        connectionTestResult.innerHTML = `
          <strong>✕ Connection failed</strong>
          <p>${escapeHtml(err.message)}</p>
        `;
      } finally {
        btnTestConnection.disabled = false;
      }
    });
  }

  // Handle Provider Form Submission
  if (form) {
    form.addEventListener('submit', e => {
      e.preventDefault();

      const name = document.getElementById('provider-name')?.value.trim();
      const baseUrl = document.getElementById('provider-base-url')?.value.trim();
      const apiKey = document.getElementById('provider-api-key')?.value.trim();
      const models = selectedModels();

      if (!baseUrl) {
        showToast('Base URL is required', 'error');
        return;
      }
      if (models.length === 0) {
        showToast('Please specify at least one model name (e.g. gpt-4o, deepseek-chat)', 'warning');
        return;
      }

      if (!URL.canParse(baseUrl) || !/^https?:\/\//i.test(baseUrl)) {
        showToast('Use an HTTP or HTTPS provider URL.', 'error');
        return;
      }
      const providerData = {
        id: editingProviderId || undefined,
        apiType: apiType.value,
        name: name || new URL(baseUrl).hostname,
        baseUrl,
        apiKey,
        models,
        inputModalities: discoverySource === baseUrl
          ? Object.fromEntries(models.filter(id => modalities.has(id)).map(id => [id, modalities.get(id)]))
          : {},
        fileModes: Object.fromEntries([...modelsContainer.querySelectorAll('.model-input-row')]
          .map(row => [row.querySelector('input').value.trim(), row.querySelector('select').value])
          .filter(([id, mode]) => id && mode)),
        modelReasoning: discoverySource === baseUrl
          ? Object.fromEntries(models.filter(id => discovered.has(id)).map(id => [id, discovered.get(id)]))
          : {}
      };
      const first = !getProviders().length;
      const saved = saveProvider(providerData);

      // If no active provider was set or editing the active provider, set it
      const settings = getSettings();
      if (!settings.activeProviderId || settings.activeProviderId === saved.id) {
        saveSettings({
          activeProviderId: saved.id,
          activeModel: models.includes(settings.activeModel) ? settings.activeModel : models[0]
        });
      }

      showToast(editingProviderId ? 'Provider updated!' : 'Provider saved successfully!', 'success');
      closeEditor();
      if (first) location.hash = '#chat';
      renderProvidersList(showToast, refreshApp);
      renderStorageSettings();
      if (refreshApp) refreshApp();
    });
  }

  // Event delegation on Providers List cards
  const listContainer = document.getElementById('providers-list-container');
  if (listContainer) {
    listContainer.addEventListener('click', async e => {
      // Toggle API Key Show/Hide on card
      const keyToggle = e.target.closest('.btn-card-key-toggle');
      if (keyToggle) {
        const card = keyToggle.closest('.provider-card');
        const display = card.querySelector('.provider-key-display');
        const textSpan = keyToggle.querySelector('.key-toggle-text');
        if (display) {
          const isMasked = display.dataset.masked === 'true';
          const rawKey = display.dataset.rawKey || '';
          if (isMasked) {
            display.textContent = rawKey;
            display.dataset.masked = 'false';
            if (textSpan) textSpan.textContent = 'Hide Key';
            keyToggle.classList.add('active');
          } else {
            display.textContent = '••••••••••••••••••••••••';
            display.dataset.masked = 'true';
            if (textSpan) textSpan.textContent = 'Show Key';
            keyToggle.classList.remove('active');
          }
        }
        return;
      }

      // Copy API Key on card
      const copyKeyBtn = e.target.closest('.btn-card-key-copy');
      if (copyKeyBtn) {
        const card = copyKeyBtn.closest('.provider-card');
        const display = card.querySelector('.provider-key-display');
        const rawKey = display?.dataset.rawKey;
        if (rawKey) {
          try {
            await navigator.clipboard.writeText(rawKey);
            copyKeyBtn.textContent = 'Copied!';
            setTimeout(() => {
              copyKeyBtn.textContent = 'Copy';
            }, 1800);
          } catch {
            showToast('Failed to copy key', 'error');
          }
        }
        return;
      }

      // Set Active Provider button
      const setActiveBtn = e.target.closest('.btn-set-active-provider');
      if (setActiveBtn) {
        const id = setActiveBtn.dataset.id;
        const providers = getProviders();
        const p = providers.find(item => item.id === id);
        if (p) {
          saveSettings({
            activeProviderId: p.id,
            activeModel: p.models?.[0] || 'default'
          });
          showToast(`Set "${p.name}" as active provider!`, 'success');
          renderProvidersList(showToast, refreshApp);
          if (refreshApp) refreshApp();
        }
        return;
      }

      // Test connection right on card
      const testCardBtn = e.target.closest('.btn-card-test-provider');
      if (testCardBtn) {
        const id = testCardBtn.dataset.id;
        const providers = getProviders();
        const p = providers.find(item => item.id === id);
        if (!p) return;

        const testBox = document.getElementById(`test-box-${p.id}`);
        if (!testBox) return;

        testCardBtn.disabled = true;
        testBox.className = 'card-test-result-box test-result-box test-result-loading';
        testBox.innerHTML = '<span class="spinner-small"></span> Testing connection...';
        testBox.style.display = 'block';

        try {
          const res = await testConnection({
            baseUrl: p.baseUrl,
            apiType: p.apiType,
            apiKey: p.apiKey,
            model: p.models?.[0] || 'default'
          });
          if (res.ok) {
            testBox.className = 'card-test-result-box test-result-box test-result-success';
            testBox.innerHTML = '<strong>✓ Connected:</strong> Provider responded successfully.';
          } else {
            testBox.className = 'card-test-result-box test-result-box test-result-error';
            testBox.innerHTML = `<strong>✕ Failed:</strong> ${escapeHtml(res.message)}`;
          }
        } catch (err) {
          testBox.className = 'card-test-result-box test-result-box test-result-error';
          testBox.innerHTML = `<strong>✕ Error:</strong> ${escapeHtml(err.message)}`;
        } finally {
          testCardBtn.disabled = false;
        }
        return;
      }

      // Edit Provider
      const editBtn = e.target.closest('.btn-edit-provider');
      if (editBtn) {
        const id = editBtn.dataset.id;
        openEditor(id);
        return;
      }

      // Delete Provider
      const deleteBtn = e.target.closest('.btn-delete-provider');
      if (deleteBtn) {
        const id = deleteBtn.dataset.id;
        const providers = getProviders();
        const p = providers.find(item => item.id === id);
        if (p) {
          const confirmed = window.confirm(`Delete provider "${p.name}"? This action cannot be undone.`);
          if (confirmed) {
            deleteProvider(id);
            showToast(`Provider "${p.name}" deleted.`, 'info');
            renderProvidersList(showToast, refreshApp);
            renderStorageSettings();
            if (refreshApp) refreshApp();
          }
        }
      }
    });
  }
}

/**
 * Append a single model input row
 */
function appendModelInput(container, value = '', mode = '') {
  const row = document.createElement('div');
  row.className = 'model-input-row';
  row.innerHTML = `
    <input type="text" class="input-field model-name-input" aria-label="Manual model ID" placeholder="Enter a model ID manually" value="${escapeHtml(value)}">
    <select class="input-field file-mode" aria-label="Supported attachments" title="Supported attachments">
      <option value="">Auto detect</option>
      <option value="text">Text only</option>
      <option value="image">Text + images</option>
      <option value="all">Text + images + PDF</option>
    </select>
    <button type="button" class="btn btn-icon-only btn-remove-model" title="Remove Model" aria-label="Remove Model">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <line x1="18" y1="6" x2="6" y2="18"></line>
        <line x1="6" y1="6" x2="18" y2="18"></line>
      </svg>
    </button>
  `;
  row.querySelector('select').value = mode;
  container.appendChild(row);
}

/**
 * Render Appearance settings & bind theme changes
 */
function renderAppearanceSettings(onThemeChange) {
  const settings = getSettings();

  // Theme radios
  const themeRadios = document.querySelectorAll('input[name="theme-option"]');
  themeRadios.forEach(radio => {
    radio.checked = radio.value === settings.theme;
    radio.addEventListener('change', () => {
      if (radio.checked) {
        saveSettings({ theme: radio.value });
        if (onThemeChange) onThemeChange(radio.value);
      }
    });
  });

  // Compact Mode
  const compactCheck = document.getElementById('check-compact-mode');
  if (compactCheck) {
    compactCheck.checked = Boolean(settings.compact);
    compactCheck.addEventListener('change', () => {
      saveSettings({ compact: compactCheck.checked });
      document.body.classList.toggle('compact-mode', compactCheck.checked);
    });
  }

  // Animations
  const animCheck = document.getElementById('check-animations');
  if (animCheck) {
    animCheck.checked = Boolean(settings.animations);
    animCheck.addEventListener('change', () => {
      saveSettings({ animations: animCheck.checked });
      document.body.classList.toggle('no-animations', !animCheck.checked);
    });
  }
}

/**
 * Render Chat preferences settings
 */
function renderChatSettings() {
  const settings = getSettings();

  const enterToSend = document.getElementById('check-enter-send');
  if (enterToSend) {
    enterToSend.checked = Boolean(settings.enterToSend);
    enterToSend.addEventListener('change', () => {
      saveSettings({ enterToSend: enterToSend.checked });
    });
  }

  const timestamps = document.getElementById('check-timestamps');
  if (timestamps) {
    timestamps.checked = Boolean(settings.showTimestamps);
    timestamps.addEventListener('change', () => {
      saveSettings({ showTimestamps: timestamps.checked });
    });
  }

  const autoScroll = document.getElementById('check-autoscroll');
  if (autoScroll) {
    autoScroll.checked = Boolean(settings.autoScroll);
    autoScroll.addEventListener('change', () => {
      saveSettings({ autoScroll: autoScroll.checked });
    });
  }

  const markdown = document.getElementById('check-markdown');
  if (markdown) {
    markdown.checked = Boolean(settings.markdownEnabled);
    markdown.addEventListener('change', () => {
      saveSettings({ markdownEnabled: markdown.checked });
    });
  }

  // Developer mode
  const devMode = document.getElementById('check-dev-mode');
  if (devMode) {
    devMode.checked = Boolean(settings.devMode);
    devMode.addEventListener('change', () => {
      saveSettings({ devMode: devMode.checked });
    });
  }

  // Custom Instructions (System Prompt)
  const customInstructionsInput = document.getElementById('custom-instructions-input');
  if (customInstructionsInput) {
    customInstructionsInput.value = settings.customInstructions || '';
    if (!customInstructionsInput.dataset.bound) {
      customInstructionsInput.dataset.bound = 'true';
      customInstructionsInput.addEventListener('input', () => {
        saveSettings({ customInstructions: customInstructionsInput.value });
      });
    }
  }
}

/**
 * Render Storage stats & bind Export/Import/Clear handlers
 */
export function renderStorageSettings(showConfirmModal, showToast, refreshApp) {
  const stats = getStorageStats();

  const elProviders = document.getElementById('stat-providers-count');
  const elChats = document.getElementById('stat-chats-count');
  const elMessages = document.getElementById('stat-messages-count');
  const elSize = document.getElementById('stat-storage-size');

  if (elProviders) elProviders.textContent = stats.providersCount;
  if (elChats) elChats.textContent = stats.chatsCount;
  if (elMessages) elMessages.textContent = stats.messagesCount;
  if (elSize) elSize.textContent = formatBytes(stats.rawBytes);

  // Export Data Button
  const btnExport = document.getElementById('btn-export-data');
  if (btnExport && !btnExport.dataset.bound) {
    btnExport.dataset.bound = 'true';
    btnExport.addEventListener('click', async () => {
      let jsonStr;
      try {
        jsonStr = await exportBackupJson();
      } catch (error) {
        showToast(error.message, 'error');
        return;
      }
      const dateStr = new Date().toISOString().split('T')[0];
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ai-chat-backup-${dateStr}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      if (showToast) showToast('Backup downloaded successfully.', 'success');
    });
  }

  // Import Data Button
  const btnImport = document.getElementById('btn-import-data');
  const fileInput = document.getElementById('input-import-file');
  if (btnImport && fileInput && !btnImport.dataset.bound) {
    btnImport.dataset.bound = 'true';
    btnImport.addEventListener('click', () => fileInput.click());

    fileInput.addEventListener('change', e => {
      const file = e.target.files?.[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = evt => {
        const content = evt.target.result;
        const confirmMsg =
          'This replaces the saved chats and providers included in the file. Only restore a trusted backup. Continue?';

        const doImport = async () => {
          const res = await importBackupJson(content);
          if (res.success) {
            location.reload();
          } else {
            if (showToast) showToast(res.message, 'error');
          }
          fileInput.value = '';
        };

        if (showConfirmModal) {
          showConfirmModal('Import Backup Data', confirmMsg, doImport);
        } else if (window.confirm(confirmMsg)) {
          doImport();
        }
      };
      reader.readAsText(file);
    });
  }

  // Clear Conversations Button
  const btnClearChats = document.getElementById('btn-clear-conversations');
  if (btnClearChats && !btnClearChats.dataset.bound) {
    btnClearChats.dataset.bound = 'true';
    btnClearChats.addEventListener('click', () => {
      const msg = 'Are you sure you want to delete ALL conversations? This cannot be undone.';
      const doClear = async () => {
        await deleteAllChats();
        if (showToast) showToast('All conversations deleted.', 'info');
        renderStorageSettings(showConfirmModal, showToast, refreshApp);
        if (refreshApp) refreshApp();
      };

      if (showConfirmModal) {
        showConfirmModal('Delete All Conversations', msg, doClear);
      } else if (window.confirm(msg)) {
        doClear();
      }
    });
  }

  // Clear All Local Data Button
  const btnClearAll = document.getElementById('btn-clear-all-data');
  if (btnClearAll && !btnClearAll.dataset.bound) {
    btnClearAll.dataset.bound = 'true';
    btnClearAll.addEventListener('click', () => {
      const msg =
        'Are you sure you want to wipe ALL data (providers, API keys, conversations, and settings)? This cannot be undone.';
      const doClearAll = async () => {
        await clearAllLocalData();
        location.reload();
      };

      if (showConfirmModal) {
        showConfirmModal('Wipe All Local Data', msg, doClearAll);
      } else if (window.confirm(msg)) {
        doClearAll();
      }
    });
  }
}
