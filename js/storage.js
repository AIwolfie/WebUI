/**
 * Localhost AI Chat - Storage Module
 * Manages localStorage for Providers, Chats, and User Settings
 * Pure Vanilla JavaScript ES Module
 */

import { generateId } from './utils.js';
import { allFiles, clearFiles, readFileData, removeFiles, storeFiles, validateData, validateFiles } from './attachments.js';

const STORAGE_KEYS = {
  PROVIDERS: 'aichat_providers',
  CHATS: 'aichat_conversations',
  SETTINGS: 'aichat_settings',
  ACTIVE_CHAT_ID: 'aichat_active_chat_id'
};

const DEFAULT_SETTINGS = {
  theme: 'light', // 'dark' | 'light' | 'system'
  compact: false,
  animations: true,
  enterToSend: true,
  showTimestamps: true,
  autoScroll: true,
  markdownEnabled: true,
  devMode: false,
  activeProviderId: '',
  activeModel: '',
  reasoningPreferences: {},
  customInstructions: ''
};

/**
 * Safely parse JSON from localStorage with fallback
 * @param {string} key
 * @param {*} fallback
 * @returns {*}
 */
function getStoredItem(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch (err) {
    console.error(`[Storage] Failed to read ${key}:`, err);
    return fallback;
  }
}

/**
 * Safely stringify and write to localStorage
 * @param {string} key
 * @param {*} value
 */
function setStoredItem(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.error(`[Storage] Failed to save ${key}:`, err);
    throw new Error('Local storage quota exceeded or storage disabled.');
  }
}

/* ==================== PROVIDER METHODS ==================== */

/**
 * Retrieve all configured providers
 * @returns {Array<{id: string, name: string, baseUrl: string, apiKey: string, models: string[]}>}
 */
export function getProviders() {
  return getStoredItem(STORAGE_KEYS.PROVIDERS, []);
}

/**
 * Get a specific provider by ID
 * @param {string} id
 * @returns {Object|null}
 */
export function getProviderById(id) {
  const providers = getProviders();
  return providers.find(p => p.id === id) || null;
}

/**
 * Save or update a provider
 * @param {Object} provider
 * @returns {Object} saved provider
 */
export function saveProvider(provider) {
  const providers = getProviders();
  const index = providers.findIndex(p => p.id === provider.id);

  const cleanProvider = {
    id: provider.id || generateId(),
    apiType: provider.apiType === 'anthropic' ? 'anthropic' : 'openai',
    modelReasoning: provider.modelReasoning || {},
    inputModalities: provider.inputModalities || {},
    fileModes: provider.fileModes || {},
    name: (provider.name || 'Unnamed Provider').trim(),
    baseUrl: (provider.baseUrl || '').trim(),
    apiKey: (provider.apiKey || '').trim(),
    models: Array.isArray(provider.models)
      ? provider.models.map(m => (typeof m === 'string' ? m.trim() : '')).filter(Boolean)
      : []
  };

  if (index >= 0) {
    providers[index] = cleanProvider;
  } else {
    providers.push(cleanProvider);
  }

  setStoredItem(STORAGE_KEYS.PROVIDERS, providers);
  return cleanProvider;
}

/**
 * Delete a provider by ID
 * @param {string} id
 */
export function deleteProvider(id) {
  const providers = getProviders().filter(p => p.id !== id);
  setStoredItem(STORAGE_KEYS.PROVIDERS, providers);

  // If deleted provider was the active one, reset in settings
  const settings = getSettings();
  if (settings.activeProviderId === id) {
    saveSettings({ activeProviderId: '', activeModel: '' });
  }
}

/* ==================== CHAT METHODS ==================== */

/**
 * Retrieve all chats, sorted by updatedAt descending
 * @returns {Array<Object>}
 */
export function getChats() {
  const chats = getStoredItem(STORAGE_KEYS.CHATS, []);
  return chats.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

/**
 * Get a specific chat by ID
 * @param {string} id
 * @returns {Object|null}
 */
export function getChatById(id) {
  const chats = getStoredItem(STORAGE_KEYS.CHATS, []);
  return chats.find(c => c.id === id) || null;
}

/**
 * Save or update a chat
 * @param {Object} chat
 * @returns {Object}
 */
export function saveChat(chat) {
  const chats = getStoredItem(STORAGE_KEYS.CHATS, []);
  const index = chats.findIndex(c => c.id === chat.id);

  const now = new Date().toISOString();
  const updatedChat = {
    id: chat.id || generateId(),
    title: (chat.title || 'New Conversation').trim(),
    providerId: chat.providerId || '',
    model: chat.model || '',
    createdAt: chat.createdAt || now,
    updatedAt: now,
    messages: Array.isArray(chat.messages) ? chat.messages : []
  };

  const previous = index >= 0 ? allFiles([chats[index]]) : [];
  if (index >= 0) {
    chats[index] = updatedChat;
  } else {
    chats.unshift(updatedChat);
  }

  setStoredItem(STORAGE_KEYS.CHATS, chats);
  if (previous.length) {
    const kept = new Set(allFiles([updatedChat]).map(file => file.id));
    const removed = previous.filter(file => !kept.has(file.id));
    if (removed.length) removeFiles(removed).catch(console.error);
  }
  return updatedChat;
}

/**
 * Delete a single chat
 * @param {string} id
 */
export async function deleteChat(id) {
  const previous = getChats();
  const chats = previous.filter(c => c.id !== id);
  setStoredItem(STORAGE_KEYS.CHATS, chats);

  if (getActiveChatId() === id) {
    setActiveChatId('');
  }
  await removeFiles(allFiles(previous.filter(c => c.id === id)));
}

/**
 * Delete all chats
 */
export async function deleteAllChats() {
  setStoredItem(STORAGE_KEYS.CHATS, []);
  setActiveChatId('');
  await clearFiles();
}

/**
 * Get currently active chat ID
 * @returns {string}
 */
export function getActiveChatId() {
  return localStorage.getItem(STORAGE_KEYS.ACTIVE_CHAT_ID) || '';
}

/**
 * Set currently active chat ID
 * @param {string} id
 */
export function setActiveChatId(id) {
  if (id) {
    localStorage.setItem(STORAGE_KEYS.ACTIVE_CHAT_ID, id);
  } else {
    localStorage.removeItem(STORAGE_KEYS.ACTIVE_CHAT_ID);
  }
}

/* ==================== SETTINGS METHODS ==================== */

/**
 * Retrieve user settings
 * @returns {Object}
 */
export function getSettings() {
  const stored = getStoredItem(STORAGE_KEYS.SETTINGS, {});
  return { ...DEFAULT_SETTINGS, ...stored };
}

/**
 * Update partial settings
 * @param {Object} partial
 * @returns {Object}
 */
export function saveSettings(partial) {
  const current = getSettings();
  const updated = { ...current, ...partial };
  setStoredItem(STORAGE_KEYS.SETTINGS, updated);
  return updated;
}

/* ==================== STATS, EXPORT & IMPORT ==================== */

/**
 * Get stats on current local storage
 * @returns {{ providersCount: number, chatsCount: number, messagesCount: number, rawBytes: number }}
 */
export function getStorageStats() {
  const providers = getProviders();
  const chats = getChats();
  const messagesCount = chats.reduce((sum, c) => sum + (c.messages?.length || 0), 0);

  let rawBytes = 0;
  for (const key of Object.values(STORAGE_KEYS)) {
    const val = localStorage.getItem(key);
    if (val) rawBytes += val.length * 2; // UTF-16 approximate
  }

  rawBytes += allFiles(chats).reduce((sum, file) => sum + 4 * Math.ceil(file.size / 3), 0);
  return {
    providersCount: providers.length,
    chatsCount: chats.length,
    messagesCount,
    rawBytes
  };
}

/**
 * Export full backup as JSON string
 * @returns {Promise<string>}
 */
export async function exportBackupJson() {
  const data = {
    version: '1.1',
    exportDate: new Date().toISOString(),
    providers: getProviders(),
    chats: getChats(),
    settings: getSettings()
  };
  for (const file of allFiles(data.chats)) file.data = await readFileData(file);
  return JSON.stringify(data, null, 2);
}

/**
 * Validate and restore imported backup JSON
 * @param {string} jsonString
 * @returns {Promise<{ success: boolean, message: string }>}
 */
export async function importBackupJson(jsonString) {
  try {
    const parsed = JSON.parse(jsonString);

    if (!parsed || typeof parsed !== 'object') {
      return { success: false, message: 'Invalid JSON format. Expected an object.' };
    }

    if (!Array.isArray(parsed.providers) && !Array.isArray(parsed.chats)) {
      return { success: false, message: 'Backup file missing valid providers or chats arrays.' };
    }

    // Validate every section before replacing any saved data.
    const string = value => typeof value === 'string';
    const validId = value => string(value) && value.length > 0;
    const validProvider = p => validId(p?.id) && string(p.name) &&
      string(p.baseUrl) && /^https?:\/\//i.test(p.baseUrl) &&
      string(p.apiKey ?? '') && Array.isArray(p.models) && p.models.every(string);
    const validMessage = m => validId(m?.id) && ['user', 'assistant'].includes(m.role) &&
      string(m.content);
    const validChat = c => validId(c?.id) && string(c.title) &&
      Array.isArray(c.messages) && c.messages.every(validMessage);
    const updates = [];
    for (const [key, items, valid] of [
      [STORAGE_KEYS.PROVIDERS, parsed.providers, validProvider],
      [STORAGE_KEYS.CHATS, parsed.chats, validChat]
    ]) {
      if (items === undefined) continue;
      if (!Array.isArray(items) || !items.every(valid) ||
          new Set(items.map(item => item.id)).size !== items.length) {
        return { success: false, message: 'Invalid provider or conversation in backup.' };
      }
      updates.push([key, items]);
    }
    if (parsed.settings !== undefined) {
      const settings = parsed.settings;
      if (!settings || typeof settings !== 'object' || Array.isArray(settings) ||
          Object.keys(DEFAULT_SETTINGS).some(key =>
            key in settings && typeof settings[key] !== typeof DEFAULT_SETTINGS[key])) {
        return { success: false, message: 'Invalid settings in backup.' };
      }
      updates.push([STORAGE_KEYS.SETTINGS, { ...getSettings(), ...settings }]);
    }

    // Imported references must never resolve to unrelated local files.
    const incoming = [];
    for (const chat of parsed.chats || []) {
      for (const message of chat.messages) {
        if (message.attachments === undefined) continue;
        validateFiles(message.attachments);
        if (message.role !== 'user' || !validId(message.fileProvider) || !string(message.fileOrigin)) {
          throw new Error('Invalid attachment owner.');
        }
        for (const file of message.attachments) {
          await validateData(file, file.data);
          file.id = generateId();
          incoming.push({ id: file.id, data: file.data });
          delete file.data;
        }
      }
    }
    const replaced = parsed.chats ? allFiles(getChats()) : [];
    const previous = updates.map(([key]) => [key, localStorage.getItem(key)]);
    if (incoming.length) await storeFiles(incoming);
    try {
      for (const [key, value] of updates) setStoredItem(key, value);
    } catch (error) {
      await removeFiles(incoming);
      for (const [key, value] of previous.reverse()) {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
      }
      return { success: false, message: error.message };
    }
    if (parsed.chats && !getChatById(getActiveChatId())) setActiveChatId('');
    await removeFiles(replaced);

    return { success: true, message: 'Backup imported successfully.' };
  } catch (err) {
    return { success: false, message: 'Could not restore backup. ' + err.message };
  }
}

/**
 * Wipe all data from storage
 */
export async function clearAllLocalData() {
  localStorage.removeItem(STORAGE_KEYS.PROVIDERS);
  localStorage.removeItem(STORAGE_KEYS.CHATS);
  localStorage.removeItem(STORAGE_KEYS.SETTINGS);
  localStorage.removeItem(STORAGE_KEYS.ACTIVE_CHAT_ID);
  await clearFiles();
}
