/**
 * Localhost AI Chat - Main Application Bootstrap
 * Pure Vanilla JavaScript ES Module
 */

import { debounce } from './utils.js';
import { setupAttachments } from './attachment-ui.js';
import {
  getSettings,
  saveSettings,
  saveChat,
  getActiveChatId,
  setActiveChatId,
  getChatById,
  getProviders
} from './storage.js';
import { getActiveProviderAndModel, setActiveProviderAndModel } from './providers.js';
import { reasoningPreference } from './reasoning.js';
import {
  submitUserMessage,
  regenerateLastResponse,
  editUserMessageAndResend,
  stopGeneration,
  getIsGenerating
} from './chat.js';
import {
  showToast,
  showConfirmModal,
  renderSidebarChats,
  updateModelSelector,
  renderChatArea,
  updateStreamingMessage,
  appendThinking,
  scrollToBottom
} from './ui.js';
import { initSettingsView, renderStorageSettings, renderProvidersList } from './settings.js';

let attachments;
// DOM Element Selectors
const elements = {
  viewChat: document.getElementById('view-chat'),
  viewSettings: document.getElementById('view-settings'),
  navChatBtn: document.getElementById('nav-chat-btn'),
  navSettingsBtn: document.getElementById('nav-settings-btn'),
  btnNewChat: document.getElementById('btn-new-chat'),
  searchChatsInput: document.getElementById('search-chats-input'),
  chatInput: document.getElementById('chat-input-textarea'),
  btnSend: document.getElementById('btn-send-message'),
  btnStop: document.getElementById('btn-stop-generation'),
  modelSelectorBtn: document.getElementById('model-selector-btn'),
  modelSelectorDropdown: document.getElementById('model-selector-dropdown'),
  sidebar: document.getElementById('app-sidebar'),
  sidebarToggleBtn: document.getElementById('btn-sidebar-toggle'),
  sidebarBackdrop: document.getElementById('sidebar-backdrop'),
  quickPrompts: document.querySelectorAll('.quick-prompt-card')
};

/**
 * Initialize Application
 */
export function initApp() {
  applyTheme(getSettings().theme);
  setupNavigation();
  setupWorkspace();
  setupSidebarControls();
  setupChatInput();
  attachments = setupAttachments();
  setupModelSelectorEvents();
  setupThinkingControls();

  // Initialize Settings module
  initSettingsView({
    showToast,
    showConfirmModal,
    onThemeChange: applyTheme,
    refreshApp: refreshAllViews
  });

  // Handle route based on URL hash
  handleRouting();
  window.addEventListener('hashchange', handleRouting);

  // Initial render of sidebar and chat area
  refreshAllViews();
}

/**
 * Switch views based on hash (#chat, #settings)
 */
function handleRouting() {
  elements.modelSelectorDropdown.classList.remove('open');
  elements.modelSelectorBtn.setAttribute('aria-expanded', 'false');
  const hash = window.location.hash || '#chat';
  if (hash === '#settings' && getIsGenerating()) {
    location.replace('#chat');
    return;
  }

  if (hash === '#settings') {
    elements.viewChat.style.display = 'none';
    elements.viewSettings.style.display = 'block';
    elements.navChatBtn?.classList.remove('active');
    elements.navSettingsBtn?.classList.add('active');
    renderProvidersList(showToast, refreshAllViews);
    renderStorageSettings(showConfirmModal, showToast, refreshAllViews);
  } else {
    elements.viewSettings.style.display = 'none';
    elements.viewChat.style.display = 'flex';
    elements.navSettingsBtn?.classList.remove('active');
    elements.navChatBtn?.classList.add('active');
    if (!getIsGenerating()) renderCurrentChat();
  }

  // Close mobile sidebar on route change
  closeMobileSidebar();
}

/**
 * Handle when the user switches model/provider from the header dropdown
 */
function handleModelSelect(providerId, model) {
  attachments.refresh();
  refreshThinkingControls();
  const activeChatId = getActiveChatId();
  if (activeChatId) {
    const chat = getChatById(activeChatId);
    if (chat) {
      chat.providerId = providerId;
      chat.model = model;
      saveChat(chat);
    }
  }
}

/**
 * Refresh both sidebar and main chat views
 */
function refreshAllViews() {
  renderSidebarChats(
    elements.searchChatsInput?.value || '',
    chatId => {
      loadChat(chatId);
      closeMobileSidebar();
    },
    refreshAllViews
  );

  updateModelSelector(handleModelSelect);
  attachments.refresh();
  refreshThinkingControls();
  renderCurrentChat();
}

function currentThinking() {
  const { provider, model } = getActiveProviderAndModel();
  return reasoningPreference(provider, model, getSettings().reasoningPreferences);
}

function refreshThinkingControls() {
  const control = document.getElementById('thinking-control');
  const panel = document.getElementById('thinking-options');
  const pref = currentThinking();
  control.hidden = !pref;
  if (!pref) {
    panel.hidePopover?.();
    return;
  }
  const { mode, effort, efforts, canDisable } = pref;
  const label = mode === 'on' && effort ? effort : mode;
  control.querySelector('span').textContent = 'Thinking · ' + label[0].toUpperCase() + label.slice(1);
  control.dataset.mode = mode;
  panel.querySelectorAll('[data-mode]').forEach(button => {
    button.hidden = button.dataset.mode === 'off' && !canDisable;
    button.setAttribute('aria-pressed', button.dataset.mode === mode);
  });
  document.getElementById('effort-options').hidden = !efforts.length;
  panel.querySelectorAll('[data-effort]').forEach(button => {
    button.hidden = !efforts.includes(button.dataset.effort);
    button.setAttribute('aria-pressed', mode === 'on' && button.dataset.effort === effort);
  });
  document.getElementById('thinking-hint').textContent = !efforts.length ? 'This model sets its own effort level.' : {
    auto: canDisable ? 'Use the model’s default. Choose an effort to turn thinking on.' : 'Thinking is required. Auto uses the default effort.',
    off: 'Thinking is off. Choose an effort to turn it back on.',
    on: 'Higher effort can use more tokens and take longer.'
  }[mode];
}

function setupThinkingControls() {
  const panel = document.getElementById('thinking-options');
  const control = document.getElementById('thinking-control');
  const position = () => {
    if (!panel.matches(':popover-open')) return;
    const rect = control.getBoundingClientRect();
    panel.style.left = Math.max(10, Math.min(rect.left, innerWidth - panel.offsetWidth - 10)) + 'px';
    const box = control.closest('.chat-input-box').getBoundingClientRect();
    const above = box.top - panel.offsetHeight - 8;
    const below = box.bottom + 8;
    const top = above >= 8 ? above : below + panel.offsetHeight <= innerHeight - 8
      ? below : rect.top - panel.offsetHeight - 8;
    panel.style.top = Math.max(8, top) + 'px';
  };
  panel.addEventListener('toggle', position);
  window.addEventListener('resize', position);
  elements.viewChat.addEventListener('scroll', position);
  panel.addEventListener('click', event => {
    const button = event.target.closest('button');
    const pref = currentThinking();
    if (!button || !pref || getIsGenerating()) return;
    const mode = button.dataset.mode || 'on';
    const effort = button.dataset.effort || pref.effort;
    saveSettings({ reasoningPreferences: {
      ...getSettings().reasoningPreferences, [pref.key]: { mode, effort }
    } });
    refreshThinkingControls();
    position();
  });
}

/**
 * Render the active chat
 */
function renderCurrentChat() {
  const activeChatId = getActiveChatId();
  const chat = activeChatId ? getChatById(activeChatId) : null;

  renderChatArea(chat, {
    onRegenerate: () => handleRegenerate(),
    onEditMessage: (msgId, newContent) => handleEditMessage(msgId, newContent)
  });
}

/**
 * Load a specific chat
 */
export function loadChat(chatId) {
  if (!chatId || getIsGenerating()) return;
  if (chatId !== getActiveChatId()) {
    elements.chatInput.value = '';
    attachments.clear();
  }
  closeMobileSidebar();
  setActiveChatId(chatId);
  const chat = getChatById(chatId);
  if (chat && chat.providerId && chat.model) {
    const providers = getProviders();
    const providerExists = providers.some(p => p.id === chat.providerId);
    if (providerExists) {
      setActiveProviderAndModel(chat.providerId, chat.model);
    }
  }

  // Ensure Chat view is displayed if user is on Settings
  if (window.location.hash === '#settings') {
    window.location.hash = '#chat';
  } else {
    if (elements.viewSettings) elements.viewSettings.style.display = 'none';
    if (elements.viewChat) elements.viewChat.style.display = 'flex';
    elements.navSettingsBtn?.classList.remove('active');
    elements.navChatBtn?.classList.add('active');
  }

  refreshAllViews();
  scrollToBottom();
  elements.chatInput?.focus();
}



/**
 * Apply theme: 'dark', 'light', or 'system'
 */
function applyTheme(theme) {
  const root = document.documentElement;
  root.removeAttribute('data-theme');

  if (theme === 'dark' || theme === 'light') {
    root.setAttribute('data-theme', theme);
  } else {
    // System preference
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    root.setAttribute('data-theme', prefersDark ? 'dark' : 'light');
  }

  // Apply compact / animation classes
  const settings = getSettings();
  document.body.classList.toggle('compact-mode', Boolean(settings.compact));
  document.body.classList.toggle('no-animations', !settings.animations);
}

// Watch system theme change if mode is 'system'
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', e => {
  if (getSettings().theme === 'system') {
    document.documentElement.setAttribute('data-theme', e.matches ? 'dark' : 'light');
  }
});

/**
 * Navigation Button Listeners
 */
function setupNavigation() {
  elements.navChatBtn?.addEventListener('click', () => {
    closeMobileSidebar();
    window.location.hash = '#chat';
  });

  elements.navSettingsBtn?.addEventListener('click', () => {
    window.location.hash = '#settings';
  });

  elements.btnNewChat?.addEventListener('click', handleNewChat);

}

/**
 * Create a fresh new chat and focus input
 */
export function handleNewChat() {
  if (getIsGenerating()) {
    showToast('Please wait or stop the current generation first.', 'warning');
    return;
  }
  setActiveChatId('');
  attachments.clear();
  elements.searchChatsInput.value = '';
  closeMobileSidebar();
  if (elements.chatInput) {
    elements.chatInput.value = '';
    elements.chatInput.style.height = 'auto';
    elements.chatInput.disabled = false;
    elements.chatInput.focus();
  }
  refreshAllViews();
  window.location.hash = '#chat';
}

/**
 * Setup mobile sidebar toggle & backdrop
 */
function setupSidebarControls() {
  elements.sidebarToggleBtn?.addEventListener('click', () => {
    if (!matchMedia('(max-width: 768px)').matches) {
      document.body.classList.remove('collapsed');
      return;
    }
    elements.sidebar?.classList.toggle('mobile-open');
    elements.sidebarBackdrop?.classList.toggle('active');
  });

  elements.sidebarBackdrop?.addEventListener('click', closeMobileSidebar);

  // Search input debounced
  elements.searchChatsInput?.addEventListener(
    'input',
    debounce(e => {
      renderSidebarChats(
        e.target.value,
        chatId => {
          loadChat(chatId);
          closeMobileSidebar();
        },
        refreshAllViews
      );
    }, 200)
  );
}

function closeMobileSidebar() {
  elements.sidebar?.classList.remove('mobile-open');
  elements.sidebarBackdrop?.classList.remove('active');
}

/**
 * Setup Model Selector Dropdown Header Popover
 */
function setupModelSelectorEvents() {
  elements.modelSelectorBtn?.addEventListener('click', e => {
    e.stopPropagation();
    if (!getProviders().length) return openProviders();
    const isOpen = elements.modelSelectorDropdown?.classList.contains('open');
    if (isOpen) {
      elements.modelSelectorDropdown?.classList.remove('open');
      elements.modelSelectorBtn?.setAttribute('aria-expanded', 'false');
    } else {
      updateModelSelector();
      elements.modelSelectorDropdown?.classList.add('open');
      elements.modelSelectorBtn?.setAttribute('aria-expanded', 'true');
    }
  });

  // Close when clicking outside
  window.addEventListener('click', e => {
    if (!elements.modelSelectorBtn?.contains(e.target) && !elements.modelSelectorDropdown?.contains(e.target)) {
      elements.modelSelectorDropdown?.classList.remove('open');
      elements.modelSelectorBtn?.setAttribute('aria-expanded', 'false');
    }
  });
}

/**
 * Setup Chat Input Area, Auto-resize, Enter key, and Quick Starter Prompts
 */
function setupChatInput() {
  const textarea = elements.chatInput;
  if (!textarea) return;

  // Auto resize height
  textarea.addEventListener('input', () => {
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 200)}px`;
  });

  // Enter to send
  textarea.addEventListener('keydown', e => {
    const settings = getSettings();
    if (!e.isComposing && e.key === 'Enter' && !e.shiftKey && settings.enterToSend) {
      e.preventDefault();
      handleSendMessage();
    }
  });

  // Send button click
  elements.btnSend?.addEventListener('click', handleSendMessage);

  // Stop button click
  elements.btnStop?.addEventListener('click', () => {
    stopGeneration();
    showToast('Generation cancelled.', 'info', 2000);
  });

  // Quick Starter Prompts in Empty State
  elements.quickPrompts.forEach(card => {
    card.addEventListener('click', () => {
      const prompt = card.getAttribute('data-prompt');
      if (prompt && textarea) {
        textarea.value = prompt;
        textarea.style.height = 'auto';
        textarea.style.height = `${Math.min(textarea.scrollHeight, 200)}px`;
        textarea.focus();
      }
    });
  });
}

/**
 * Switch Send / Stop buttons in UI
 */
function setGeneratingState(generating) {
  attachments.setSending(generating);
  elements.viewChat.classList.toggle('generating', generating);
  elements.modelSelectorBtn.disabled = generating;
  document.getElementById('thinking-control').disabled = generating;
  if (generating) document.getElementById('thinking-options').hidePopover?.();
  document.getElementById('connect-provider').disabled = generating;
  elements.sidebar.inert = generating;
  elements.viewSettings.inert = generating;
  elements.sidebarToggleBtn.disabled = generating;
  if (generating) {
    if (elements.btnSend) elements.btnSend.style.display = 'none';
    if (elements.btnStop) elements.btnStop.style.display = 'inline-flex';
    if (elements.chatInput) elements.chatInput.disabled = true;
  } else {
    if (elements.btnSend) elements.btnSend.style.display = 'inline-flex';
    if (elements.btnStop) elements.btnStop.style.display = 'none';
    if (elements.chatInput) {
      elements.chatInput.disabled = false;
      elements.chatInput.focus();
    }
  }
}

/**
 * Send user message pipeline
 */
async function handleSendMessage() {
  const text = elements.chatInput?.value.trim();
  if (getIsGenerating() || attachments.pending) return;
  const files = attachments.files;
  if (!text && !files.length && getProviders().length) {
    elements.chatInput.focus();
    return;
  }

  const providers = getProviders();
  if (providers.length === 0) {
    openProviders();
    return;
  }

  await runGeneration(callbacks => submitUserMessage(text, {
    ...callbacks,
    onSent() {
      elements.chatInput.value = '';
      elements.chatInput.style.height = 'auto';
      attachments.clear();
    }
  }, files));
}

function handleRegenerate() {
  return runGeneration(regenerateLastResponse);
}

function handleEditMessage(id, text) {
  return runGeneration(callbacks => editUserMessageAndResend(id, text, callbacks));
}

async function runGeneration(start) {
  if (getIsGenerating()) return;
  setGeneratingState(true);
  try {
    await start({
      onChatUpdated: chat => renderChatArea(chat),
      onGenerationStart: (id, off) => updateStreamingMessage(id, '', off),
      onThinking: appendThinking,
      onToken: (id, text) => updateStreamingMessage(id, text),
      onError: message => showToast(message, 'error', 6000)
    });
  } catch (error) {
    showToast(error.message, 'error', 6000);
  } finally {
    setGeneratingState(false);
    refreshAllViews();
  }
}

function openProviders() {
  const showForm = () => {
    const editor = document.getElementById('provider-inline-editor');
    document.querySelector('[data-section="providers"]').click();
    if (!getProviders().length && editor.hidden) {
      document.getElementById('btn-open-add-provider-modal').click();
    }
    elements.viewSettings.scrollTop = 0;
  };
  window.addEventListener('hashchange', showForm, { once: true });
  location.hash = '#settings';
}

function setupWorkspace() {
  const lines = document.querySelector('.waves g');
  for (let i = 0; i < 36; i++) {
    const path = document.createElementNS(lines.namespaceURI, 'path');
    path.setAttribute('d', 'M-10 ' + (85 + i * 4) +
      ' C190 ' + (40 + i * 9) + ' 265 ' + (365 - i * 6) + ' 595 200' +
      ' S965 ' + (25 + i * 9) + ' 1210 ' + (165 - i * 3));
    lines.append(path);
  }
  document.getElementById('collapse').onclick = () => {
    if (matchMedia('(max-width: 768px)').matches) closeMobileSidebar();
    else document.body.classList.add('collapsed');
  };
  document.getElementById('theme-toggle').onclick = () => {
    const theme = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    document.querySelector('input[name="theme-option"][value="' + theme + '"]').click();
  };
  document.getElementById('connect-provider').onclick = openProviders;
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      const modal = document.querySelector('.modal-overlay.active');
      if (modal) return modal.querySelector('.btn-modal-close').click();
      document.querySelector('.chat-dropdown-menu')?.remove();
      elements.modelSelectorDropdown.classList.remove('open');
      elements.modelSelectorBtn.setAttribute('aria-expanded', 'false');
      closeMobileSidebar();
    }
    if (!document.querySelector('.modal-overlay.active') && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      handleNewChat();
    }
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initApp);
} else {
  initApp();
}
