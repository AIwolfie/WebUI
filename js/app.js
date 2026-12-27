/**
 * Localhost AI Chat - Main Application Bootstrap
 * Pure Vanilla JavaScript ES Module
 */

import { debounce } from './utils.js';
import {
  getSettings,
  saveChat,
  getActiveChatId,
  setActiveChatId,
  getChatById,
  getProviders
} from './storage.js';
import { setActiveProviderAndModel } from './providers.js';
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
  setupModelSelectorEvents();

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
  renderCurrentChat();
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
  if (chatId !== getActiveChatId()) elements.chatInput.value = '';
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
  elements.viewChat.classList.toggle('generating', generating);
  elements.modelSelectorBtn.disabled = generating;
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
  if (getIsGenerating()) return;
  if (!text && getProviders().length) {
    elements.chatInput.focus();
    return;
  }

  const providers = getProviders();
  if (providers.length === 0) {
    openProviders();
    return;
  }

  // Clear input
  if (elements.chatInput) {
    elements.chatInput.value = '';
    elements.chatInput.style.height = 'auto';
  }

  try {
    await runGeneration(callbacks => submitUserMessage(text, callbacks));
  } catch (error) {
    elements.chatInput.value = text;
    showToast(error.message, 'error');
  }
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
      onGenerationStart: id => updateStreamingMessage(id, ''),
      onThinking: appendThinking,
      onToken: updateStreamingMessage,
      onError: message => showToast(message, 'error', 6000)
    });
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
